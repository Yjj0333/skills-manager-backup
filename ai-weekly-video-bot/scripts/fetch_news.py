#!/usr/bin/env python3
"""Multi-source AI news & GitHub high-star showcase fetcher, deduplicator, and extractor (v3).

Modes:
  - `--mode weekly` (default): aggregates `ai-news-skill` + HN / GitHub / HF Papers fallbacks.
  - `--mode github` (NEW in v3 for 1B pure video-shotcraft showcase): discovers surging
    high-star AI open-source repositories from the past 7 days (or fetches a specific
    `--repo owner/name`), enriches each repo with full GitHub metadata (stars, forks,
    language, license, topics, homepage) AND structured README intelligence (one-line
    pitch, install CLI commands for Terminal3D, highlight bullets, benchmark flags).

Also provides:
  - Cross-week deduplication via `output/state/history.json` (`--mark-used`)
  - Clean webpage body extraction via open-source `trafilatura` (`--extract-url`)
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
USER_AGENT = "ai-weekly-video-bot/3.0 (+https://github.com/local)"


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


def http_get_text(url: str, headers: dict[str, str] | None = None, timeout: int = 22) -> str:
    hdrs = {"User-Agent": USER_AGENT}
    gh_token = (os.getenv("GITHUB_TOKEN") or os.getenv("GH_TOKEN") or "").strip()
    if gh_token and "api.github.com" in url:
        hdrs["Authorization"] = f"Bearer {gh_token}"
    if headers:
        hdrs.update(headers)
    try:
        import requests

        resp = requests.get(url, headers=hdrs, timeout=timeout)
        resp.raise_for_status()
        resp.encoding = resp.apparent_encoding or resp.encoding or "utf-8"
        return resp.text
    except ImportError:
        req = urllib.request.Request(url, headers=hdrs)
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return resp.read().decode("utf-8", errors="replace")


def http_get_json(url: str, timeout: int = 22) -> object:
    txt = http_get_text(url, headers={"Accept": "application/json"}, timeout=timeout)
    return json.loads(txt)


def fetch_primary_ai_news(hours: int, language: str, categories: str = "news,opensource,discussion,kol") -> tuple[list[dict], str]:
    script = find_ai_news_script()
    if not script:
        return [], "ai-news-skill script not found"

    uv = shutil.which("uv")
    with tempfile.TemporaryDirectory(prefix="pulse-") as tmp:
        out_file = Path(tmp) / "pulse.json"
        cmd = [uv, "run", str(script)] if uv else [sys.executable, str(script)]
        cmd.extend(
            [
                "--hours",
                str(hours),
                "--include-categories",
                categories,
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


def fetch_github_fallback(hours: int, per_page: int = 10) -> list[dict]:
    since = (dt.datetime.now(dt.timezone.utc) - dt.timedelta(hours=hours)).strftime("%Y-%m-%d")
    q = urllib.parse.quote(f"topic:ai created:>{since}")
    url = f"https://api.github.com/search/repositories?q={q}&sort=stars&order=desc&per_page={per_page}"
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
                "_raw_repo": r,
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


def parse_github_owner_repo(url_or_slug: str) -> tuple[str, str] | None:
    s = url_or_slug.strip().rstrip("/")
    if re.match(r"^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$", s):
        owner, repo = s.split("/", 1)
        return owner, repo
    m = re.search(r"github\.com/([A-Za-z0-9_.-]+)/([A-Za-z0-9_.-]+)", s, re.I)
    if m:
        owner, repo = m.group(1), m.group(2).removesuffix(".git")
        if owner.lower() not in ("topics", "trending", "orgs", "marketplace", "sponsors"):
            return owner, repo
    return None


def parse_readme_intelligence(readme: str) -> dict:
    """Extract CLI commands, highlight bullets, one-line pitch, and benchmark signal from README."""
    clean = re.sub(r"<!--.*?-->", "", readme, flags=re.S)
    # Strip HTML badge tags on top lines
    no_html = re.sub(r"<[^>]+>", " ", clean)
    paragraphs = [
        ln.strip()
        for ln in no_html.splitlines()
        if ln.strip()
        and not ln.strip().startswith(("#", "!", "[!", "|", "```", "---", ">"))
        and len(ln.strip()) >= 24
    ]
    pitch = re.sub(r"\s+", " ", paragraphs[0])[:220] if paragraphs else ""

    # Extract shell/install commands from fenced code blocks for Terminal3D
    cmd_prefixes = (
        "pip install",
        "uv ",
        "uvx ",
        "npx ",
        "npm i",
        "npm install",
        "pnpm ",
        "bun ",
        "cargo install",
        "brew install",
        "docker run",
        "docker compose",
        "git clone",
        "curl ",
        "irm ",
        "python ",
    )
    install_cmds: list[str] = []
    for block in re.findall(r"```(?:bash|sh|zsh|shell|powershell|ps1|console)?\s*\n(.*?)```", clean, flags=re.S | re.I):
        for raw_ln in block.splitlines():
            ln = raw_ln.strip().lstrip("$> ").strip()
            if not ln or ln.startswith("#"):
                continue
            if any(ln.lower().startswith(p) for p in cmd_prefixes) and ln not in install_cmds:
                install_cmds.append(ln[:140])
            if len(install_cmds) >= 5:
                break
        if len(install_cmds) >= 5:
            break

    # Extract concise feature bullets
    bullets: list[str] = []
    for ln in clean.splitlines():
        m = re.match(r"^\s*[-*]\s+(.+)$", ln)
        if not m:
            continue
        b = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", m.group(1)).strip()
        b = re.sub(r"[`*_]+", "", b).strip()
        if 14 <= len(b) <= 130 and not b.lower().startswith(("table of contents", "license", "contributing")):
            bullets.append(b)
        if len(bullets) >= 6:
            break

    has_benchmark = bool(
        re.search(r"\b(benchmark|leaderboard|sota|accuracy|pass@\d|latency|throughput|xbow|swe-bench)\b", clean, re.I)
    )
    return {
        "pitch": pitch,
        "install_commands": install_cmds,
        "highlights": bullets,
        "has_benchmark": has_benchmark,
        "readme_excerpt": clean[:6000],
    }


def enrich_github_repo(owner: str, repo: str, cached_meta: dict | None = None) -> dict:
    meta = cached_meta
    if not meta or "stargazers_count" not in meta:
        meta = http_get_json(f"https://api.github.com/repos/{owner}/{repo}")
    assert isinstance(meta, dict)
    branch = meta.get("default_branch") or "main"

    readme = ""
    for url, hdr in (
        (f"https://api.github.com/repos/{owner}/{repo}/readme", {"Accept": "application/vnd.github.raw+json"}),
        (f"https://raw.githubusercontent.com/{owner}/{repo}/{branch}/README.md", None),
    ):
        try:
            readme = http_get_text(url, headers=hdr, timeout=18)
            if readme.strip():
                break
        except Exception:
            continue

    intel = parse_readme_intelligence(readme) if readme else {
        "pitch": meta.get("description") or "",
        "install_commands": [],
        "highlights": [],
        "has_benchmark": False,
        "readme_excerpt": "",
    }
    stars = int(meta.get("stargazers_count") or 0)
    forks = int(meta.get("forks_count") or 0)
    lic_obj = meta.get("license") or {}
    lic = lic_obj.get("spdx_id") if isinstance(lic_obj, dict) else ""

    # Compute Shotcraft 1B promo suitability score (stars + install CLI + benchmark + highlights)
    promo_score = (
        min(65, stars // 250 + 35)
        + (12 if intel["install_commands"] else 0)
        + (10 if intel["has_benchmark"] else 0)
        + min(13, len(intel["highlights"]) * 3)
    )
    return {
        "full_name": f"{owner}/{repo}",
        "owner": owner,
        "repo": repo,
        "url": meta.get("html_url") or f"https://github.com/{owner}/{repo}",
        "description": meta.get("description") or intel["pitch"],
        "stars": stars,
        "forks": forks,
        "language": meta.get("language") or "Unknown",
        "license": lic or "Open Source",
        "topics": meta.get("topics") or [],
        "homepage": meta.get("homepage") or "",
        "created_at": meta.get("created_at") or "",
        "pushed_at": meta.get("pushed_at") or "",
        "promo_score": promo_score,
        **intel,
    }


def run_github_mode(args: argparse.Namespace) -> int:
    cutoff_date = dt.date.today() - dt.timedelta(days=args.dedup_days)
    recent_used = set()
    for row in load_history(args.history):
        try:
            d = dt.date.fromisoformat(row.get("used_at", "1970-01-01"))
        except ValueError:
            continue
        if d >= cutoff_date:
            recent_used.add(row.get("norm_url") or normalize_url(row.get("url", "")))

    candidates_map: dict[str, tuple[str, str, dict | None]] = {}
    status_log: dict[str, str] = {}

    if args.repo:
        parsed = parse_github_owner_repo(args.repo)
        if not parsed:
            print(f"[GITHUB] ERROR: invalid --repo '{args.repo}' (expected owner/repo or GitHub URL)", file=sys.stderr)
            return 1
        candidates_map[f"{parsed[0]}/{parsed[1]}".lower()] = (parsed[0], parsed[1], None)
        status_log["explicit_repo"] = f"{parsed[0]}/{parsed[1]}"
    else:
        # 1. ai-news-skill opensource items
        primary_items, p_stat = fetch_primary_ai_news(args.hours, args.language, categories="opensource")
        status_log["ai-news-skill-opensource"] = p_stat
        for it in primary_items:
            parsed = parse_github_owner_repo(it.get("url", ""))
            if parsed:
                key = f"{parsed[0]}/{parsed[1]}".lower()
                candidates_map.setdefault(key, (parsed[0], parsed[1], None))

        # 2. GitHub Search: newly created high-star AI repos + recently pushed surging AI/agent/llm repos
        since = (dt.datetime.now(dt.timezone.utc) - dt.timedelta(hours=args.hours)).strftime("%Y-%m-%d")
        queries = [
            ("github-new-ai", f"topic:ai created:>{since}"),
            ("github-new-agent", f"agent OR llm in:name,description,readme created:>{since} stars:>120"),
        ]
        for label, raw_q in queries:
            try:
                q = urllib.parse.quote(raw_q)
                url = f"https://api.github.com/search/repositories?q={q}&sort=stars&order=desc&per_page=8"
                data = http_get_json(url)
                repos = data.get("items", []) if isinstance(data, dict) else []
                status_log[label] = f"ok (count={len(repos)})"
                for r in repos:
                    fn = r.get("full_name", "")
                    if "/" in fn:
                        ow, rp = fn.split("/", 1)
                        candidates_map.setdefault(fn.lower(), (ow, rp, r))
            except Exception as exc:
                status_log[label] = f"error ({type(exc).__name__}: {exc})"

    enriched: list[dict] = []
    skipped_history = 0
    # Prioritize candidates by cached star count if available before README enrichment
    ordered = sorted(
        candidates_map.values(),
        key=lambda item: int((item[2] or {}).get("stargazers_count") or 999999),
        reverse=True,
    )
    for owner, repo, cached in ordered:
        nu = normalize_url(f"https://github.com/{owner}/{repo}")
        if not args.repo and nu in recent_used:
            skipped_history += 1
            continue
        try:
            info = enrich_github_repo(owner, repo, cached)
            info["norm_url"] = nu
            enriched.append(info)
        except Exception as exc:
            status_log[f"enrich:{owner}/{repo}"] = f"error ({exc})"
        if len(enriched) >= args.top_repos:
            break

    enriched.sort(key=lambda r: (r["promo_score"], r["stars"]), reverse=True)
    payload = {
        "mode": "github",
        "fetched_at": dt.datetime.now(dt.timezone.utc).isoformat(),
        "hours": args.hours,
        "sources_status": status_log,
        "skipped_recent_history": skipped_history,
        "count": len(enriched),
        "repositories": enriched,
    }
    if args.out:
        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"[GITHUB] OK count={len(enriched)} skipped_history={skipped_history} -> {args.out.resolve()}")
        for r in enriched[:5]:
            print(
                f"  * {r['full_name']} (⭐ {r['stars']:,} | {r['language']} | score={r['promo_score']} | "
                f"cmds={len(r['install_commands'])} | bench={r['has_benchmark']})"
            )
    else:
        print(json.dumps(payload, ensure_ascii=False, indent=2))
    return 0 if enriched else 1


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
    parser = argparse.ArgumentParser(description="Multi-source AI news & GitHub high-star showcase fetcher (v3).")
    parser.add_argument("--mode", choices=["weekly", "github"], default="weekly", help="weekly news or github high-star repos")
    parser.add_argument("--repo", default="", help="Specific owner/repo or GitHub URL (for --mode github)")
    parser.add_argument("--top-repos", type=int, default=6, help="Max enriched repos to output in --mode github")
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

    if args.mode == "github" or args.repo:
        return run_github_mode(args)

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
                for row in extra:
                    row.pop("_raw_repo", None)
                items.extend(extra)
                status_log[name] = f"ok (count={len(extra)})"
            except Exception as exc:
                status_log[name] = f"error ({type(exc).__name__}: {exc})"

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
        "mode": "weekly",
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
