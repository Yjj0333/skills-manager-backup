#!/usr/bin/env python3
"""Multi-source AI news fetcher, cross-week deduplicator, and clean article extractor.

Primary source:
  - Installed `ai-news-skill` (`uv run pulse_fetcher.py --hours 168 ...`)
Free keyless fallback / enrichment sources (used when primary fails, hits HTTP 429,
or returns fewer than `--min-items`):
  - Hacker News Algolia API (top AI stories in time window)
  - GitHub Search API (top starred AI repos pushed recently)
  - HuggingFace Daily Papers API

Also provides:
  - Cross-week deduplication via `output/state/history.json`
  - Clean English/Chinese webpage body extraction via open-source `trafilatura`
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import urllib.parse
import urllib.request
from pathlib import Path

DEFAULT_HISTORY = Path("output/state/history.json")
USER_AGENT = "ai-weekly-video-bot/2.0 (+https://github.com/local)"


def configure_stdio() -> None:
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            try:
                stream.reconfigure(encoding="utf-8", errors="replace")
            except Exception:
                pass


def normalize_url(url: str) -> str:
    if not url:
        return ""
    u = url.strip()
    parsed = urllib.parse.urlsplit(u)
    scheme = parsed.scheme.lower() or "https"
    netloc = parsed.netloc.lower().removeprefix("www.")
    path = parsed.path.rstrip("/")
    # Drop common tracking params
    qs = urllib.parse.parse_qsl(parsed.query, keep_blank_values=False)
    clean_qs = [(k, v) for k, v in qs if not k.lower().startswith(("utm_", "ref", "fbclid", "gclid"))]
    query = urllib.parse.urlencode(clean_qs)
    return urllib.parse.urlunsplit((scheme, netloc, path, query, ""))


def find_ai_news_script() -> Path | None:
    home = Path.home()
    for base in (
        home / ".gemini" / "config" / "skills" / "ai-news-skill",
        home / ".skills-manager" / "skills" / "ai-news-skill",
        home / ".claude" / "skills" / "ai-news-skill",
        home / ".codex" / "skills" / "ai-news-skill",
    ):
        script = base / "scripts" / "pulse_fetcher.py"
        if script.is_file():
            return script
    return None


def http_get_json(url: str, timeout: int = 20) -> object:
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8", errors="replace"))


def fetch_primary_ai_news(hours: int, language: str) -> tuple[list[dict], str]:
    script = find_ai_news_script()
    if not script:
        return [], "ai-news-skill script not found"

    uv = shutil.which("uv")
    with tempfile.TemporaryDirectory(prefix="pulse-") as tmp:
        out_file = Path(tmp) / "pulse.json"
        if uv:
            cmd = [uv, "run", str(script)]
        else:
            cmd = [sys.executable, str(script)]
        cmd.extend(
            [
                "--hours",
                str(hours),
                "--include-categories",
                "news,opensource,discussion,kol",
                "--show-short-summary",
                "true",
                "--show-long-summary",
                "true",
                "--show-link",
                "true",
                "--language",
                language,
                "--output-file",
                str(out_file),
            ]
        )
        proc = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=60)
        if proc.returncode != 0 or not out_file.is_file():
            err = (proc.stderr or proc.stdout).decode("utf-8", errors="replace").strip()
            return [], f"pulse_fetcher failed (exit {proc.returncode}): {err[:300]}"
        data = json.loads(out_file.read_text(encoding="utf-8"))
        articles = data.get("articles", []) if isinstance(data, dict) else []
        items = []
        for a in articles:
            items.append(
                {
                    "title": a.get("title", ""),
                    "url": a.get("url", ""),
                    "source": a.get("source", "ai-news-skill"),
                    "category": a.get("category", "news"),
                    "summary": a.get("summary", ""),
                    "long_summary": a.get("long_summary", ""),
                    "published_at": a.get("published_at", ""),
                    "importance_score": a.get("importance_score", 70),
                    "provider": "ai-news-skill",
                }
            )
        tier = data.get("tier", "unknown") if isinstance(data, dict) else "unknown"
        return items, f"ok (tier={tier}, count={len(items)})"


def fetch_hn_fallback(hours: int) -> list[dict]:
    cutoff = int((dt.datetime.now(dt.timezone.utc) - dt.timedelta(hours=hours)).timestamp())
    url = (
        f"https://hn.algolia.com/api/v1/search?query=AI"
        f"&tags=story&numericFilters=created_at_i>{cutoff},points>60&hitsPerPage=10"
    )
    data = http_get_json(url)
    hits = data.get("hits", []) if isinstance(data, dict) else []
    items = []
    for h in hits:
        link = h.get("url") or f"https://news.ycombinator.com/item?id={h.get('objectID')}"
        pts = h.get("points", 0) or 0
        cmts = h.get("num_comments", 0) or 0
        items.append(
            {
                "title": h.get("title", ""),
                "url": link,
                "source": "HackerNews",
                "category": "discussion",
                "summary": f"[{pts} pts / {cmts} comments] HN discussion: https://news.ycombinator.com/item?id={h.get('objectID')}",
                "long_summary": "",
                "published_at": h.get("created_at", ""),
                "importance_score": min(95, 60 + pts // 15),
                "provider": "hn-fallback",
            }
        )
    return items


def fetch_github_fallback(hours: int) -> list[dict]:
    since = (dt.datetime.now(dt.timezone.utc) - dt.timedelta(hours=hours)).strftime("%Y-%m-%d")
    q = urllib.parse.quote(f"topic:ai created:>{since}")
    url = f"https://api.github.com/search/repositories?q={q}&sort=stars&order=desc&per_page=8"
    data = http_get_json(url)
    repos = data.get("items", []) if isinstance(data, dict) else []
    items = []
    for r in repos:
        stars = r.get("stargazers_count", 0) or 0
        items.append(
            {
                "title": f"{r.get('full_name', '')}: {(r.get('description') or '')[:90]}",
                "url": r.get("html_url", ""),
                "source": "GitHub",
                "category": "opensource",
                "summary": f"⭐ {stars:,} | {r.get('description') or ''}",
                "long_summary": "",
                "published_at": r.get("created_at", ""),
                "importance_score": min(95, 65 + stars // 300),
                "provider": "github-fallback",
            }
        )
    return items


def fetch_hf_papers_fallback() -> list[dict]:
    data = http_get_json("https://huggingface.co/api/daily_papers")
    if not isinstance(data, list):
        return []
    items = []
    for entry in data[:6]:
        paper = entry.get("paper", {}) if isinstance(entry, dict) else {}
        pid = paper.get("id", "")
        upvotes = paper.get("upvotes", 0) or 0
        items.append(
            {
                "title": paper.get("title", entry.get("title", "")),
                "url": f"https://huggingface.co/papers/{pid}" if pid else "",
                "source": "HuggingFace Papers",
                "category": "news",
                "summary": f"[{upvotes} upvotes] {(paper.get('summary') or '')[:220]}",
                "long_summary": paper.get("summary", ""),
                "published_at": entry.get("publishedAt", ""),
                "importance_score": min(92, 62 + upvotes // 5),
                "provider": "hf-papers-fallback",
            }
        )
    return items


def load_history(path: Path) -> list[dict]:
    if not path.is_file():
        return []
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return data.get("used", []) if isinstance(data, dict) else []
    except Exception:
        return []


def save_history(path: Path, entries: list[dict]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps({"used": entries}, ensure_ascii=False, indent=2), encoding="utf-8")


def extract_clean_article(url: str) -> dict:
    """Extract clean article text via requests + trafilatura (with stdlib fallback)."""
    html = ""
    text = ""
    title = ""
    date = ""
    method = "trafilatura"
    headers = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9,zh-CN;q=0.8",
    }
    try:
        import requests

        resp = requests.get(url, headers=headers, timeout=25)
        resp.raise_for_status()
        resp.encoding = resp.apparent_encoding or resp.encoding or "utf-8"
        html = resp.text
    except Exception:
        req = urllib.request.Request(url, headers=headers)
        with urllib.request.urlopen(req, timeout=25) as resp:
            html = resp.read().decode("utf-8", errors="replace")

    try:
        import trafilatura

        if html:
            meta = trafilatura.extract_metadata(html)
            if meta:
                title = meta.title or ""
                date = meta.date or ""
            text = (
                trafilatura.extract(
                    html,
                    url=url,
                    include_comments=False,
                    include_tables=True,
                    output_format="markdown",
                )
                or ""
            )
    except Exception:
        method = "html-strip-fallback"

    if not text and html:
        method = "html-strip-fallback"
        m = re.search(r"<title[^>]*>(.*?)</title>", html, re.I | re.S)
        if m and not title:
            title = re.sub(r"\s+", " ", m.group(1)).strip()
        cleaned = re.sub(r"(?is)<(script|style|noscript|svg).*?</\1>", " ", html)
        cleaned = re.sub(r"(?s)<[^>]+>", "\n", cleaned)
        lines = [ln.strip() for ln in cleaned.splitlines() if len(ln.strip()) > 20]
        text = "\n".join(lines[:120])

    return {
        "url": url,
        "title": title,
        "date": date,
        "method": method,
        "char_count": len(text),
        "content": text[:15000],
    }


def main() -> int:
    configure_stdio()
    parser = argparse.ArgumentParser(description="Multi-source AI news aggregator + deduplicator + extractor.")
    parser.add_argument("--hours", type=int, default=168, help="Lookback window in hours (default: 168 = 7 days)")
    parser.add_argument("--language", choices=["zh", "en"], default="zh")
    parser.add_argument("--min-items", type=int, default=10, help="Trigger keyless fallbacks when primary < min-items")
    parser.add_argument("--with-fallbacks", action="store_true", help="Always enrich with HN/GitHub/HF fallbacks")
    parser.add_argument("--history", type=Path, default=DEFAULT_HISTORY, help="Path to cross-week history JSON")
    parser.add_argument("--dedup-days", type=int, default=21, help="Skip URLs covered within last N days")
    parser.add_argument("--out", type=Path, default=None, help="Output merged JSON path")
    parser.add_argument("--mark-used", nargs="+", default=None, help="Record used URLs into history and exit")
    parser.add_argument("--extract-url", type=str, default=None, help="Extract clean markdown text from a single URL")
    parser.add_argument("--extract-out", type=Path, default=None, help="Save extracted article markdown/JSON to path")
    args = parser.parse_args()

    # Mode A: mark URLs as used in history
    if args.mark_used:
        entries = load_history(args.history)
        existing = {normalize_url(e.get("url", "")) for e in entries}
        today = dt.date.today().isoformat()
        added = 0
        for u in args.mark_used:
            nu = normalize_url(u)
            if nu and nu not in existing:
                entries.append({"url": u, "norm_url": nu, "used_at": today})
                existing.add(nu)
                added += 1
        save_history(args.history, entries)
        print(f"[NEWS] Recorded {added} URL(s) into {args.history} (total={len(entries)})")
        return 0

    # Mode B: extract clean text from one source URL
    if args.extract_url:
        try:
            result = extract_clean_article(args.extract_url)
            if args.extract_out:
                args.extract_out.parent.mkdir(parents=True, exist_ok=True)
                if args.extract_out.suffix.lower() == ".json":
                    args.extract_out.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
                else:
                    header = f"# {result['title'] or args.extract_url}\n\n- URL: {result['url']}\n- Date: {result['date']}\n- Extractor: {result['method']}\n\n"
                    args.extract_out.write_text(header + result["content"], encoding="utf-8")
                print(f"[EXTRACT] OK method={result['method']} chars={result['char_count']} -> {args.extract_out}")
            else:
                print(json.dumps(result, ensure_ascii=False, indent=2))
            return 0
        except Exception as exc:
            print(f"[EXTRACT] ERROR: {exc}", file=sys.stderr)
            return 1

    # Mode C: aggregate weekly news + deduplicate
    status_log: dict[str, str] = {}
    items, primary_status = fetch_primary_ai_news(args.hours, args.language)
    status_log["ai-news-skill"] = primary_status

    if args.with_fallbacks or len(items) < args.min_items:
        for name, fn in (
            ("hn-fallback", lambda: fetch_hn_fallback(args.hours)),
            ("github-fallback", lambda: fetch_github_fallback(args.hours)),
            ("hf-papers-fallback", fetch_hf_papers_fallback),
        ):
            try:
                extra = fn()
                items.extend(extra)
                status_log[name] = f"ok (count={len(extra)})"
            except Exception as exc:
                status_log[name] = f"error ({type(exc).__name__}: {exc})"

    # Filter cross-week history + intra-run duplicates
    cutoff_date = dt.date.today() - dt.timedelta(days=args.dedup_days)
    recent_used = set()
    for row in load_history(args.history):
        try:
            d = dt.date.fromisoformat(row.get("used_at", "1970-01-01"))
        except ValueError:
            continue
        if d >= cutoff_date:
            recent_used.add(row.get("norm_url") or normalize_url(row.get("url", "")))

    deduped: list[dict] = []
    seen: set[str] = set()
    skipped_history = 0
    for it in items:
        nu = normalize_url(it.get("url", ""))
        if not nu or nu in seen:
            continue
        if nu in recent_used:
            skipped_history += 1
            continue
        seen.add(nu)
        it["norm_url"] = nu
        deduped.append(it)

    deduped.sort(key=lambda x: float(x.get("importance_score", 0)), reverse=True)
    payload = {
        "fetched_at": dt.datetime.now(dt.timezone.utc).isoformat(),
        "hours": args.hours,
        "sources_status": status_log,
        "skipped_recent_history": skipped_history,
        "count": len(deduped),
        "articles": deduped,
    }

    if args.out:
        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"[NEWS] OK count={len(deduped)} skipped_history={skipped_history} -> {args.out.resolve()}")
        for k, v in status_log.items():
            print(f"  - {k}: {v}")
    else:
        print(json.dumps(payload, ensure_ascii=False, indent=2))
    return 0 if deduped else 1


if __name__ == "__main__":
    raise SystemExit(main())
