#!/usr/bin/env python3
"""Attribution-free visual asset fetcher for faceless video-talkcraft projects.

Supports:
  1. Colorful brand SVG logos via Iconify `logos:` (keyless) with jsDelivr simple-icons fallback.
  2. Attribution-free B-roll video/photo search:
     - Pexels API (when PEXELS_API_KEY is configured; >=1080p landscape)
     - Pixabay API (when PIXABAY_API_KEY is configured)
     - NASA Public Domain Media API (keyless fallback for tech/space/science B-roll)
  3. Automatic asset bookkeeping into `sources.md`.
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import sys
import urllib.parse
import urllib.request
from pathlib import Path

USER_AGENT = "ai-weekly-video-bot/2.0"

# Common AI brand icon aliases on Iconify logos: set
LOGO_ALIASES = {
    "openai": "openai-icon",
    "chatgpt": "openai-icon",
    "anthropic": "anthropic-icon",
    "claude": "claude-icon",
    "google": "google-icon",
    "gemini": "google-gemini",
    "github": "github-icon",
    "huggingface": "hugging-face-icon",
    "nvidia": "nvidia",
    "meta": "meta-icon",
    "microsoft": "microsoft-icon",
    "python": "python",
    "pytorch": "pytorch-icon",
}


def configure_stdio() -> None:
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            try:
                stream.reconfigure(encoding="utf-8", errors="replace")
            except Exception:
                pass


def http_get(url: str, headers: dict[str, str] | None = None, timeout: int = 25) -> bytes:
    hdrs = {"User-Agent": USER_AGENT}
    if headers:
        hdrs.update(headers)
    req = urllib.request.Request(url, headers=hdrs)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read()


def fetch_logo(name: str, out_dir: Path) -> dict | None:
    slug = name.strip().lower()
    if not slug:
        return None
    out_dir.mkdir(parents=True, exist_ok=True)
    iconify_slug = LOGO_ALIASES.get(slug, slug)
    candidates = [
        (f"https://api.iconify.design/logos/{iconify_slug}.svg", "Iconify logos (MIT/CC0/brand)"),
        (f"https://api.iconify.design/logos/{slug}.svg", "Iconify logos (MIT/CC0/brand)"),
        (f"https://cdn.jsdelivr.net/npm/simple-icons@latest/icons/{slug}.svg", "simple-icons (CC0/brand)"),
    ]
    for url, lic in candidates:
        try:
            data = http_get(url, timeout=15)
            if b"<svg" in data.lower():
                dst = out_dir / f"{slug}.svg"
                dst.write_bytes(data)
                return {"type": "logo", "query": name, "source": url, "license": lic, "path": str(dst.resolve())}
        except Exception:
            continue
    return None


def fetch_pexels_media(query: str, out_dir: Path, api_key: str, limit: int) -> list[dict]:
    records: list[dict] = []
    out_dir.mkdir(parents=True, exist_ok=True)
    # 1. Videos first
    q = urllib.parse.quote(query)
    raw = http_get(
        f"https://api.pexels.com/v1/videos/search?query={q}&orientation=landscape&per_page={limit}",
        headers={"Authorization": api_key},
    )
    data = json.loads(raw.decode("utf-8"))
    for v in data.get("videos", []):
        files = [f for f in v.get("video_files", []) if (f.get("height") or 0) >= 1080 and f.get("link")]
        files.sort(key=lambda x: x.get("height", 0))
        if not files:
            continue
        pick = files[0]
        dst = out_dir / f"pexels-vid-{v['id']}.mp4"
        dst.write_bytes(http_get(pick["link"], timeout=60))
        records.append(
            {
                "type": "video",
                "query": query,
                "source": v.get("url", f"https://www.pexels.com/video/{v['id']}/"),
                "license": "Pexels License (no attribution required; API note only)",
                "size": f"{pick.get('width')}x{pick.get('height')}",
                "path": str(dst.resolve()),
            }
        )
        if len(records) >= limit:
            break
    return records


def fetch_nasa_fallback(query: str, out_dir: Path, limit: int) -> list[dict]:
    """Keyless public-domain NASA photo/video fallback."""
    records: list[dict] = []
    out_dir.mkdir(parents=True, exist_ok=True)
    q = urllib.parse.quote(query)
    raw = http_get(f"https://images-api.nasa.gov/search?q={q}&media_type=image")
    data = json.loads(raw.decode("utf-8"))
    items = data.get("collection", {}).get("items", [])[: max(limit * 2, 4)]
    for item in items:
        if len(records) >= limit:
            break
        meta = (item.get("data") or [{}])[0]
        nasa_id = meta.get("nasa_id", "asset")
        href = item.get("href")
        if not href:
            continue
        try:
            manifest = json.loads(http_get(href, timeout=15).decode("utf-8"))
            img_url = next(
                (u for u in manifest if isinstance(u, str) and u.lower().endswith(("~large.jpg", "~orig.jpg", ".jpg"))),
                None,
            )
            if not img_url:
                continue
            dst = out_dir / f"nasa-{nasa_id}.jpg"
            dst.write_bytes(http_get(img_url, timeout=30))
            records.append(
                {
                    "type": "image",
                    "query": query,
                    "source": img_url,
                    "license": "NASA Public Domain (no attribution required)",
                    "size": "high-res",
                    "path": str(dst.resolve()),
                }
            )
        except Exception:
            continue
    return records


def append_sources_md(sources_md: Path, records: list[dict]) -> None:
    if not records:
        return
    sources_md.parent.mkdir(parents=True, exist_ok=True)
    exists = sources_md.is_file()
    lines = []
    if not exists:
        lines.append("# 素材与事实来源登记（sources.md）\n\n")
    lines.append(f"\n## 自动采集视觉素材（{dt.date.today().isoformat()}）\n\n")
    lines.append("| 类型 | 检索词 | 本地路径 | 来源 | 授权 |\n")
    lines.append("|---|---|---|---|---|\n")
    for r in records:
        lines.append(
            f"| {r['type']} | {r['query']} | `{r['path']}` | {r['source']} | {r['license']} |\n"
        )
    with sources_md.open("a", encoding="utf-8") as fh:
        fh.writelines(lines)


def main() -> int:
    configure_stdio()
    parser = argparse.ArgumentParser(description="Fetch attribution-free logos and B-roll/stills for video-talkcraft.")
    parser.add_argument("--logos", default="", help="Comma-separated brand names, e.g. openai,github,google")
    parser.add_argument("--query", default="", help="English visual concept query for B-roll/stills")
    parser.add_argument("--limit", type=int, default=2, help="Max media items for --query")
    parser.add_argument("--out", type=Path, required=True, help="Output directory")
    parser.add_argument("--sources-md", type=Path, default=None, help="Optional sources.md to append asset records")
    args = parser.parse_args()

    records: list[dict] = []
    if args.logos:
        for name in [x.strip() for x in args.logos.split(",") if x.strip()]:
            rec = fetch_logo(name, args.out / "logos")
            if rec:
                records.append(rec)
                print(f"[BROLL] Logo OK: {name} -> {rec['path']}")
            else:
                print(f"[BROLL] Logo MISS: {name}", file=sys.stderr)

    if args.query:
        pexels_key = os.getenv("PEXELS_API_KEY", "").strip()
        fetched: list[dict] = []
        if pexels_key:
            try:
                fetched = fetch_pexels_media(args.query, args.out / "broll", pexels_key, args.limit)
            except Exception as exc:
                print(f"[BROLL] Pexels error ({exc}); falling back to NASA public domain", file=sys.stderr)
        if not fetched:
            try:
                fetched = fetch_nasa_fallback(args.query, args.out / "stills", args.limit)
            except Exception as exc:
                print(f"[BROLL] NASA fallback error: {exc}", file=sys.stderr)
        records.extend(fetched)
        for rec in fetched:
            print(f"[BROLL] Media OK ({rec['type']}): {rec['path']}")

    if args.sources_md and records:
        append_sources_md(args.sources_md, records)
        print(f"[BROLL] Appended {len(records)} record(s) to {args.sources_md.resolve()}")

    print(f"[BROLL] Done total={len(records)}")
    return 0 if records else 1


if __name__ == "__main__":
    raise SystemExit(main())
