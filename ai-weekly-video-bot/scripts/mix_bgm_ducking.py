#!/usr/bin/env python3
"""BGM auto-ducking + two-pass linear EBU R128 loudnorm (-15 LUFS) mixer (v3).

Features:
  - Auto-picks tech BGM from installed `video-shotcraft/assets/audio/bgm/` (`--preset tech-house`)
    or custom `--bgm <path>`.
  - Seamless BGM loop with crossfade when video is longer than BGM, plus smooth intro/outro fades.
  - Sample-accurate smooth cosine ducking envelope at 48kHz stereo:
      * Speech windows (from `--timestamps` sentences, or short-time RMS voice detector): `--duck-db` (default -22 dB)
      * Breath gaps >= 0.45s / intro / outro: smoothly rebounds to `--cruise-db` (default -14 dB)
  - Two-pass linear `loudnorm=I=-15:TP=-1.5:LRA=11` to 48kHz 192kbps AAC (muxed with `-c:v copy` if input is MP4).
  - Supports `--also-nobgm` to emit `<stem>_nobgm.<ext>` alongside the main output (video-shotcraft dual delivery).
"""
from __future__ import annotations

import argparse
import json
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np

_SKILL_ROOT = Path(__file__).resolve().parent.parent
if str(_SKILL_ROOT) not in sys.path:
    sys.path.insert(0, str(_SKILL_ROOT))
from runtime.upstreams import find_skill_dir  # noqa: E402

PRESET_MAP = {
    "tech-house": "bgm-tech-house.mp3",
    "house-vibez": "house-vibez.mp3",
    "hiphop": "tonight-hiphop.mp3",
    "cat-walk": "cat-walk.mp3",
    "nba": "g-eazy-nba-type.mp3",
}
SR = 48000


def configure_stdio() -> None:
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            try:
                stream.reconfigure(encoding="utf-8", errors="replace")
            except Exception:
                pass


def find_shotcraft_bgm_dir() -> Path | None:
    base = find_skill_dir("video-shotcraft")
    if base:
        d = base / "assets" / "audio" / "bgm"
        if d.is_dir():
            return d
    return None


def decode_stereo_f32(ffmpeg: str, media_path: Path) -> np.ndarray:
    proc = subprocess.run(
        [
            ffmpeg,
            "-v",
            "error",
            "-i",
            str(media_path),
            "-vn",
            "-ac",
            "2",
            "-ar",
            str(SR),
            "-f",
            "f32le",
            "-",
        ],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )
    if proc.returncode != 0 or not proc.stdout:
        err = proc.stderr.decode("utf-8", errors="replace").strip()
        raise RuntimeError(f"Failed to decode audio from {media_path}: {err}")
    arr = np.frombuffer(proc.stdout, dtype=np.float32).copy()
    n = len(arr) // 2
    return arr[: n * 2].reshape(n, 2)


def loop_bgm_seamless(bgm: np.ndarray, target_frames: int, xfade_sec: float = 1.5) -> np.ndarray:
    if len(bgm) >= target_frames:
        return bgm[:target_frames].copy()
    xf = min(int(xfade_sec * SR), len(bgm) // 4)
    if xf < 100:
        reps = (target_frames // len(bgm)) + 1
        return np.tile(bgm, (reps, 1))[:target_frames].copy()

    out = bgm.copy()
    fade_out = np.linspace(1.0, 0.0, xf, dtype=np.float32)[:, None]
    fade_in = 1.0 - fade_out
    while len(out) < target_frames:
        head = bgm[:xf]
        out[-xf:] = out[-xf:] * fade_out + head * fade_in
        out = np.vstack([out, bgm[xf:]])
    return out[:target_frames].copy()


def build_ducking_envelope(
    n_frames: int,
    main_audio: np.ndarray,
    timestamps_path: Path | None,
    duck_db: float,
    cruise_db: float,
    min_gap_sec: float = 0.45,
    ramp_sec: float = 0.24,
) -> np.ndarray:
    """Build smooth per-sample BGM gain envelope at 100Hz control rate then upsample."""
    ctrl_hz = 100
    n_ctrl = max(2, int(np.ceil(n_frames / float(SR) * ctrl_hz)) + 1)
    speech_mask = np.zeros(n_ctrl, dtype=bool)

    if timestamps_path and timestamps_path.is_file():
        data = json.loads(timestamps_path.read_text(encoding="utf-8"))
        sentences = data.get("sentences", [])
        # Merge intervals whose silence gap is shorter than min_gap_sec so BGM doesn't pump rapidly
        intervals: list[list[float]] = []
        for s in sentences:
            st = max(0.0, float(s["start"]) - 0.10)
            en = float(s["end"]) + 0.14
            if intervals and (st - intervals[-1][1]) < min_gap_sec:
                intervals[-1][1] = max(intervals[-1][1], en)
            else:
                intervals.append([st, en])
        for st, en in intervals:
            i0 = max(0, int(round(st * ctrl_hz)))
            i1 = min(n_ctrl, int(round(en * ctrl_hz)))
            speech_mask[i0:i1] = True
    else:
        # RMS energy detector fallback
        mono = np.mean(np.abs(main_audio), axis=1)
        hop = SR // ctrl_hz
        for i in range(min(n_ctrl, len(mono) // hop)):
            rms = float(np.sqrt(np.mean(mono[i * hop : (i + 1) * hop] ** 2)))
            if rms > 0.012:
                speech_mask[i] = True
        # Dilate short gaps < min_gap_sec
        gap_bins = int(round(min_gap_sec * ctrl_hz))
        in_gap = 0
        for i in range(n_ctrl):
            if not speech_mask[i]:
                in_gap += 1
            else:
                if 0 < in_gap < gap_bins:
                    speech_mask[i - in_gap : i] = True
                in_gap = 0

    g_duck = float(10.0 ** (duck_db / 20.0))
    g_cruise = float(10.0 ** (cruise_db / 20.0))
    target_ctrl = np.where(speech_mask, g_duck, g_cruise).astype(np.float32)

    # Smooth with symmetric Hann window of width `2 * ramp_sec`
    k_len = max(3, int(round(ramp_sec * ctrl_hz)) * 2 + 1)
    kernel = np.hanning(k_len).astype(np.float32)
    kernel /= kernel.sum()
    padded = np.pad(target_ctrl, (k_len // 2, k_len // 2), mode="edge")
    smooth_ctrl = np.convolve(padded, kernel, mode="valid")[:n_ctrl]

    ctrl_x = np.linspace(0.0, 1.0, len(smooth_ctrl), dtype=np.float32)
    sample_x = np.linspace(0.0, 1.0, n_frames, dtype=np.float32)
    return np.interp(sample_x, ctrl_x, smooth_ctrl).astype(np.float32)


def apply_fades_and_headroom(mix: np.ndarray) -> np.ndarray:
    peak = float(np.max(np.abs(mix)))
    if peak > 0.94:
        mix = mix * (0.94 / peak)
    return mix.astype(np.float32)


def two_pass_loudnorm_export(
    ffmpeg: str,
    pcm_stereo_f32: np.ndarray,
    video_source: Path | None,
    dst_path: Path,
    target_i: float = -15.0,
) -> dict[str, str]:
    dst_path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="loudnorm-") as tmp_dir:
        raw_wav = Path(tmp_dir) / "pre_ln.wav"
        proc_w = subprocess.run(
            [
                ffmpeg,
                "-y",
                "-v",
                "error",
                "-f",
                "f32le",
                "-ar",
                str(SR),
                "-ac",
                "2",
                "-i",
                "pipe:0",
                "-c:a",
                "pcm_s16le",
                str(raw_wav),
            ],
            input=pcm_stereo_f32.tobytes(),
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
        )
        if proc_w.returncode != 0:
            raise RuntimeError(f"Temp WAV write failed: {proc_w.stderr.decode('utf-8', 'replace')}")

        # Pass 1: measure
        p1 = subprocess.run(
            [
                ffmpeg,
                "-i",
                str(raw_wav),
                "-af",
                f"loudnorm=I={target_i}:TP=-1.5:LRA=11:print_format=json",
                "-f",
                "null",
                "-",
            ],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
        )
        stderr_txt = p1.stderr.decode("utf-8", errors="replace")
        m = re.search(r"\{\s*\"input_i\".*?\}", stderr_txt, flags=re.S)
        if not m:
            raise RuntimeError(f"loudnorm pass 1 failed to emit JSON:\n{stderr_txt[-600:]}")
        stats = json.loads(m.group(0))

        af_pass2 = (
            f"loudnorm=I={target_i}:TP=-1.5:LRA=11:"
            f"measured_I={stats['input_i']}:measured_TP={stats['input_tp']}:"
            f"measured_LRA={stats['input_lra']}:measured_thresh={stats['input_thresh']}:"
            f"offset={stats['target_offset']}:linear=true"
        )

        is_audio_only = dst_path.suffix.lower() in (".wav", ".m4a", ".aac", ".mp3")
        if video_source and not is_audio_only:
            cmd2 = [
                ffmpeg,
                "-y",
                "-v",
                "error",
                "-i",
                str(video_source),
                "-i",
                str(raw_wav),
                "-map",
                "0:v:0",
                "-map",
                "1:a:0",
                "-c:v",
                "copy",
                "-af",
                af_pass2,
                "-ar",
                str(SR),
                "-c:a",
                "aac",
                "-b:a",
                "192k",
                "-shortest",
                str(dst_path),
            ]
        elif dst_path.suffix.lower() == ".wav":
            cmd2 = [
                ffmpeg,
                "-y",
                "-v",
                "error",
                "-i",
                str(raw_wav),
                "-af",
                af_pass2,
                "-ar",
                str(SR),
                "-c:a",
                "pcm_s16le",
                str(dst_path),
            ]
        else:
            cmd2 = [
                ffmpeg,
                "-y",
                "-v",
                "error",
                "-i",
                str(raw_wav),
                "-af",
                af_pass2,
                "-ar",
                str(SR),
                "-c:a",
                "aac",
                "-b:a",
                "192k",
                str(dst_path),
            ]

        p2 = subprocess.run(cmd2, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        if p2.returncode != 0:
            raise RuntimeError(f"loudnorm pass 2 failed: {p2.stderr.decode('utf-8', 'replace')}")
        return stats


def main() -> int:
    configure_stdio()
    parser = argparse.ArgumentParser(description="Mix BGM with voice ducking + 2-pass -15 LUFS loudnorm.")
    src_group = parser.add_mutually_exclusive_group(required=True)
    src_group.add_argument("--video", type=Path, help="Input MP4/MOV containing voice+SFX audio and video stream")
    src_group.add_argument("--voice", type=Path, help="Standalone voice/mix WAV/MP3 (for audio-only output)")
    parser.add_argument("--output", "-o", type=Path, required=True, help="Output MP4 or WAV path")
    parser.add_argument("--timestamps", type=Path, default=None, help="Optional timestamps.json for exact speech ducking")
    parser.add_argument("--bgm", type=Path, default=None, help="Custom BGM audio file")
    parser.add_argument("--preset", choices=list(PRESET_MAP.keys()), default="tech-house", help="Built-in Shotcraft BGM")
    parser.add_argument("--no-bgm", action="store_true", help="Skip BGM and only run 2-pass -15 LUFS loudnorm")
    parser.add_argument("--also-nobgm", action="store_true", help="Also emit <output_stem>_nobgm<ext>")
    parser.add_argument("--duck-db", type=float, default=-22.0, help="BGM level during speech in dB (default: -22)")
    parser.add_argument("--cruise-db", type=float, default=-14.0, help="BGM level during pauses/intro/outro in dB (default: -14)")
    parser.add_argument("--fade-in-sec", type=float, default=1.2)
    parser.add_argument("--fade-out-sec", type=float, default=2.0)
    args = parser.parse_args()

    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        print("[MIX] ERROR: ffmpeg not found in PATH", file=sys.stderr)
        return 1

    primary_media = args.video or args.voice
    assert primary_media is not None
    if not primary_media.is_file():
        print(f"[MIX] ERROR: Input media not found: {primary_media}", file=sys.stderr)
        return 1

    try:
        main_audio = decode_stereo_f32(ffmpeg, primary_media)
        n_frames = len(main_audio)

        if args.no_bgm:
            stats = two_pass_loudnorm_export(ffmpeg, apply_fades_and_headroom(main_audio), args.video, args.output)
            print(f"[MIX] OK (no-bgm loudnorm) input_i={stats.get('input_i')}LUFS -> {args.output.resolve()}")
            return 0

        bgm_path = args.bgm
        if bgm_path is None:
            bgm_dir = find_shotcraft_bgm_dir()
            if not bgm_dir:
                raise RuntimeError("video-shotcraft BGM folder not found; pass --bgm explicitly")
            bgm_path = bgm_dir / PRESET_MAP[args.preset]
        if not bgm_path.is_file():
            raise FileNotFoundError(f"BGM file not found: {bgm_path}")

        bgm_raw = decode_stereo_f32(ffmpeg, bgm_path)
        # Normalize BGM peak to 0.85 before applying dB envelope so dB numbers have consistent perceptual meaning
        bgm_peak = float(np.max(np.abs(bgm_raw))) or 1.0
        bgm_norm = bgm_raw * (0.85 / bgm_peak)
        bgm_looped = loop_bgm_seamless(bgm_norm, n_frames)

        # Intro / outro fades on BGM
        fi = min(n_frames // 3, int(round(args.fade_in_sec * SR)))
        fo = min(n_frames // 3, int(round(args.fade_out_sec * SR)))
        if fi > 0:
            bgm_looped[:fi] *= np.linspace(0.0, 1.0, fi, dtype=np.float32)[:, None]
        if fo > 0:
            bgm_looped[-fo:] *= np.linspace(1.0, 0.0, fo, dtype=np.float32)[:, None]

        env = build_ducking_envelope(
            n_frames=n_frames,
            main_audio=main_audio,
            timestamps_path=args.timestamps,
            duck_db=args.duck_db,
            cruise_db=args.cruise_db,
        )
        mixed = apply_fades_and_headroom(main_audio + bgm_looped * env[:, None])
        stats = two_pass_loudnorm_export(ffmpeg, mixed, args.video, args.output)
        print(
            f"[MIX] OK bgm={bgm_path.name} duck={args.duck_db}dB cruise={args.cruise_db}dB "
            f"pre_LUFS={stats.get('input_i')} -> -15.0 LUFS :: {args.output.resolve()}"
        )

        if args.also_nobgm:
            nobgm_out = args.output.with_name(f"{args.output.stem}_nobgm{args.output.suffix}")
            two_pass_loudnorm_export(ffmpeg, apply_fades_and_headroom(main_audio), args.video, nobgm_out)
            print(f"[MIX] OK dual no-BGM edition -> {nobgm_out.resolve()}")
        return 0
    except Exception as exc:
        print(f"[MIX] ERROR: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
