#!/usr/bin/env python3
"""Standalone TTS & zero-ASR timing generator for ai-weekly-video-bot (v2).

Engine priority in `--engine auto` (default):
  1. Fish Audio (via video-talkcraft/scripts/tts_fishaudio.py when FISH_AUDIO_API_KEY is set).
  2. Local GPU OpenAI-compatible TTS API (when LOCAL_TTS_URL is set, e.g. CosyVoice2 /
     IndexTTS-2 / Fish-Speech / Kokoro-FastAPI running on local RTX GPU).
  3. Free `edge-tts` fallback (default voice: zh-CN-YunxiNeural, rate: +0%).

Key upgrades in v2:
  - Sentence-by-sentence synthesis with real breathing pauses (--pause-sec 0.28s,
    --para-pause-sec 0.55s) so narration sounds natural and gives video-talkcraft
    SFX cues clean inter-sentence breath windows.
  - Zero-ASR timestamps: in `edge-tts` mode, directly converts WordBoundary events
    into video-talkcraft compatible `timestamps.json` AND `remotion/src/timing.json`,
    eliminating the need to download/run a 767MB CPU ASR aligner.
  - Optional `--srt-out` subtitle export.
"""
from __future__ import annotations

import argparse
import array
import asyncio
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unicodedata
import wave
from pathlib import Path

DEFAULT_VOICE = "zh-CN-YunxiNeural"
DEFAULT_RATE = "+0%"
DEFAULT_SAMPLE_RATE = 24000
DEFAULT_CHANNELS = 1
DEFAULT_EDGE_RETRIES = 4
DEFAULT_LEAD_SEC = 0.25
DEFAULT_PAUSE_SEC = 0.28
DEFAULT_PARA_PAUSE_SEC = 0.55
DEFAULT_TAIL_SEC = 0.45


def configure_stdio() -> None:
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            try:
                stream.reconfigure(encoding="utf-8", errors="replace")
            except Exception:
                pass


def normalized_text(text: str) -> str:
    """Spoken characters, independent of punctuation, case and width (matches make_timing.py)."""
    return "".join(c for c in unicodedata.normalize("NFKC", text).casefold() if c.isalnum())


def expand_chars(text: str, words: list[dict], start: float) -> list[dict]:
    """Exact char expansion matching video-talkcraft/scripts/make_timing.py."""
    tokens = [w for w in words if normalized_text(w["text"])]
    spans: list[tuple[float, float]] = []
    for word in tokens:
        n = len(normalized_text(word["text"]))
        width = max(0.0, float(word["end"]) - float(word["start"]))
        for i in range(n):
            spans.append((word["start"] + width * i / n, word["start"] + width * (i + 1) / n))
    chars: list[dict] = []
    pos = 0
    previous = start
    for ch in text:
        count = len(normalized_text(ch))
        if count and pos + count <= len(spans):
            t, end = spans[pos][0], spans[pos + count - 1][1]
            pos += count
            previous = end
        else:
            t = end = previous
        chars.append({"ch": ch, "t": round(t, 3), "e": round(end, 3)})
    return chars


def make_timing_data(timestamps: dict) -> dict:
    """Exact Remotion timing.json builder matching video-talkcraft/scripts/make_timing.py."""
    return {
        "totalSec": timestamps["total"],
        "scenes": [
            {
                "id": f"s{s['i'] + 1}",
                "text": s["text"],
                "startSec": s["start"],
                "durationSec": round(s["end"] - s["start"], 3),
                "chars": expand_chars(s["text"], s["words"], s["start"]),
            }
            for s in timestamps["sentences"]
        ],
    }


def format_srt_time(seconds: float) -> str:
    ms_total = max(0, int(round(seconds * 1000)))
    h, rem = divmod(ms_total, 3_600_000)
    m, rem = divmod(rem, 60_000)
    s, ms = divmod(rem, 1000)
    return f"{h:02d}:{m:02d}:{s:02d},{ms:03d}"


def write_srt(sentences: list[dict], dst: Path) -> None:
    dst.parent.mkdir(parents=True, exist_ok=True)
    blocks: list[str] = []
    for idx, row in enumerate(sentences, start=1):
        blocks.append(
            f"{idx}\n"
            f"{format_srt_time(row['start'])} --> {format_srt_time(row['end'])}\n"
            f"{row['text']}\n"
        )
    dst.write_text("\n".join(blocks), encoding="utf-8")


def parse_env_file(path: Path) -> dict[str, str]:
    values: dict[str, str] = {}
    if not path.is_file():
        return values
    try:
        for raw in path.read_text(encoding="utf-8").splitlines():
            line = raw.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, val = line.split("=", 1)
            key = key.strip()
            val = val.strip().strip("'\"")
            if key and val:
                values[key] = val
    except OSError:
        return {}
    return values


def load_merged_env() -> tuple[dict[str, str], Path | None]:
    vt_dir = find_video_talkcraft_dir()
    merged: dict[str, str] = {}
    skill_root = Path(__file__).resolve().parent.parent
    candidates = [skill_root / ".env", Path.cwd() / ".env"]
    if vt_dir:
        candidates.insert(0, vt_dir / ".env")
    for p in candidates:
        merged.update(parse_env_file(p))
    merged.update(os.environ)
    return merged, vt_dir


def find_video_talkcraft_dir() -> Path | None:
    home = Path.home()
    for candidate in (
        home / ".gemini" / "config" / "skills" / "video-talkcraft",
        home / ".skills-manager" / "skills" / "video-talkcraft",
        home / ".claude" / "skills" / "video-talkcraft",
        home / ".codex" / "skills" / "video-talkcraft",
    ):
        if (candidate / "scripts" / "tts_fishaudio.py").is_file():
            return candidate
    return None


def load_input_items(input_path: Path | None, text: str | None) -> list[dict]:
    """Return list of {'text': str, 'para_end': bool}."""
    if text is not None:
        raw_lines = text.splitlines()
    elif input_path is not None:
        if not input_path.is_file():
            raise FileNotFoundError(f"Input file not found: {input_path}")
        raw = input_path.read_text(encoding="utf-8")
        if input_path.suffix.lower() == ".json":
            data = json.loads(raw)
            if isinstance(data, dict):
                data = data.get("sentences")
            if not isinstance(data, list) or not all(isinstance(s, str) for s in data):
                raise ValueError("JSON input must be a list of strings or {'sentences': [...]}")
            items = [{"text": s.strip(), "para_end": False} for s in data if s.strip()]
            if not items:
                raise ValueError("JSON input contains no non-empty sentences")
            items[-1]["para_end"] = True
            return items
        raw_lines = raw.splitlines()
    else:
        raise ValueError("Provide either --input <file> or --text <string>")

    items: list[dict] = []
    for raw_line in raw_lines:
        line = raw_line.strip()
        if not line:
            if items:
                items[-1]["para_end"] = True
            continue
        if line.startswith("#"):
            continue
        items.append({"text": line, "para_end": False})

    if not items:
        raise ValueError("Input contains no non-empty spoken lines")
    items[-1]["para_end"] = True
    return items


def ensure_ffmpeg() -> str:
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        raise RuntimeError("ffmpeg not found in PATH. Please install ffmpeg first.")
    return ffmpeg


def decode_bytes_to_pcm_s16le(ffmpeg: str, audio_bytes: bytes, ext: str, sample_rate: int) -> bytes:
    with tempfile.TemporaryDirectory(prefix="tts-dec-") as tmp:
        src = Path(tmp) / f"in.{ext}"
        src.write_bytes(audio_bytes)
        proc = subprocess.run(
            [
                ffmpeg,
                "-v",
                "error",
                "-y",
                "-i",
                str(src),
                "-ar",
                str(sample_rate),
                "-ac",
                "1",
                "-f",
                "s16le",
                "-",
            ],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
        )
        if proc.returncode != 0 or not proc.stdout:
            err = proc.stderr.decode("utf-8", errors="replace").strip()
            raise RuntimeError(f"ffmpeg decode failed: {err}")
        return proc.stdout


def trim_pcm_edges(pcm: bytes, sample_rate: int, thr: int = 180) -> tuple[bytes, float]:
    """Trim leading/trailing near-silence while keeping 25ms lead and 80ms tail."""
    samples = array.array("h")
    samples.frombytes(pcm[: len(pcm) - (len(pcm) % 2)])
    n = len(samples)
    if n == 0:
        return b"", 0.0
    first = next((i for i, v in enumerate(samples) if abs(v) > thr), None)
    if first is None:
        return pcm, 0.0
    last = next((i for i in range(n - 1, -1, -1) if abs(samples[i]) > thr), n - 1)
    pad_lead = int(0.025 * sample_rate)
    pad_tail = int(0.080 * sample_rate)
    a = max(0, first - pad_lead)
    b = min(n, last + pad_tail)
    trimmed = samples[a:b].tobytes()
    return trimmed, a / float(sample_rate)


def encode_pcm_to_wav(
    ffmpeg: str,
    pcm: bytes,
    dst_wav: Path,
    sample_rate: int,
    channels: int,
) -> None:
    dst_wav.parent.mkdir(parents=True, exist_ok=True)
    proc = subprocess.run(
        [
            ffmpeg,
            "-y",
            "-v",
            "error",
            "-f",
            "s16le",
            "-ar",
            str(sample_rate),
            "-ac",
            "1",
            "-i",
            "pipe:0",
            "-ar",
            str(sample_rate),
            "-ac",
            str(channels),
            "-c:a",
            "pcm_s16le",
            str(dst_wav),
        ],
        input=pcm,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )
    if proc.returncode != 0:
        err = proc.stderr.decode("utf-8", errors="replace").strip()
        raise RuntimeError(f"ffmpeg encode WAV failed: {err}")


def build_words_from_boundaries(
    sentence: str,
    boundaries: list[dict],
    lead_cut: float,
    dur: float,
    offset: float,
) -> list[dict]:
    """Map edge-tts WordBoundary events onto CJK chars + Latin words for video-talkcraft."""
    # Extract spoken tokens from original sentence: single CJK char or contiguous ASCII alnum.
    raw_tokens: list[tuple[str, str]] = []
    buf = ""
    for ch in sentence:
        nch = normalized_text(ch)
        if not nch:
            if buf:
                raw_tokens.append((buf, normalized_text(buf)))
                buf = ""
            continue
        if nch.isascii():
            buf += ch
        else:
            if buf:
                raw_tokens.append((buf, normalized_text(buf)))
                buf = ""
            raw_tokens.append((ch, nch))
    if buf:
        raw_tokens.append((buf, normalized_text(buf)))

    if not raw_tokens:
        return []

    # Build character-level timeline from WordBoundary events (adjusted by lead_cut).
    norm_full = "".join(nt for _, nt in raw_tokens)
    char_spans: list[tuple[float, float] | None] = [None] * len(norm_full)
    cursor = 0
    for wb in boundaries:
        wt = normalized_text(wb["text"])
        if not wt:
            continue
        pos = norm_full.find(wt, cursor)
        if pos < 0:
            pos = norm_full.find(wt[0], cursor)
            if pos < 0:
                continue
        w_start = max(0.0, min(dur, wb["start"] - lead_cut))
        w_end = max(w_start, min(dur, wb["start"] + wb["duration"] - lead_cut))
        span_len = max(1, min(len(wt), len(norm_full) - pos))
        step = (w_end - w_start) / span_len
        for j in range(span_len):
            char_spans[pos + j] = (w_start + j * step, w_start + (j + 1) * step)
        cursor = pos + span_len

    # Fill any unmatched characters via linear interpolation between nearest matched anchors.
    n_chars = len(char_spans)
    known = [idx for idx, sp in enumerate(char_spans) if sp is not None]
    if not known:
        step = dur / max(1, n_chars)
        for i in range(n_chars):
            char_spans[i] = (i * step, (i + 1) * step)
    else:
        for i in range(n_chars):
            if char_spans[i] is not None:
                continue
            prev_idx = next((k for k in reversed(known) if k < i), None)
            next_idx = next((k for k in known if k > i), None)
            t0 = char_spans[prev_idx][1] if prev_idx is not None else 0.0
            t1 = char_spans[next_idx][0] if next_idx is not None else dur
            lo = (prev_idx + 1) if prev_idx is not None else 0
            hi = next_idx if next_idx is not None else n_chars
            cnt = max(1, hi - lo)
            rel = i - lo
            t1 = max(t0, t1)
            char_spans[i] = (t0 + (t1 - t0) * rel / cnt, t0 + (t1 - t0) * (rel + 1) / cnt)

    # Collapse back to CJK-char / Latin-word tokens and apply sentence offset.
    words: list[dict] = []
    pos = 0
    prev_t = offset
    for orig, nt in raw_tokens:
        k = len(nt)
        st = offset + char_spans[pos][0]
        en = offset + char_spans[pos + k - 1][1]
        st = max(prev_t, min(offset + dur, st))
        en = max(st, min(offset + dur, en))
        words.append({"text": orig, "start": round(st, 3), "end": round(en, 3)})
        prev_t = en
        pos += k
    return words


async def _edge_synth_one(text: str, voice: str, rate: str, retries: int) -> tuple[bytes, list[dict]]:
    try:
        import edge_tts
    except ImportError as exc:
        raise RuntimeError("edge-tts is not installed. Run: pip install edge-tts") from exc

    last_err = "unknown error"
    for attempt in range(1, retries + 1):
        audio = bytearray()
        boundaries: list[dict] = []
        try:
            try:
                comm = edge_tts.Communicate(text, voice=voice, rate=rate, boundary="WordBoundary")
            except TypeError:
                comm = edge_tts.Communicate(text, voice=voice, rate=rate)
            async for chunk in comm.stream():
                ctype = chunk.get("type")
                if ctype == "audio":
                    audio.extend(chunk["data"])
                elif ctype == "WordBoundary":
                    boundaries.append(
                        {
                            "start": chunk["offset"] / 1e7,
                            "duration": chunk["duration"] / 1e7,
                            "text": chunk["text"],
                        }
                    )
            if audio:
                return bytes(audio), boundaries
            last_err = "empty audio returned by edge-tts"
        except Exception as exc:
            last_err = f"{type(exc).__name__}: {exc}"

        if attempt < retries:
            delay = 1.5 * attempt
            print(
                f"[TTS] edge-tts retry {attempt}/{retries} ({last_err}); sleeping {delay:.1f}s...",
                file=sys.stderr,
            )
            await asyncio.sleep(delay)

    raise RuntimeError(f"edge-tts failed after {retries} retries for '{text[:24]}': {last_err}")


async def synthesize_with_edge_segmented(
    items: list[dict],
    voice: str,
    rate: str,
    sample_rate: int,
    retries: int,
    lead_sec: float,
    pause_sec: float,
    para_pause_sec: float,
    tail_sec: float,
    ffmpeg: str,
) -> tuple[bytes, dict]:
    parts: list[bytes] = []
    records: list[dict] = []
    frames = 0

    def add_silence(sec: float) -> None:
        nonlocal frames
        n = max(0, int(round(sec * sample_rate)))
        if n > 0:
            parts.append(bytes(n * 2))
            frames += n

    add_silence(lead_sec)
    for idx, item in enumerate(items):
        sent = item["text"]
        mp3_bytes, boundaries = await _edge_synth_one(sent, voice, rate, retries)
        raw_pcm = decode_bytes_to_pcm_s16le(ffmpeg, mp3_bytes, "mp3", sample_rate)
        pcm, lead_cut = trim_pcm_edges(raw_pcm, sample_rate)
        count = len(pcm) // 2
        dur = count / float(sample_rate)
        offset = frames / float(sample_rate)
        words = build_words_from_boundaries(sent, boundaries, lead_cut, dur, offset)
        records.append(
            {
                "i": idx,
                "text": sent,
                "start": round(offset, 3),
                "end": round(offset + dur, 3),
                "asr": "edge-tts-wordboundary",
                "match": 1.0 if boundaries else 0.95,
                "ok": True,
                "words": words,
            }
        )
        parts.append(pcm)
        frames += count
        if idx < len(items) - 1:
            add_silence(para_pause_sec if item["para_end"] else pause_sec)
    add_silence(tail_sec)

    total_sec = round(frames / float(sample_rate), 3)
    return b"".join(parts), {"sr": sample_rate, "total": total_sec, "sentences": records}


def synthesize_with_local_api(
    items: list[dict],
    env: dict[str, str],
    sample_rate: int,
    lead_sec: float,
    pause_sec: float,
    para_pause_sec: float,
    tail_sec: float,
    ffmpeg: str,
) -> tuple[bytes, dict]:
    """Synthesize via OpenAI-compatible local GPU TTS API (CosyVoice2 / IndexTTS / Fish-Speech)."""
    try:
        import requests
    except ImportError as exc:
        raise RuntimeError("Python package 'requests' is required for --engine local-api") from exc

    url = env.get("LOCAL_TTS_URL", "").strip()
    if not url:
        raise RuntimeError("LOCAL_TTS_URL is not configured")
    model = env.get("LOCAL_TTS_MODEL", "tts-1").strip()
    voice = env.get("LOCAL_TTS_VOICE", "default").strip()
    api_key = env.get("LOCAL_TTS_API_KEY", "").strip()
    headers = {"Content-Type": "application/json"}
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"

    parts: list[bytes] = []
    records: list[dict] = []
    frames = 0

    def add_silence(sec: float) -> None:
        nonlocal frames
        n = max(0, int(round(sec * sample_rate)))
        if n > 0:
            parts.append(bytes(n * 2))
            frames += n

    add_silence(lead_sec)
    for idx, item in enumerate(items):
        sent = item["text"]
        resp = requests.post(
            url,
            headers=headers,
            json={"model": model, "voice": voice, "input": sent, "response_format": "wav"},
            timeout=120,
        )
        resp.raise_for_status()
        raw_pcm = decode_bytes_to_pcm_s16le(ffmpeg, resp.content, "wav", sample_rate)
        pcm, _ = trim_pcm_edges(raw_pcm, sample_rate)
        count = len(pcm) // 2
        dur = count / float(sample_rate)
        offset = frames / float(sample_rate)
        # Uniform char interpolation within the exact sentence audio window.
        words = build_words_from_boundaries(sent, [], 0.0, dur, offset)
        records.append(
            {
                "i": idx,
                "text": sent,
                "start": round(offset, 3),
                "end": round(offset + dur, 3),
                "asr": "local-api-sentence",
                "match": 0.95,
                "ok": True,
                "words": words,
            }
        )
        parts.append(pcm)
        frames += count
        if idx < len(items) - 1:
            add_silence(para_pause_sec if item["para_end"] else pause_sec)
    add_silence(tail_sec)

    total_sec = round(frames / float(sample_rate), 3)
    return b"".join(parts), {"sr": sample_rate, "total": total_sec, "sentences": records}


def synthesize_with_fish(
    items: list[dict],
    output_wav: Path,
    sample_rate: int,
    channels: int,
    api_key: str,
    reference_id: str | None,
    fish_script: Path,
    pause_sec: float,
    timestamps_out: Path | None,
    timing_out: Path | None,
    srt_out: Path | None,
    ffmpeg: str,
) -> None:
    try:
        import requests  # noqa: F401
    except ImportError as exc:
        raise RuntimeError("Python package 'requests' is required for Fish Audio") from exc

    sentences = [it["text"] for it in items]
    with tempfile.TemporaryDirectory(prefix="fish-tts-") as tmp_dir:
        tmp = Path(tmp_dir)
        script_json = tmp / "script.json"
        raw_wav = tmp / "fish_raw.wav"
        raw_ts = timestamps_out if timestamps_out else (tmp / "timestamps.json")
        script_json.write_text(
            json.dumps({"sentences": sentences}, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
        cmd = [
            sys.executable,
            str(fish_script),
            str(script_json),
            str(raw_wav),
            str(raw_ts),
            "--api-key",
            api_key,
            "--sample-rate",
            str(sample_rate),
            "--pause-sec",
            str(pause_sec),
        ]
        if reference_id:
            cmd.extend(["--reference-id", reference_id])
        if timing_out:
            cmd.extend(["--timing-out", str(timing_out)])

        print(f"[TTS] Using Fish Audio via {fish_script}")
        proc = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        if proc.returncode != 0:
            err = proc.stderr.decode("utf-8", errors="replace").strip()
            out = proc.stdout.decode("utf-8", errors="replace").strip()
            raise RuntimeError(f"Fish Audio script failed: {err or out}")

        raw_pcm = decode_bytes_to_pcm_s16le(ffmpeg, raw_wav.read_bytes(), "wav", sample_rate)
        encode_pcm_to_wav(ffmpeg, raw_pcm, output_wav, sample_rate, channels)
        if srt_out and raw_ts.is_file():
            ts_data = json.loads(raw_ts.read_text(encoding="utf-8"))
            write_srt(ts_data.get("sentences", []), srt_out)


def inspect_wav(wav_path: Path) -> dict[str, object]:
    if not wav_path.is_file() or wav_path.stat().st_size == 0:
        raise RuntimeError(f"Output WAV is missing or empty: {wav_path}")
    with wave.open(str(wav_path), "rb") as wf:
        sr = wf.getframerate()
        ch = wf.getnchannels()
        sw = wf.getsampwidth()
        frames = wf.getnframes()
        duration = frames / float(sr) if sr else 0.0
    if frames == 0 or duration <= 0:
        raise RuntimeError(f"Output WAV contains zero audio frames: {wav_path}")
    return {
        "path": str(wav_path.resolve()),
        "sample_rate": sr,
        "channels": ch,
        "bit_depth": sw * 8,
        "duration_sec": round(duration, 3),
        "size_bytes": wav_path.stat().st_size,
    }


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Generate 24kHz mono WAV + video-talkcraft zero-ASR timestamps/timing."
    )
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--input", "-i", type=Path, help="Plain text (.txt) or script.json file")
    group.add_argument("--text", "-t", type=str, help="Direct text string (newlines split sentences)")
    parser.add_argument("--output", "-o", type=Path, required=True, help="Output WAV file path")
    parser.add_argument(
        "--engine",
        choices=["auto", "fish", "local-api", "edge"],
        default="auto",
        help="TTS engine (default: auto = Fish Audio -> local-api -> edge-tts)",
    )
    parser.add_argument("--voice", default=DEFAULT_VOICE, help=f"edge-tts voice (default: {DEFAULT_VOICE})")
    parser.add_argument("--rate", default=DEFAULT_RATE, help=f"edge-tts rate (default: {DEFAULT_RATE})")
    parser.add_argument("--sample-rate", type=int, default=DEFAULT_SAMPLE_RATE, help="WAV sample rate Hz")
    parser.add_argument("--channels", type=int, default=DEFAULT_CHANNELS, help="WAV channels (1 or 2)")
    parser.add_argument("--lead-sec", type=float, default=DEFAULT_LEAD_SEC, help="Leading silence sec")
    parser.add_argument("--pause-sec", type=float, default=DEFAULT_PAUSE_SEC, help="Inter-sentence pause sec")
    parser.add_argument(
        "--para-pause-sec",
        type=float,
        default=DEFAULT_PARA_PAUSE_SEC,
        help="Paragraph-break pause sec (blank line in script)",
    )
    parser.add_argument("--tail-sec", type=float, default=DEFAULT_TAIL_SEC, help="Trailing silence sec")
    parser.add_argument("--retries", type=int, default=DEFAULT_EDGE_RETRIES, help="edge-tts max retries")
    parser.add_argument("--timestamps-out", type=Path, default=None, help="Output video-talkcraft timestamps.json")
    parser.add_argument("--timing-out", type=Path, default=None, help="Output Remotion timing.json")
    parser.add_argument("--srt-out", type=Path, default=None, help="Optional output SRT subtitle file")
    parser.add_argument("--no-fallback", action="store_true", help="Disable fallback to edge-tts")
    return parser


def main() -> int:
    configure_stdio()
    parser = build_parser()
    args = parser.parse_args()

    if args.sample_rate <= 0 or args.channels not in (1, 2):
        parser.error("--sample-rate must be > 0 and --channels must be 1 or 2")

    try:
        ffmpeg = ensure_ffmpeg()
        items = load_input_items(args.input, args.text)
        env, vt_dir = load_merged_env()
        fish_key = (env.get("FISH_AUDIO_API_KEY") or env.get("FISH_API_KEY") or "").strip()
        fish_ref = (env.get("FISH_AUDIO_REFERENCE_ID") or "").strip() or None
        fish_script = (vt_dir / "scripts" / "tts_fishaudio.py") if vt_dir else None
        local_url = (env.get("LOCAL_TTS_URL") or "").strip()

        used_engine = ""
        pcm: bytes | None = None
        timestamps: dict | None = None

        # 1. Fish Audio
        if args.engine in ("auto", "fish"):
            if fish_key and fish_script and fish_script.is_file():
                try:
                    synthesize_with_fish(
                        items=items,
                        output_wav=args.output,
                        sample_rate=args.sample_rate,
                        channels=args.channels,
                        api_key=fish_key,
                        reference_id=fish_ref,
                        fish_script=fish_script,
                        pause_sec=args.pause_sec,
                        timestamps_out=args.timestamps_out,
                        timing_out=args.timing_out,
                        srt_out=args.srt_out,
                        ffmpeg=ffmpeg,
                    )
                    used_engine = "fish-audio"
                except Exception as exc:
                    if args.engine == "fish" or args.no_fallback:
                        raise
                    print(f"[TTS] Fish Audio failed ({exc}); trying next engine...", file=sys.stderr)
            elif args.engine == "fish":
                raise RuntimeError("FISH_AUDIO_API_KEY or video-talkcraft/scripts/tts_fishaudio.py not found")

        # 2. Local GPU OpenAI-compatible API
        if not used_engine and args.engine in ("auto", "local-api"):
            if local_url:
                try:
                    print(f"[TTS] Using local GPU TTS API: {local_url}")
                    pcm, timestamps = synthesize_with_local_api(
                        items=items,
                        env=env,
                        sample_rate=args.sample_rate,
                        lead_sec=args.lead_sec,
                        pause_sec=args.pause_sec,
                        para_pause_sec=args.para_pause_sec,
                        tail_sec=args.tail_sec,
                        ffmpeg=ffmpeg,
                    )
                    used_engine = "local-api"
                except Exception as exc:
                    if args.engine == "local-api" or args.no_fallback:
                        raise
                    print(f"[TTS] Local API failed ({exc}); falling back to edge-tts...", file=sys.stderr)
            elif args.engine == "local-api":
                raise RuntimeError("LOCAL_TTS_URL is not configured")

        # 3. Free edge-tts fallback (zero-ASR WordBoundary timing)
        if not used_engine:
            if args.engine == "auto":
                print(
                    f"[TTS] Fish Audio / Local TTS not configured; using free edge-tts "
                    f"({args.voice}, rate={args.rate}, segmented zero-ASR timing)."
                )
            else:
                print(f"[TTS] Using edge-tts ({args.voice}, rate={args.rate})")
            pcm, timestamps = asyncio.run(
                synthesize_with_edge_segmented(
                    items=items,
                    voice=args.voice,
                    rate=args.rate,
                    sample_rate=args.sample_rate,
                    retries=max(1, args.retries),
                    lead_sec=args.lead_sec,
                    pause_sec=args.pause_sec,
                    para_pause_sec=args.para_pause_sec,
                    tail_sec=args.tail_sec,
                    ffmpeg=ffmpeg,
                )
            )
            used_engine = "edge-tts"

        if pcm is not None and timestamps is not None:
            encode_pcm_to_wav(ffmpeg, pcm, args.output, args.sample_rate, args.channels)
            if args.timestamps_out:
                args.timestamps_out.parent.mkdir(parents=True, exist_ok=True)
                args.timestamps_out.write_text(
                    json.dumps(timestamps, ensure_ascii=False, indent=2),
                    encoding="utf-8",
                )
            if args.timing_out:
                args.timing_out.parent.mkdir(parents=True, exist_ok=True)
                timing = make_timing_data(timestamps)
                args.timing_out.write_text(
                    json.dumps(timing, ensure_ascii=False, indent=1),
                    encoding="utf-8",
                )
            if args.srt_out:
                write_srt(timestamps["sentences"], args.srt_out)

        info = inspect_wav(args.output)
        print(
            f"[TTS] OK engine={used_engine} sentences={len(items)} path={info['path']} "
            f"sr={info['sample_rate']}Hz ch={info['channels']} bits={info['bit_depth']} "
            f"dur={info['duration_sec']}s size={info['size_bytes']}B"
        )
        if args.timestamps_out:
            print(f"[TTS] Wrote timestamps: {args.timestamps_out.resolve()}")
        if args.timing_out:
            print(f"[TTS] Wrote Remotion timing: {args.timing_out.resolve()}")
        if args.srt_out:
            print(f"[TTS] Wrote SRT: {args.srt_out.resolve()}")
        return 0
    except Exception as exc:
        print(f"[TTS] ERROR: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
