#!/usr/bin/env python3
"""Playwright 2x full-page webpage capture + DOM target coordinate measurer.

Implements video-talkcraft/references/broll-sources.md webpage capture spec:
  - 2x DPR (default viewport 1280x800 -> 2560px wide PNG)
  - Scrolls down to trigger lazy-loaded images, then returns to top
  - Waits for document.fonts.ready
  - Converts fixed/sticky headers & sidebars to static to avoid repeated overlays
  - Dismisses common cookie/consent overlays heuristically
  - Measures visible (w>0, h>0) DOM bounding rects in page CSS px -> targets.json
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import sys
from pathlib import Path


def configure_stdio() -> None:
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            try:
                stream.reconfigure(encoding="utf-8", errors="replace")
            except Exception:
                pass


def main() -> int:
    configure_stdio()
    parser = argparse.ArgumentParser(description="Capture 2x full-page screenshot + DOM target coordinates.")
    parser.add_argument("--url", required=True, help="Target webpage URL")
    parser.add_argument("--out", type=Path, required=True, help="Output directory (writes page.png + targets.json)")
    parser.add_argument(
        "--selectors",
        default="",
        help="Comma-separated CSS selectors to measure (auto-discovers key landmarks if omitted)",
    )
    parser.add_argument("--viewport-width", type=int, default=1280)
    parser.add_argument("--viewport-height", type=int, default=800)
    parser.add_argument("--dpr", type=int, default=2)
    parser.add_argument("--max-scroll", type=int, default=12000, help="Max vertical scroll px during lazy-load sweep")
    parser.add_argument("--timeout-ms", type=int, default=45000)
    parser.add_argument("--proxy", default="", help="Optional proxy URL, e.g. http://127.0.0.1:7890")
    args = parser.parse_args()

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
    png_path = args.out / "page.png"
    json_path = args.out / "targets.json"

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

            # Dismiss common cookie banners and trigger lazy loading, then neutralize sticky/fixed elements.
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
                    await new Promise(r => setTimeout(r, 100));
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
                        text: (el.innerText || '').trim().slice(0, 120),
                        x: Math.round(r.x + window.scrollX),
                        y: Math.round(r.y + window.scrollY),
                        w: Math.round(r.width),
                        h: Math.round(r.height)
                      };
                    })""",
                    selectors,
                )
            else:
                # Auto-discover key visual landmarks (headings, tables, code blocks, lead paragraphs)
                targets = page.evaluate(
                    """() => {
                      const picks = [];
                      const queries = ['h1', 'article h2', 'main h2', 'h2', 'table', 'pre', 'article p'];
                      const seen = new Set();
                      for (const q of queries) {
                        for (const el of document.querySelectorAll(q)) {
                          if (picks.length >= 10) break;
                          const r = el.getBoundingClientRect();
                          if (r.width < 120 || r.height < 18) continue;
                          const y = Math.round(r.y + window.scrollY);
                          const key = `${Math.round(y / 40)}`;
                          if (seen.has(key)) continue;
                          seen.add(key);
                          picks.push({
                            sel: q,
                            text: (el.innerText || '').trim().replace(/\\s+/g, ' ').slice(0, 120),
                            x: Math.round(r.x + window.scrollX),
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
            page.screenshot(path=str(png_path), full_page=True)
            browser.close()

        meta = {
            "url": args.url,
            "capturedAt": dt.datetime.now(dt.timezone.utc).isoformat(),
            "viewport": args.viewport_width,
            "viewportHeight": args.viewport_height,
            "dpr": args.dpr,
            "imageWidthPx": args.viewport_width * args.dpr,
            "pageH": page_h,
            "targets": targets,
        }
        json_path.write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
        print(
            f"[CAPTURE] OK png={png_path.resolve()} ({args.viewport_width * args.dpr}px wide, "
            f"pageH={page_h}px, targets={len(targets)})"
        )
        return 0
    except Exception as exc:
        print(f"[CAPTURE] ERROR: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
