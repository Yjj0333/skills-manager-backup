#!/usr/bin/env python3
"""Standalone TTS generator for ai-weekly-video-bot.

Priority in `--engine auto` (default):
  1. Local Fish Audio (via video-talkcraft/scripts/tts_fishaudio.py when
     FISH_AUDIO_API_KEY / FISH_API_KEY is configured and `requests` is available).
  2. Free `edge-tts` fallback (default voice: zh-CN-YunxiNeural, rate: +0%).

Always normalizes final output through `ffmpeg` to 24kHz mono 16-bit PCM WAV
(sample rate and channel count are configurable via CLI flags).
"""
from __future__ import annotations

import argparse
import asyncio
import json
import os
import shutil
import subprocess
import sys
import tempfile
import wave
from pathlib import Path

DEFAULT_VOICE = "zh-CN-YunxiNeural"
DEFAULT_RATE = "+0%"
DEFAULT_SAMPLE_RATE = 24000
DEFAULT_CHANNELS = 1
DEFAULT_EDGE_RETRIES = 4


def configure_stdio() -> None:
    """Ensure UTF-8 console output on Windows without crashing."""
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            try:
                stream.reconfigure(encoding="utf-8", errors="replace")
            except Exception:
                pass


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


def find_video_talkcraft_dir() -> Path | None:
    home = Path.home()
    candidates = [
        home / ".gemini" / "config" / "skills" / "video-talkcraft",
        home / ".skills-manager" / "skills" / "video-talkcraft",
        home / ".claude" / "skills" / "video-talkcraft",
        home / ".codex" / "skills" / "video-talkcraft",
    ]
    for candidate in candidates:
        if (candidate / "scripts" / "tts_fishaudio.py").is_file():
            return candidate
    return None


def detect_fish_audio() -> tuple[str | None, str | None, Path | None]:
    """Return (api_key, reference_id, fish_script_path) if Fish Audio is configured."""
    vt_dir = find_video_talkcraft_dir()
    fish_script = (vt_dir / "scripts" / "tts_fishaudio.py") if vt_dir else None

    env_sources: list[dict[str, str]] = [dict(os.environ)]
    skill_root = Path(__file__).resolve().parent.parent
    dotenv_candidates = [Path.cwd() / ".env", skill_root / ".env"]
    if vt_dir:
        dotenv_candidates.append(vt_dir / ".env")
    for env_path in dotenv_candidates:
        parsed = parse_env_file(env_path)
        if parsed:
            env_sources.append(parsed)

    api_key = None
    ref_id = None
    for src in env_sources:
        if not api_key:
            api_key = src.get("FISH_AUDIO_API_KEY") or src.get("FISH_API_KEY")
        if not ref_id:
            ref_id = src.get("FISH_AUDIO_REFERENCE_ID")

    if api_key:
        api_key = api_key.strip() or None
    if ref_id:
        ref_id = ref_id.strip() or None

    return api_key, ref_id, fish_script


def load_input_sentences(input_path: Path | None, text: str | None) -> list[str]:
    if text is not None:
        lines = [ln.strip() for ln in text.splitlines() if ln.strip()]
        if not lines:
            raise ValueError("--text must contain non-empty spoken text")
        return lines

    if input_path is None:
        raise ValueError("Provide either --input <file> or --text <string>")
    if not input_path.is_file():
        raise FileNotFoundError(f"Input file not found: {input_path}")

    raw = input_path.read_text(encoding="utf-8")
    if input_path.suffix.lower() == ".json":
        data = json.loads(raw)
        if isinstance(data, dict):
            data = data.get("sentences")
        if not isinstance(data, list) or not all(isinstance(s, str) for s in data):
            raise ValueError("JSON input must be a list of strings or {'sentences': [...]}")
        lines = [s.strip() for s in data if s.strip()]
    else:
        lines = [ln.strip() for ln in raw.splitlines() if ln.strip()]

    if not lines:
        raise ValueError(f"Input file contains no non-empty text: {input_path}")
    return lines


def ensure_ffmpeg() -> str:
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        raise RuntimeError("ffmpeg not found in PATH. Please install ffmpeg first.")
    return ffmpeg


def convert_to_wav(
    ffmpeg: str,
    src_audio: Path,
    dst_wav: Path,
    sample_rate: int,
    channels: int,
) -> None:
    dst_wav.parent.mkdir(parents=True, exist_ok=True)
    cmd = [
        ffmpeg,
        "-y",
        "-v",
        "error",
        "-i",
        str(src_audio),
        "-ar",
        str(sample_rate),
        "-ac",
        str(channels),
        "-c:a",
        "pcm_s16le",
        str(dst_wav),
    ]
    proc = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    if proc.returncode != 0:
        err = proc.stderr.decode("utf-8", errors="replace").strip()
        raise RuntimeError(f"ffmpeg conversion failed (exit {proc.returncode}): {err}")


def synthesize_with_fish(
    sentences: list[str],
    output_wav: Path,
    sample_rate: int,
    channels: int,
    api_key: str,
    reference_id: str | None,
    fish_script: Path,
    timestamps_out: Path | None,
    ffmpeg: str,
) -> None:
    try:
        import requests  # noqa: F401
    except ImportError as exc:
        raise RuntimeError("Python package 'requests' is required for Fish Audio") from exc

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
        ]
        if reference_id:
            cmd.extend(["--reference-id", reference_id])

        print(f"[TTS] Using Fish Audio via {fish_script}")
        proc = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        if proc.returncode != 0:
            err = proc.stderr.decode("utf-8", errors="replace").strip()
            out = proc.stdout.decode("utf-8", errors="replace").strip()
            raise RuntimeError(f"Fish Audio script failed: {err or out}")

        convert_to_wav(ffmpeg, raw_wav, output_wav, sample_rate, channels)


async def _edge_stream(text: str, voice: str, rate: str, retries: int) -> tuple[bytes, list[dict]]:
    try:
        import edge_tts
    except ImportError as exc:
        raise RuntimeError(
            "Python package 'edge-tts' is not installed. Run: pip install edge-tts"
        ) from exc

    last_err = "unknown error"
    for attempt in range(1, retries + 1):
        audio = bytearray()
        words: list[dict] = []
        try:
            try:
                comm = edge_tts.Communicate(
                    text,
                    voice=voice,
                    rate=rate,
                    boundary="WordBoundary",
                )
            except TypeError:
                comm = edge_tts.Communicate(text, voice=voice, rate=rate)

            async for chunk in comm.stream():
                ctype = chunk.get("type")
                if ctype == "audio":
                    audio.extend(chunk["data"])
                elif ctype == "WordBoundary":
                    words.append(
                        {
                            "start": round(chunk["offset"] / 1e7, 4),
                            "duration": round(chunk["duration"] / 1e7, 4),
                            "text": chunk["text"],
                        }
                    )

            if audio:
                return bytes(audio), words
            last_err = "empty audio returned by edge-tts endpoint"
        except Exception as exc:
            last_err = f"{type(exc).__name__}: {exc}"

        if attempt < retries:
            delay = 1.5 * attempt
            print(
                f"[TTS] edge-tts attempt {attempt}/{retries} failed ({last_err}); retrying in {delay:.1f}s...",
                file=sys.stderr,
            )
            await asyncio.sleep(delay)

    raise RuntimeError(f"edge-tts failed after {retries} attempts: {last_err}")


def synthesize_with_edge(
    sentences: list[str],
    output_wav: Path,
    voice: str,
    rate: str,
    sample_rate: int,
    channels: int,
    retries: int,
    timestamps_out: Path | None,
    ffmpeg: str,
) -> None:
    full_text = "\n".join(sentences)
    print(f"[TTS] Using edge-tts (voice={voice}, rate={rate})")
    audio_bytes, word_boundaries = asyncio.run(_edge_stream(full_text, voice, rate, retries))

    with tempfile.TemporaryDirectory(prefix="edge-tts-") as tmp_dir:
        tmp_mp3 = Path(tmp_dir) / "edge_raw.mp3"
        tmp_mp3.write_bytes(audio_bytes)
        convert_to_wav(ffmpeg, tmp_mp3, output_wav, sample_rate, channels)

    if timestamps_out:
        timestamps_out.parent.mkdir(parents=True, exist_ok=True)
        payload = {
            "engine": "edge-tts",
            "voice": voice,
            "rate": rate,
            "sample_rate": sample_rate,
            "word_boundaries": word_boundaries,
        }
        timestamps_out.write_text(
            json.dumps(payload, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )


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
        description="Generate 24kHz mono WAV voiceover (Fish Audio priority, edge-tts fallback)."
    )
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--input", "-i", type=Path, help="Path to plain text (.txt) or script.json file")
    group.add_argument("--text", "-t", type=str, help="Direct text string to synthesize")
    parser.add_argument("--output", "-o", type=Path, required=True, help="Output WAV file path")
    parser.add_argument(
        "--engine",
        choices=["auto", "fish", "edge"],
        default="auto",
        help="TTS engine selection (default: auto = Fish Audio if configured else edge-tts)",
    )
    parser.add_argument(
        "--voice",
        default=DEFAULT_VOICE,
        help=f"edge-tts voice name (default: {DEFAULT_VOICE})",
    )
    parser.add_argument(
        "--rate",
        default=DEFAULT_RATE,
        help=f"edge-tts speaking rate, e.g. +0%%, +10%%, -5%% (default: {DEFAULT_RATE})",
    )
    parser.add_argument(
        "--sample-rate",
        type=int,
        default=DEFAULT_SAMPLE_RATE,
        help=f"Output WAV sample rate in Hz (default: {DEFAULT_SAMPLE_RATE})",
    )
    parser.add_argument(
        "--channels",
        type=int,
        default=DEFAULT_CHANNELS,
        help=f"Output WAV channel count (default: {DEFAULT_CHANNELS} = mono)",
    )
    parser.add_argument(
        "--retries",
        type=int,
        default=DEFAULT_EDGE_RETRIES,
        help=f"Max retries for edge-tts (default: {DEFAULT_EDGE_RETRIES})",
    )
    parser.add_argument(
        "--timestamps-out",
        type=Path,
        default=None,
        help="Optional JSON path to save timestamps / word boundaries",
    )
    parser.add_argument(
        "--no-fallback",
        action="store_true",
        help="Do not fall back to edge-tts when Fish Audio is selected or fails",
    )
    return parser


def main() -> int:
    configure_stdio()
    parser = build_parser()
    args = parser.parse_args()

    if args.sample_rate <= 0 or args.channels not in (1, 2):
        parser.error("--sample-rate must be > 0 and --channels must be 1 or 2")

    try:
        ffmpeg = ensure_ffmpeg()
        sentences = load_input_sentences(args.input, args.text)
        used_engine = ""

        if args.engine in ("auto", "fish"):
            api_key, ref_id, fish_script = detect_fish_audio()
            if api_key and fish_script:
                try:
                    synthesize_with_fish(
                        sentences=sentences,
                        output_wav=args.output,
                        sample_rate=args.sample_rate,
                        channels=args.channels,
                        api_key=api_key,
                        reference_id=ref_id,
                        fish_script=fish_script,
                        timestamps_out=args.timestamps_out,
                        ffmpeg=ffmpeg,
                    )
                    used_engine = "fish-audio"
                except Exception as exc:
                    if args.engine == "fish" or args.no_fallback:
                        raise
                    print(
                        f"[TTS] Fish Audio failed ({exc}); falling back to edge-tts...",
                        file=sys.stderr,
                    )
            else:
                if args.engine == "fish":
                    raise RuntimeError(
                        "Fish Audio requested (--engine fish) but FISH_AUDIO_API_KEY or "
                        "video-talkcraft/scripts/tts_fishaudio.py was not found."
                    )
                print(
                    f"[TTS] Fish Audio not configured; falling back to free edge-tts "
                    f"({args.voice}, rate={args.rate})."
                )

        if not used_engine:
            synthesize_with_edge(
                sentences=sentences,
                output_wav=args.output,
                voice=args.voice,
                rate=args.rate,
                sample_rate=args.sample_rate,
                channels=args.channels,
                retries=max(1, args.retries),
                timestamps_out=args.timestamps_out,
                ffmpeg=ffmpeg,
            )
            used_engine = "edge-tts"

        info = inspect_wav(args.output)
        info["engine"] = used_engine
        print(
            f"[TTS] OK engine={info['engine']} path={info['path']} "
            f"sr={info['sample_rate']}Hz ch={info['channels']} "
            f"bits={info['bit_depth']} dur={info['duration_sec']}s "
            f"size={info['size_bytes']}B"
        )
        return 0
    except Exception as exc:
        print(f"[TTS] ERROR: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
