#!/usr/bin/env python3
"""Scaffold `video-shotcraft` cinematic engine & real demo TSX components into a Remotion project (v3).

Installs into `<remotion-dir>/src/shotcraft/`:
  - `PageCam.tsx` (enhanced with optional `pageW = 1920` and `bg = '#0b0d14'`, 100% compatible
    with both 1920-wide v3 slices and 1280-wide legacy screenshots, preserving CSS `zoom` sharp
    3D perspective rasterization and `dof` focal blur)
  - `Polish.tsx` (`EASE`, `ramp`, `mix`, `velocity`, `SpeedBlur`, `softShadow`, `surface`, `Grain`, `Vignette`, `Backdrop`)
  - `Look.tsx` (`LOOKS`, `TYPE`, `type`, `Stage`, `GridFloor`, `Dust`, `Sheen`, `TextReveal`, `stagger`, `springAt`, `glow`)
  - `DigitRoll.tsx`, `ClipCard.tsx`, plus `_fixtures` (`Brand.tsx`, `Fixtures.tsx`, `Motion.tsx`, `PageCam2D.tsx`)
  - `index.ts` barrel export

Optional `--copy-demos <demoRelPath1,demoRelPath2,...>`:
  Copies real `video-shotcraft/demos/<path>.tsx` files into `<remotion-dir>/src/demos/` and
  automatically rewrites their `../_fixtures/...` imports to `../shotcraft/...` so they compile out-of-the-box!

Also writes a GPU-accelerated `<remotion-dir>/remotion.config.ts` (`jpeg` 92 + `angle` + `crf 18` + `concurrency 4`)
unless `--no-config` is passed.
"""
from __future__ import annotations

import argparse
import re
import shutil
import sys
from pathlib import Path

ENHANCED_PAGECAM_TSX = """// Enhanced from video-shotcraft/assets/lib/PageCam.tsx (adds optional pageW & bg while keeping 1:1 math)
import React from 'react';
import { AbsoluteFill, Img, interpolate, staticFile, useCurrentFrame, Easing } from 'remotion';

export type CamKey = {
  frame: number;
  cx: number;
  cy: number;
  zoom: number;
  rotX?: number;
  rotY?: number;
  rotZ?: number;
  persp?: number;
};

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

export const PageCam: React.FC<{
  src: string;
  pageH: number;
  pageW?: number; // CSS width of captured page (default 1920 for v3 slices; pass 1280 for legacy captures)
  bg?: string;
  keys: CamKey[];
  children?: React.ReactNode;
  blur?: number;
  saturate?: number;
  ease?: (t: number) => number;
  dof?: { focusY: number; strength: number };
  frame?: number;
}> = ({
  src,
  pageH,
  pageW = 1920,
  bg = '#0b0d14',
  keys,
  children,
  blur = 0,
  saturate = 1,
  ease = Easing.bezier(0.33, 0, 0.15, 1),
  dof,
  frame: frameProp,
}) => {
  const ownFrame = useCurrentFrame();
  const frame = frameProp ?? ownFrame;
  let a = keys[0], b = keys[keys.length - 1];
  for (let i = 0; i < keys.length - 1; i++) {
    if (frame >= keys[i].frame && frame <= keys[i + 1].frame) { a = keys[i]; b = keys[i + 1]; break; }
  }
  const t = a.frame === b.frame ? 1 : interpolate(frame, [a.frame, b.frame], [0, 1], {
    extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: ease,
  });
  const cx = lerp(a.cx, b.cx, t);
  const cy = lerp(a.cy, b.cy, t);
  const zoom = lerp(a.zoom, b.zoom, t);

  const filters: string[] = [];
  if (blur > 0) filters.push(`blur(${blur}px)`);
  if (saturate !== 1) filters.push(`saturate(${saturate})`);

  const has3D = keys.some((k) => k.rotX !== undefined || k.rotY !== undefined || k.rotZ !== undefined || k.persp !== undefined);

  if (!has3D) {
    return (
      <AbsoluteFill style={{ overflow: 'hidden', backgroundColor: bg }}>
        <div
          style={{
            position: 'absolute', width: pageW, height: pageH,
            transform: `translate(${960 - cx * zoom}px, ${540 - cy * zoom}px) scale(${zoom})`,
            transformOrigin: '0 0',
            filter: filters.length ? filters.join(' ') : undefined,
          }}
        >
          <Img src={staticFile(src)} style={{ position: 'absolute', width: pageW, height: pageH }} />
          {children}
        </div>
      </AbsoluteFill>
    );
  }

  const rotX = lerp(a.rotX ?? 0, b.rotX ?? 0, t);
  const rotY = lerp(a.rotY ?? 0, b.rotY ?? 0, t);
  const rotZ = lerp(a.rotZ ?? 0, b.rotZ ?? 0, t);
  const persp = lerp(a.persp ?? 1400, b.persp ?? 1400, t);

  return (
    <AbsoluteFill style={{ overflow: 'hidden', backgroundColor: bg }}>
      <div
        style={{
          position: 'absolute', inset: 0,
          perspective: `${persp * zoom}px`,
          perspectiveOrigin: '960px 540px',
        }}
      >
        <div
          style={{
            position: 'absolute', width: pageW, height: pageH,
            zoom,
            transform: `translate(${960 / zoom - cx}px, ${540 / zoom - cy}px) rotateY(${rotY}deg) rotateX(${rotX}deg) rotateZ(${rotZ}deg)`,
            transformOrigin: `${cx}px ${cy}px`,
            transformStyle: 'preserve-3d',
            filter: filters.length ? filters.join(' ') : undefined,
          }}
        >
          <Img src={staticFile(src)} style={{ position: 'absolute', width: pageW, height: pageH }} />
          {children}
        </div>
      </div>

      {dof ? (
        <div
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            top: 0,
            height: Math.max(0, dof.focusY),
            backdropFilter: `blur(${dof.strength}px)`,
            WebkitBackdropFilter: `blur(${dof.strength}px)`,
            maskImage: 'linear-gradient(to bottom, rgba(0,0,0,1) 0%, rgba(0,0,0,1) 45%, rgba(0,0,0,0) 100%)',
            WebkitMaskImage: 'linear-gradient(to bottom, rgba(0,0,0,1) 0%, rgba(0,0,0,1) 45%, rgba(0,0,0,0) 100%)',
            pointerEvents: 'none',
          }}
        />
      ) : null}
    </AbsoluteFill>
  );
};
"""

BARREL_INDEX_TS = """export { PageCam, type CamKey } from './PageCam';
export {
  bezier,
  EASE,
  ramp,
  mix,
  velocity,
  FONT as SHOTCRAFT_FONT,
  tracking,
  softShadow,
  hairline,
  innerHighlight,
  surface,
  Grain,
  Vignette,
  SpeedBlur,
  Backdrop as ShotcraftBackdrop,
} from './Polish';
export {
  LOOKS,
  type Look,
  type LookName,
  rgbOf,
  alpha,
  TYPE,
  SERIF,
  type as typeStyle,
  stagger,
  springAt,
  glow,
  glowFilter,
  Stage,
  GridFloor,
  Dust,
  Sheen,
  TextReveal,
} from './Look';
export { DigitRoll } from './DigitRoll';
export { ClipCard } from './ClipCard';
"""

GPU_REMOTION_CONFIG_TS = """import { Config } from '@remotion/cli/config';

Config.setVideoImageFormat('jpeg');
Config.setJpegQuality(92);
if (!process.env.SFX_SOLO) {
  Config.setCrf(18);
}
Config.setOverwriteOutput(true);
Config.setChromiumOpenGlRenderer('angle');
Config.setConcurrency(Math.max(1, Number(process.env.REMOTION_CONCURRENCY || 4)));
"""


def configure_stdio() -> None:
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            try:
                stream.reconfigure(encoding="utf-8", errors="replace")
            except Exception:
                pass


def find_shotcraft_root() -> Path | None:
    home = Path.home()
    for base in (
        home / ".gemini" / "config" / "skills" / "video-shotcraft",
        home / ".skills-manager" / "skills" / "video-shotcraft",
    ):
        if (base / "SKILL.md").is_file():
            return base
    return None


def rewrite_demo_imports(code: str) -> str:
    """Rewrite relative imports pointing to `_fixtures/<Mod>` or `assets/lib/<Mod>` to `../shotcraft/<Mod>`."""
    code = re.sub(
        r"from\s+['\"](?:\.\./)+_fixtures/([A-Za-z0-9_-]+)['\"]",
        r"from '../shotcraft/\1'",
        code,
    )
    code = re.sub(
        r"from\s+['\"](?:\.\./)+assets/lib/([A-Za-z0-9_-]+)['\"]",
        r"from '../shotcraft/\1'",
        code,
    )
    return code


def main() -> int:
    configure_stdio()
    parser = argparse.ArgumentParser(description="Inject video-shotcraft cinematic kit & demos into a Remotion project.")
    parser.add_argument("--remotion-dir", type=Path, required=True, help="Path to Remotion root (containing src/)")
    parser.add_argument(
        "--copy-demos",
        default="",
        help="Comma-separated paths under video-shotcraft/demos/, e.g. camera/terminal-3d/Terminal3D.tsx",
    )
    parser.add_argument("--no-config", action="store_true", help="Do not write/overwrite remotion.config.ts")
    args = parser.parse_args()

    sc_root = find_shotcraft_root()
    if not sc_root:
        print("[SCAFFOLD] ERROR: video-shotcraft skill root not found on this machine", file=sys.stderr)
        return 1

    kit_dir = args.remotion_dir / "src" / "shotcraft"
    kit_dir.mkdir(parents=True, exist_ok=True)

    # 1. Write enhanced PageCam + copy core fixtures/libs
    (kit_dir / "PageCam.tsx").write_text(ENHANCED_PAGECAM_TSX, encoding="utf-8")
    copies = [
        (sc_root / "demos" / "_fixtures" / "Polish.tsx", kit_dir / "Polish.tsx"),
        (sc_root / "demos" / "_fixtures" / "Look.tsx", kit_dir / "Look.tsx"),
        (sc_root / "demos" / "_fixtures" / "Brand.tsx", kit_dir / "Brand.tsx"),
        (sc_root / "demos" / "_fixtures" / "Fixtures.tsx", kit_dir / "Fixtures.tsx"),
        (sc_root / "demos" / "_fixtures" / "Motion.tsx", kit_dir / "Motion.tsx"),
        (sc_root / "demos" / "_fixtures" / "PageCam2D.tsx", kit_dir / "PageCam2D.tsx"),
        (sc_root / "assets" / "lib" / "DigitRoll.tsx", kit_dir / "DigitRoll.tsx"),
        (sc_root / "assets" / "lib" / "ClipCard.tsx", kit_dir / "ClipCard.tsx"),
    ]
    copied_kit = ["PageCam.tsx"]
    for src, dst in copies:
        if src.is_file():
            shutil.copy2(src, dst)
            copied_kit.append(dst.name)

    (kit_dir / "index.ts").write_text(BARREL_INDEX_TS, encoding="utf-8")

    # 2. Copy requested demo TSX files into src/demos/ with rewritten fixture imports
    copied_demos: list[str] = []
    if args.copy_demos.strip():
        demos_dst = args.remotion_dir / "src" / "demos"
        demos_dst.mkdir(parents=True, exist_ok=True)
        for rel in [x.strip().replace("\\", "/") for x in args.copy_demos.split(",") if x.strip()]:
            src_demo = sc_root / "demos" / rel
            if not src_demo.is_file():
                print(f"[SCAFFOLD] ERROR: Demo file not found in video-shotcraft/demos/: {rel}", file=sys.stderr)
                return 1
            dst_demo = demos_dst / src_demo.name
            patched = rewrite_demo_imports(src_demo.read_text(encoding="utf-8"))
            dst_demo.write_text(patched, encoding="utf-8")
            copied_demos.append(dst_demo.name)

    # 3. Ensure GPU-accelerated remotion.config.ts
    cfg_path = args.remotion_dir / "remotion.config.ts"
    if not args.no_config and not cfg_path.is_file():
        cfg_path.write_text(GPU_REMOTION_CONFIG_TS, encoding="utf-8")

    print(
        f"[SCAFFOLD] OK kit={len(copied_kit)} files -> {kit_dir.resolve()}"
        + (f" · demos={copied_demos}" if copied_demos else "")
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
