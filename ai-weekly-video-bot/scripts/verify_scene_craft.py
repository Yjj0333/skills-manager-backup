#!/usr/bin/env python3
"""Pre-render cinematic craft & performance gate for ai-weekly-video-bot (v3).

Checks:
  1. GPU Texture Limit (`<= 4096px`): scans all PNG/JPEG/WEBP images under `<remotion-dir>/public/`
     in pure Python stdlib. Any texture > 4096px wide or tall -> FAIL (`OVERSIZED_TEXTURE`).
  2. Real Component Usage Gate: scans `<remotion-dir>/src/scenes/*.tsx` (or shot files).
     Every scene must genuinely import AND render at least one Shotcraft cinematic component
     (`PageCam`, `Stage`, `SpeedBlur`, `TextReveal`, `DigitRoll`, `ClipCard`, `Sheen`, `GridFloor`,
     `PageCam2D`, `DesignStage`) OR a real copied `cards/*` / `demos/*` component.
     Hand-written bare `<div>` scenes with zero real components -> FAIL (`BARE_DIV_SCENE`).
  3. Shotcraft Engine Presence: ensures the project as a whole actually integrates Shotcraft
     camera/polish/look/demo primitives (unless `--allow-legacy-cards-only` is explicitly passed).
  4. Mode-specific checks: in `--mode github`, verifies `src/workbench.ts` exists for `5198` workbench.
"""
from __future__ import annotations

import argparse
import re
import struct
import sys
from pathlib import Path

SHOTCRAFT_IDENTIFIERS = {
    "PageCam",
    "PageCam2D",
    "Stage",
    "SpeedBlur",
    "TextReveal",
    "DigitRoll",
    "ClipCard",
    "Sheen",
    "GridFloor",
    "DesignStage",
    "ShotcraftBackdrop",
}


def configure_stdio() -> None:
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            try:
                stream.reconfigure(encoding="utf-8", errors="replace")
            except Exception:
                pass


def read_image_dimensions(path: Path) -> tuple[int, int] | None:
    """Read (width, height) of PNG, JPEG, or WEBP without external libraries."""
    try:
        with path.open("rb") as fh:
            head = fh.read(64)
            if len(head) < 24:
                return None
            # PNG
            if head[:8] == b"\x89PNG\r\n\x1a\n":
                w, h = struct.unpack(">II", head[16:24])
                return int(w), int(h)
            # WEBP
            if head[:4] == b"RIFF" and head[8:12] == b"WEBP":
                chunk = head[12:16]
                if chunk == b"VP8 " and len(head) >= 30:
                    w, h = struct.unpack("<HH", head[26:30])
                    return w & 0x3FFF, h & 0x3FFF
                if chunk == b"VP8L" and len(head) >= 25:
                    b0, b1, b2, b3 = head[21:25]
                    w = 1 + (((b1 & 0x3F) << 8) | b0)
                    h = 1 + (((b3 & 0x0F) << 10) | (b2 << 2) | ((b1 & 0xC0) >> 6))
                    return w, h
                if chunk == b"VP8X" and len(head) >= 30:
                    w = 1 + int.from_bytes(head[24:27], "little")
                    h = 1 + int.from_bytes(head[27:30], "little")
                    return w, h
            # JPEG
            if head[:2] == b"\xff\xd8":
                fh.seek(2)
                while True:
                    marker = fh.read(2)
                    if len(marker) < 2 or marker[0] != 0xFF:
                        break
                    while marker[1] == 0xFF:
                        b = fh.read(1)
                        if not b:
                            return None
                        marker = bytes([0xFF, b[0]])
                    mtype = marker[1]
                    if mtype in (0xD8, 0xD9):
                        continue
                    seg_len_bytes = fh.read(2)
                    if len(seg_len_bytes) < 2:
                        break
                    seg_len = struct.unpack(">H", seg_len_bytes)[0]
                    if mtype in (0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF):
                        sof = fh.read(5)
                        if len(sof) == 5:
                            _, h, w = struct.unpack(">BHH", sof)
                            return int(w), int(h)
                        break
                    fh.seek(seg_len - 2, 1)
    except OSError:
        return None
    return None


def strip_comments(code: str) -> str:
    code = re.sub(r"/\*.*?\*/", "", code, flags=re.S)
    code = re.sub(r"//[^\n]*", "", code)
    return code


def analyze_scene_file(path: Path) -> dict[str, list[str]]:
    code = strip_comments(path.read_text(encoding="utf-8", errors="replace"))
    import_re = re.compile(r"import\s+(?!type\b)([^;'\"]+?)\s+from\s+['\"]([^'\"]+)['\"]")

    shotcraft_used: list[str] = []
    cards_used: list[str] = []
    demos_used: list[str] = []

    body = import_re.sub("", code)
    for m in import_re.finditer(code):
        clause, mod = m.group(1), m.group(2)
        cleaned = re.sub(r"\btype\s+\w+(?:\s+as\s+\w+)?", "", clause)
        cleaned = re.sub(r"\w+\s+as\s+(\w+)", r"\1", cleaned)
        idents = [i for i in re.findall(r"[A-Za-z_$][\w$]*", cleaned) if i not in ("as", "type")]
        active = [i for i in idents if re.search(rf"<\s*{re.escape(i)}\b|\b{re.escape(i)}\s*\(", body)]
        if not active:
            continue
        if "shotcraft" in mod or "_fixtures" in mod or "assets/lib" in mod:
            shotcraft_used.extend(active)
        elif "/cards/" in mod or mod.startswith("./cards/"):
            cards_used.extend(active)
        elif "/demos/" in mod or mod.startswith("./demos/"):
            demos_used.extend(active)
        else:
            for ident in active:
                if ident in SHOTCRAFT_IDENTIFIERS:
                    shotcraft_used.append(ident)

    return {
        "shotcraft": sorted(set(shotcraft_used)),
        "cards": sorted(set(cards_used)),
        "demos": sorted(set(demos_used)),
    }


def main() -> int:
    configure_stdio()
    parser = argparse.ArgumentParser(description="Verify <=4096px textures and real Shotcraft/Card usage across scenes.")
    parser.add_argument("--remotion-dir", type=Path, required=True, help="Path to Remotion directory (containing src/ & public/)")
    parser.add_argument("--mode", choices=["weekly", "github"], default="weekly")
    parser.add_argument("--max-texture-px", type=int, default=4096)
    parser.add_argument("--allow-no-workbench", action="store_true", help="Do not fail if src/workbench.ts is not written yet")
    args = parser.parse_args()

    rem_dir = args.remotion_dir
    pub_dir = rem_dir / "public"
    src_dir = rem_dir / "src"

    fails: list[str] = []
    warns: list[str] = []

    # 1. Texture <= 4096px scan
    img_count = 0
    if pub_dir.is_dir():
        for p in sorted(pub_dir.rglob("*")):
            if not p.is_file() or p.suffix.lower() not in (".png", ".jpg", ".jpeg", ".webp"):
                continue
            dims = read_image_dimensions(p)
            if not dims:
                continue
            img_count += 1
            w, h = dims
            rel = p.relative_to(pub_dir)
            if w > args.max_texture_px or h > args.max_texture_px:
                fails.append(
                    f"OVERSIZED_TEXTURE: public/{rel} is {w}x{h}px (> {args.max_texture_px}px GPU texture limit; slice via capture_webpage.py)"
                )

    # 2. Scene real component audit
    scenes_dir = src_dir / "scenes"
    scene_files = sorted(p for p in scenes_dir.glob("*.tsx") if p.name != "index.ts") if scenes_dir.is_dir() else []
    if not scene_files and src_dir.is_dir():
        scene_files = sorted(
            p
            for p in src_dir.glob("*.tsx")
            if p.stem not in ("Root", "Main", "Subtitles", "Environment", "workbench", "camera", "backdrop", "life", "schematic", "transitions", "ui")
        )

    if not scene_files:
        fails.append(f"NO_SCENES_FOUND: Could not find scene TSX files under {src_dir}")

    total_shotcraft_scenes = 0
    for sf in scene_files:
        usage = analyze_scene_file(sf)
        has_any = bool(usage["shotcraft"] or usage["cards"] or usage["demos"])
        if usage["shotcraft"] or usage["demos"]:
            total_shotcraft_scenes += 1
        if not has_any:
            fails.append(
                f"BARE_DIV_SCENE: {sf.name} imports/renders ZERO Shotcraft primitives, demos, or template cards (hand-rolled PPT div)"
            )
        else:
            tags = usage["shotcraft"] + [f"demo:{d}" for d in usage["demos"]] + [f"card:{c}" for c in usage["cards"]]
            print(f"[CRAFT] OK   {sf.name}: {', '.join(tags)}")

    if scene_files and total_shotcraft_scenes == 0:
        fails.append(
            "NO_SHOTCRAFT_ENGINE: Zero scenes use video-shotcraft primitives (PageCam / Stage / SpeedBlur / TextReveal / DigitRoll / demos/*)"
        )

    # 3. Mode-specific check
    if args.mode == "github" and not args.allow_no_workbench:
        if not (src_dir / "workbench.ts").is_file() and not (src_dir / "workbench.tsx").is_file():
            fails.append("MISSING_WORKBENCH_MANIFEST: --mode github requires src/workbench.ts for video-shotcraft 5198 workbench")

    # 4. GPU config check
    cfg_file = rem_dir / "remotion.config.ts"
    if cfg_file.is_file():
        cfg_txt = cfg_file.read_text(encoding="utf-8", errors="replace")
        if "angle" not in cfg_txt:
            warns.append("remotion.config.ts does not enable `angle` OpenGL renderer (RTX GPU idle)")
    else:
        warns.append("remotion.config.ts missing (run scaffold_shotcraft_kit.py)")

    print(f"\n=== verify_scene_craft summary (images={img_count}, scenes={len(scene_files)}, shotcraft_scenes={total_shotcraft_scenes}) ===")
    for w in warns:
        print(f"  WARN: {w}")
    for f in fails:
        print(f"  FAIL: {f}")
    print(f"Status: {'FAIL' if fails else 'PASS'} ({len(fails)} fail, {len(warns)} warn)")
    return 1 if fails else 0


if __name__ == "__main__":
    raise SystemExit(main())
