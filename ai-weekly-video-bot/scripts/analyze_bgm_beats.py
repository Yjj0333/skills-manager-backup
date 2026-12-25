#!/usr/bin/env python3
"""BGM beat-grid fitting + 3-band (kick/snare/hihat) transient analyzer for Mode 2 (1B GitHub promo).

Implements video-shotcraft/references/music-beat-sync.md using zero-network pure `ffmpeg + numpy`
DSP (STFT spectral flux + autocorrelation/Ellis DP beat tracking + least-squares grid fit
`t_i = t0 + i * T` + 0.5x/1x/2x kick-on-beat disambiguation). Runs offline in < 0.5s.

Outputs:
  - `<out-dir>/beat_grid.json` (BPM, T, t0, residual_ms, kick/snare/hihat beat tables)
  - `<out-dir>/beatsGrid.ts` (ready-to-import Remotion TypeScript helper with `beatF(n)`)
"""
from __future__ import annotations

import argparse
import json
import shutil
import subprocess
import sys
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


def decode_mono_f32(bgm_path: Path, sr: int = 22050, max_sec: float = 150.0) -> np.ndarray:
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        raise RuntimeError("ffmpeg not found in PATH")
    cmd = [
        ffmpeg,
        "-v",
        "error",
        "-i",
        str(bgm_path),
        "-t",
        str(max_sec),
        "-ac",
        "1",
        "-ar",
        str(sr),
        "-f",
        "f32le",
        "-",
    ]
    proc = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    if proc.returncode != 0 or not proc.stdout:
        err = proc.stderr.decode("utf-8", errors="replace").strip()
        raise RuntimeError(f"ffmpeg decode failed: {err}")
    return np.frombuffer(proc.stdout, dtype=np.float32).copy()


def stft_band_flux(y: np.ndarray, sr: int, n_fft: int = 1024, hop: int = 256) -> tuple[np.ndarray, dict[str, np.ndarray]]:
    """Compute positive log-magnitude spectral flux in full, kick, snare, and hihat bands."""
    if len(y) < n_fft * 2:
        raise ValueError("BGM audio too short for beat analysis")
    win = np.hanning(n_fft).astype(np.float32)
    n_frames = 1 + (len(y) - n_fft) // hop
    strides = (y.strides[0] * hop, y.strides[0])
    frames = np.lib.stride_tricks.as_strided(y, shape=(n_frames, n_fft), strides=strides)
    spec = np.abs(np.fft.rfft(frames * win, axis=1))
    log_spec = np.log1p(10.0 * spec)
    diff = np.maximum(0.0, np.diff(log_spec, axis=0, prepend=log_spec[:1]))
    freqs = np.fft.rfftfreq(n_fft, d=1.0 / sr)

    def band(lo: float, hi: float) -> np.ndarray:
        mask = (freqs >= lo) & (freqs <= hi)
        if not np.any(mask):
            return np.zeros(n_frames, dtype=np.float32)
        env = diff[:, mask].mean(axis=1)
        p99 = float(np.percentile(env, 99)) or 1.0
        return (env / p99).astype(np.float32)

    times = (np.arange(n_frames) * hop) / float(sr)
    kick = band(40, 160)
    snare = 0.5 * band(160, 500) + 0.5 * band(1000, 3200)
    hihat = band(6000, min(10800, sr * 0.49))
    full = 0.55 * kick + 0.30 * snare + 0.15 * hihat
    return times, {"full": full, "kick": kick, "snare": snare, "hihat": hihat}


def dp_beat_track(onset: np.ndarray, hop_sec: float) -> tuple[float, np.ndarray]:
    """Ellis (2007) dynamic programming beat tracker + least-squares grid fit."""
    # 1. Estimate base tempo period in hops via onset autocorrelation over 85..175 BPM
    o = onset - np.mean(onset)
    o = np.maximum(0.0, o)
    ac = np.correlate(o, o, mode="full")[len(o) - 1 :]
    min_lag = max(4, int(round((60.0 / 175.0) / hop_sec)))
    max_lag = min(len(ac) - 1, int(round((60.0 / 82.0) / hop_sec)))
    window_ac = ac[min_lag : max_lag + 1].copy()
    # Slight perceptual prior around 120 BPM
    lags = np.arange(min_lag, max_lag + 1)
    prior = np.exp(-0.5 * ((np.log2((60.0 / (lags * hop_sec)) / 122.0)) / 0.45) ** 2)
    best_lag = int(lags[int(np.argmax(window_ac * prior))])

    # 2. Ellis DP forward pass
    n = len(onset)
    backlink = np.full(n, -1, dtype=np.int32)
    cumscore = onset.astype(np.float64).copy()
    tightness = 260.0
    lo_p = max(2, int(round(best_lag * 0.55)))
    hi_p = int(round(best_lag * 1.75))
    search_lags = np.arange(lo_p, hi_p + 1)
    penalties = -tightness * (np.log(search_lags / float(best_lag))) ** 2

    for i in range(lo_p, n):
        valid = search_lags[search_lags <= i]
        pens = penalties[: len(valid)]
        candidates = cumscore[i - valid] + pens
        best_idx = int(np.argmax(candidates))
        cumscore[i] = onset[i] + candidates[best_idx]
        backlink[i] = i - int(valid[best_idx])

    # Backtrack from strongest tail peak
    tail_start = max(0, n - best_lag * 3)
    cur = tail_start + int(np.argmax(cumscore[tail_start:]))
    beats_idx: list[int] = []
    while cur >= 0:
        beats_idx.append(cur)
        cur = int(backlink[cur])
    beats_idx.reverse()
    beat_times = np.array(beats_idx, dtype=np.float64) * hop_sec
    return best_lag * hop_sec, beat_times


def fit_grid_and_disambiguate(
    beat_times: np.ndarray,
    times: np.ndarray,
    kick_env: np.ndarray,
) -> tuple[float, float, float]:
    """Least-squares fit `t_i = t0 + i * T` and resolve 0.5x/1x/2x tempo ambiguity via kick ratio."""
    idx = np.arange(len(beat_times), dtype=np.float64)
    A = np.vstack([idx, np.ones_like(idx)]).T
    (T_base, t0_base), *_ = np.linalg.lstsq(A, beat_times, rcond=None)
    residual_ms = float(np.percentile(np.abs(beat_times - (t0_base + idx * T_base)) * 1000.0, 95))

    def sample_env(t_arr: np.ndarray) -> np.ndarray:
        # Max kick energy within +-35ms window around each candidate time
        vals = []
        for t in t_arr:
            mask = (times >= t - 0.035) & (times <= t + 0.035)
            vals.append(float(kick_env[mask].max()) if np.any(mask) else 0.0)
        return np.array(vals, dtype=np.float64)

    best_T = float(T_base)
    best_score = -1e9
    dur = float(times[-1])
    for mult in (1.0, 0.5, 2.0):
        T_cand = float(T_base) * mult
        bpm_cand = 60.0 / T_cand
        if not (72.0 <= bpm_cand <= 178.0):
            continue
        t0_cand = float(t0_base % T_cand)
        n_beats = int((dur - t0_cand) / T_cand)
        if n_beats < 8:
            continue
        grid = t0_cand + np.arange(n_beats) * T_cand
        half_grid = grid[:-1] + 0.5 * T_cand
        on_beat = float(np.mean(sample_env(grid)))
        off_beat = float(np.mean(sample_env(half_grid)))
        # Prefer grids where kicks concentrate on integer beats rather than half-beats, in 95..150 BPM sweet spot
        tempo_bonus = 0.05 if 92.0 <= bpm_cand <= 148.0 else 0.0
        score = (on_beat - 0.55 * off_beat) + tempo_bonus
        if score > best_score:
            best_score = score
            best_T = T_cand

    t0_final = float(t0_base % best_T)
    return best_T, t0_final, residual_ms


def build_ts_module(bgm_name: str, bpm: float, t0: float, T: float, kicks: list[int], snares: list[int]) -> str:
    return (
        f"// Auto-generated by scripts/analyze_bgm_beats.py (music-beat-sync least-squares grid)\n"
        f"export const BGM_FILE = {json.dumps(bgm_name)};\n"
        f"export const BPM = {bpm:.3f};\n"
        f"export const T0_SEC = {t0:.4f};\n"
        f"export const BEAT_SEC = {T:.5f};\n\n"
        f"/** Exact floating-point time (seconds) of beat `n` (0-indexed). */\n"
        f"export const beatSec = (n: number): number => T0_SEC + n * BEAT_SEC;\n\n"
        f"/** Convert beat `n` to Remotion frame at the final boundary (error <= 0.5f). */\n"
        f"export const beatF = (n: number, fps = 30): number => Math.round(beatSec(n) * fps);\n\n"
        f"export const STRONG_KICK_BEATS: readonly number[] = {json.dumps(kicks)};\n"
        f"export const STRONG_SNARE_BEATS: readonly number[] = {json.dumps(snares)};\n"
    )


def main() -> int:
    configure_stdio()
    parser = argparse.ArgumentParser(description="Analyze BGM beat grid & drum transients for Shotcraft 1B videos.")
    parser.add_argument("--bgm", type=Path, default=None, help="Explicit path to BGM audio file")
    parser.add_argument(
        "--preset",
        choices=list(PRESET_MAP.keys()),
        default="tech-house",
        help="Built-in video-shotcraft BGM preset (default: tech-house)",
    )
    parser.add_argument("--fps", type=int, default=30, help="Target video FPS (default: 30)")
    parser.add_argument("--max-sec", type=float, default=120.0, help="Max seconds of BGM to analyze")
    parser.add_argument("--out-dir", type=Path, required=True, help="Output directory for beat_grid.json & beatsGrid.ts")
    args = parser.parse_args()

    bgm_path = args.bgm
    if bgm_path is None:
        bgm_dir = find_shotcraft_bgm_dir()
        if not bgm_dir:
            print("[BEATS] ERROR: video-shotcraft BGM directory not found and --bgm not given", file=sys.stderr)
            return 1
        bgm_path = bgm_dir / PRESET_MAP[args.preset]

    if not bgm_path.is_file():
        print(f"[BEATS] ERROR: BGM file not found: {bgm_path}", file=sys.stderr)
        return 1

    try:
        sr = 22050
        hop = 256
        y = decode_mono_f32(bgm_path, sr=sr, max_sec=args.max_sec)
        dur = round(len(y) / float(sr), 3)
        times, envs = stft_band_flux(y, sr=sr, n_fft=1024, hop=hop)
        _, raw_beats = dp_beat_track(envs["full"], hop / float(sr))
        T, t0, residual_ms = fit_grid_and_disambiguate(raw_beats, times, envs["kick"])
        bpm = 60.0 / T

        n_total = int((dur - t0) / T)
        beats_table: list[dict] = []
        for n in range(n_total):
            bt = t0 + n * T
            mask = (times >= bt - 0.04) & (times <= bt + 0.04)
            k_val = float(envs["kick"][mask].max()) if np.any(mask) else 0.0
            s_val = float(envs["snare"][mask].max()) if np.any(mask) else 0.0
            h_val = float(envs["hihat"][mask].mean()) if np.any(mask) else 0.0
            beats_table.append(
                {
                    "beat": n,
                    "sec": round(bt, 4),
                    "frame": int(round(bt * args.fps)),
                    "kick": round(k_val, 3),
                    "snare": round(s_val, 3),
                    "hihat": round(h_val, 3),
                }
            )

        kick_thr = float(np.percentile([b["kick"] for b in beats_table], 70)) if beats_table else 0.5
        snare_thr = float(np.percentile([b["snare"] for b in beats_table], 75)) if beats_table else 0.5
        strong_kicks = [b["beat"] for b in beats_table if b["kick"] >= kick_thr]
        strong_snares = [b["beat"] for b in beats_table if b["snare"] >= snare_thr]

        args.out_dir.mkdir(parents=True, exist_ok=True)
        grid_json = args.out_dir / "beat_grid.json"
        grid_ts = args.out_dir / "beatsGrid.ts"

        payload = {
            "bgm_path": str(bgm_path.resolve()),
            "bgm_file": bgm_path.name,
            "duration_sec": dur,
            "fps": args.fps,
            "bpm": round(bpm, 3),
            "period_sec": round(T, 5),
            "t0_sec": round(t0, 4),
            "residual_p95_ms": round(residual_ms, 1),
            "total_beats": len(beats_table),
            "strong_kick_beats": strong_kicks[:80],
            "strong_snare_beats": strong_snares[:80],
            "beats": beats_table,
        }
        grid_json.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
        grid_ts.write_text(
            build_ts_module(bgm_path.name, bpm, t0, T, strong_kicks[:80], strong_snares[:80]),
            encoding="utf-8",
        )
        print(
            f"[BEATS] OK bgm={bgm_path.name} BPM={bpm:.2f} t0={t0:.4f}s T={T:.4f}s "
            f"residual_p95={residual_ms:.1f}ms beats={len(beats_table)} -> {grid_json.resolve()}"
        )
        return 0
    except Exception as exc:
        print(f"[BEATS] ERROR: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
