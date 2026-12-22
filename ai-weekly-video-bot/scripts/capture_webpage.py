#!/usr/bin/env python3
"""Playwright 2x webpage slicer (<=4096px GPU texture safe) + DOM cutout & target measurer (v3).

Key v3 upgrades for video-shotcraft PageCam & Remotion GPU rendering:
  1. Native 1920x1080 @ 2x DPR default (3840px wide <= 4096px), eliminating the 1.5x
     horizontal stretch when feeding captures into video-shotcraft's 1920-wide PageCam.tsx.
  2. Strict <= 4096px texture height safety: automatically slices tall pages into
     `3840 x <=3840 px` anchor-aligned PNG slices (`slices/*.png` + `slices.json`),
     and keeps `page.png` itself capped to the top Hero slice (<= 3840px tall) so NO
     oversized texture ever enters `remotion/public/`.
  3. Element-level DOM cutouts (`cutouts/*.png`): automatically extracts crisp 2x PNG
     cards of top landmarks (`h1`, GitHub repo header/stars, install `pre`, benchmark `table`,
     architecture diagram) for 3D Z-lift pop-out effects over tilted PageCam planes.
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import re
import sys
from pathlib import Path


def configure_stdio() -> None:
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            try:
                stream.reconfigure(encoding="utf-8", errors="replace")
            except Exception:
                pass


def slugify_tag(text: str, fallback: str) -> str:
    clean = re.sub(r"[^a-zA-Z0-9]+", "_", text.lower()).strip("_")
    return (clean[:24] or fallback).strip("_")


def compute_slice_windows(page_h: int, max_css_h: int, targets: list[dict]) -> list[tuple[str, int, int]]:
    """Build (slice_id, y_start_css, height_css) windows, each strictly <= max_css_h."""
    if page_h <= max_css_h:
        return [("slice_0_full", 0, max(1, page_h))]

    windows: list[tuple[str, int, int]] = [("slice_0_hero", 0, max_css_h)]
    covered_ranges: list[tuple[int, int]] = [(0, max_css_h)]

    valid_targets = [
        t for t in targets if not t.get("missing") and isinstance(t.get("y"), (int, float))
    ]
    for idx, t in enumerate(valid_targets, start=1):
        ty = int(t["y"])
        th = int(t.get("h", 120))
        t_mid = ty + th // 2
        # Check if already comfortably inside an existing slice (with 140px margin)
        already = any((lo + 100) <= ty and (ty + min(th, max_css_h - 240)) <= (hi - 100) for lo, hi in covered_ranges)
        if already:
            continue
        start_y = max(0, min(page_h - max_css_h, t_mid - max_css_h // 2))
        css_h = min(max_css_h, page_h - start_y)
        if css_h < 200:
            continue
        tag = slugify_tag(str(t.get("sel", "focus")), f"focus_{idx}")
        slice_id = f"slice_{len(windows)}_{tag}"
        windows.append((slice_id, start_y, css_h))
        covered_ranges.append((start_y, start_y + css_h))
        if len(windows) >= 6:
            break

    return windows


def main() -> int:
    configure_stdio()
    parser = argparse.ArgumentParser(
        description="Capture <=4096px 2x webpage slices + DOM cutouts + targets.json for PageCam."
    )
    parser.add_argument("--url", required=True, help="Target webpage URL")
    parser.add_argument("--out", type=Path, required=True, help="Output directory")
    parser.add_argument(
        "--selectors",
        default="",
        help="Comma-separated CSS selectors to measure (auto-discovers key landmarks if omitted)",
    )
    parser.add_argument("--viewport-width", type=int, default=1920, help="CSS viewport width (default: 1920 for PageCam)")
    parser.add_argument("--viewport-height", type=int, default=1080, help="CSS viewport height (default: 1080)")
    parser.add_argument("--dpr", type=int, default=2, help="Device scale factor (default: 2 -> 3840px wide)")
    parser.add_argument(
        "--max-texture-px",
        type=int,
        default=3840,
        help="Hard physical pixel cap on every PNG width & height (default: 3840 <= 4096)",
    )
    parser.add_argument("--max-cutouts", type=int, default=5, help="Max DOM element cutout PNGs (0 to disable)")
    parser.add_argument("--no-crop-targets", action="store_true", help="Disable DOM element cutout generation")
    parser.add_argument("--max-scroll", type=int, default=14000, help="Max vertical scroll px during lazy-load sweep")
    parser.add_argument("--timeout-ms", type=int, default=45000)
    parser.add_argument("--proxy", default="", help="Optional proxy URL, e.g. http://127.0.0.1:7890")
    args = parser.parse_args()

    if args.viewport_width * args.dpr > 4096:
        parser.error(f"viewport_width * dpr = {args.viewport_width * args.dpr} exceeds 4096px GPU texture limit")
    if args.max_texture_px > 4096 or args.max_texture_px < 800:
        parser.error("--max-texture-px must be between 800 and 4096")

    try:
        from playwright.sync_api import sync_playwright
    except ImportError:
        print(
            "[CAPTURE] ERROR: playwright is not installed. Run: pip install playwright && python -m playwright install chromium",
            file=sys.stderr,
        )
        return 1

    selectors = [s.strip() for s in args.selectors.split(",") if s.strip()]
    args.out.mkdir(parents=True, exist_ok=True)
    slices_dir = args.out / "slices"
    cutouts_dir = args.out / "cutouts"
    slices_dir.mkdir(parents=True, exist_ok=True)
    png_path = args.out / "page.png"
    targets_json_path = args.out / "targets.json"
    slices_json_path = args.out / "slices.json"

    max_css_h = args.max_texture_px // args.dpr

    try:
        launch_kwargs: dict[str, object] = {"headless": True}
        if args.proxy.strip():
            launch_kwargs["proxy"] = {"server": args.proxy.strip()}

        with sync_playwright() as p:
            browser = p.chromium.launch(**launch_kwargs)
            context = browser.new_context(
                viewport={"width": args.viewport_width, "height": args.viewport_height},
                device_scale_factor=args.dpr,
                locale="zh-CN",
            )
            page = context.new_page()
            page.goto(args.url, wait_until="domcontentloaded", timeout=args.timeout_ms)
            for state, ms in (("load", 12000), ("networkidle", 8000)):
                try:
                    page.wait_for_load_state(state, timeout=ms)
                except Exception:
                    pass

            page.evaluate(
                """async (maxScroll) => {
                  const dismissWords = ['accept all', 'accept cookies', 'got it', 'agree', '接受', '同意'];
                  for (const btn of document.querySelectorAll('button, [role="button"]')) {
                    const txt = (btn.innerText || '').trim().toLowerCase();
                    if (txt && dismissWords.some(w => txt === w || txt.includes(w))) {
                      try { btn.click(); } catch (_) {}
                    }
                  }
                  const limit = Math.min(document.documentElement.scrollHeight, maxScroll);
                  for (let y = 0; y < limit; y += 800) {
                    window.scrollTo(0, y);
                    await new Promise(r => setTimeout(r, 90));
                  }
                  window.scrollTo(0, 0);
                  if (document.fonts && document.fonts.ready) {
                    await document.fonts.ready;
                  }
                  for (const el of document.querySelectorAll('*')) {
                    const st = getComputedStyle(el);
                    if (st.position === 'fixed' || st.position === 'sticky') {
                      el.style.position = 'static';
                    }
                  }
                }""",
                args.max_scroll,
            )
            page.wait_for_timeout(300)

            if selectors:
                targets = page.evaluate(
                    """(sels) => sels.map(s => {
                      const el = [...document.querySelectorAll(s)].find(e => {
                        const r = e.getBoundingClientRect();
                        return r.width > 0 && r.height > 0;
                      });
                      if (!el) return { sel: s, missing: true };
                      const r = el.getBoundingClientRect();
                      return {
                        sel: s,
                        text: (el.innerText || '').trim().replace(/\\s+/g, ' ').slice(0, 120),
                        x: Math.round(r.x + window.scrollX),
                        y: Math.round(r.y + window.scrollY),
                        w: Math.round(r.width),
                        h: Math.round(r.height)
                      };
                    })""",
                    selectors,
                )
            else:
                targets = page.evaluate(
                    """() => {
                      const picks = [];
                      const queries = [
                        '#repository-container-header',
                        'h1',
                        'article h1',
                        'article h2',
                        'main h2',
                        'table',
                        'article pre',
                        'main pre',
                        'pre',
                        'article p'
                      ];
                      const seen = new Set();
                      for (const q of queries) {
                        for (const el of document.querySelectorAll(q)) {
                          if (picks.length >= 12) break;
                          const r = el.getBoundingClientRect();
                          if (r.width < 120 || r.height < 22) continue;
                          const y = Math.round(r.y + window.scrollY);
                          const x = Math.round(r.x + window.scrollX);
                          if (y < 0 || x < 0) continue;
                          const key = `${Math.round(y / 45)}`;
                          if (seen.has(key)) continue;
                          seen.add(key);
                          picks.push({
                            sel: q,
                            text: (el.innerText || '').trim().replace(/\\s+/g, ' ').slice(0, 120),
                            x,
                            y,
                            w: Math.round(r.width),
                            h: Math.round(r.height)
                          });
                        }
                      }
                      return picks;
                    }"""
                )

            page_h = int(page.evaluate("document.documentElement.scrollHeight"))
            windows = compute_slice_windows(page_h, max_css_h, targets)
            slices_meta: list[dict] = []

            for idx, (slice_id, y0, css_h) in enumerate(windows):
                slice_file = slices_dir / f"{slice_id}.png"
                clip = {
                    "x": 0,
                    "y": float(y0),
                    "width": float(args.viewport_width),
                    "height": float(css_h),
                }
                page.screenshot(path=str(slice_file), clip=clip, full_page=True)
                if idx == 0:
                    # Keep page.png strictly <= 4096px as an alias/copy of the top Hero slice
                    png_path.write_bytes(slice_file.read_bytes())

                local_targets = []
                for t in targets:
                    if t.get("missing"):
                        continue
                    ty, th = int(t["y"]), int(t["h"])
                    if ty >= y0 and (ty + min(th, css_h)) <= (y0 + css_h):
                        local_targets.append(
                            {
                                **t,
                                "localY": ty - y0,
                                "cx": round(int(t["x"]) + int(t["w"]) / 2.0, 1),
                                "cy": round((ty - y0) + th / 2.0, 1),
                            }
                        )

                slices_meta.append(
                    {
                        "id": slice_id,
                        "file": f"slices/{slice_id}.png",
                        "offsetCssY": y0,
                        "cssWidth": args.viewport_width,
                        "cssHeight": css_h,
                        "imageWidthPx": args.viewport_width * args.dpr,
                        "imageHeightPx": css_h * args.dpr,
                        "localTargets": local_targets,
                    }
                )

            # Element-level DOM cutouts for 3D pop-out cards
            cutouts_meta: list[dict] = []
            if not args.no_crop_targets and args.max_cutouts > 0:
                cutouts_dir.mkdir(parents=True, exist_ok=True)
                pad = 14
                for t in targets:
                    if len(cutouts_meta) >= args.max_cutouts:
                        break
                    if t.get("missing"):
                        continue
                    cx0 = max(0, int(t["x"]) - pad)
                    cy0 = max(0, int(t["y"]) - pad)
                    cw = min(args.viewport_width - cx0, int(t["w"]) + pad * 2)
                    ch = min(min(max_css_h, page_h - cy0), int(t["h"]) + pad * 2)
                    if cw < 100 or ch < 24:
                        continue
                    if cw * args.dpr > args.max_texture_px or ch * args.dpr > args.max_texture_px:
                        continue
                    tag = slugify_tag(str(t.get("sel", "item")), f"item_{len(cutouts_meta)}")
                    fname = f"cutout_{len(cutouts_meta)}_{tag}.png"
                    cpath = cutouts_dir / fname
                    page.screenshot(
                        path=str(cpath),
                        clip={"x": float(cx0), "y": float(cy0), "width": float(cw), "height": float(ch)},
                        full_page=True,
                    )
                    cutouts_meta.append(
                        {
                            "id": f"cutout_{len(cutouts_meta)}",
                            "file": f"cutouts/{fname}",
                            "sel": t.get("sel", ""),
                            "text": t.get("text", ""),
                            "pageX": cx0,
                            "pageY": cy0,
                            "cssWidth": cw,
                            "cssHeight": ch,
                            "imageWidthPx": cw * args.dpr,
                            "imageHeightPx": ch * args.dpr,
                        }
                    )

            browser.close()

        captured_at = dt.datetime.now(dt.timezone.utc).isoformat()
        hero_css_h = slices_meta[0]["cssHeight"] if slices_meta else min(page_h, max_css_h)
        targets_payload = {
            "url": args.url,
            "capturedAt": captured_at,
            "viewport": args.viewport_width,
            "viewportHeight": args.viewport_height,
            "dpr": args.dpr,
            "maxTexturePx": args.max_texture_px,
            "fullPageCssH": page_h,
            "pageH": hero_css_h,
            "heroImageWidthPx": args.viewport_width * args.dpr,
            "heroImageHeightPx": hero_css_h * args.dpr,
            "sliceCount": len(slices_meta),
            "cutoutCount": len(cutouts_meta),
            "targets": targets,
            "cutouts": cutouts_meta,
        }
        slices_payload = {
            "url": args.url,
            "capturedAt": captured_at,
            "viewport": args.viewport_width,
            "dpr": args.dpr,
            "fullPageCssH": page_h,
            "slices": slices_meta,
            "cutouts": cutouts_meta,
        }
        targets_json_path.write_text(json.dumps(targets_payload, ensure_ascii=False, indent=2), encoding="utf-8")
        slices_json_path.write_text(json.dumps(slices_payload, ensure_ascii=False, indent=2), encoding="utf-8")
        print(
            f"[CAPTURE] OK hero={png_path.resolve()} "
            f"({args.viewport_width * args.dpr}x{hero_css_h * args.dpr}px <= {args.max_texture_px}px) "
            f"fullCssH={page_h}px slices={len(slices_meta)} cutouts={len(cutouts_meta)} targets={len(targets)}"
        )
        return 0
    except Exception as exc:
        print(f"[CAPTURE] ERROR: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
