"""Anonymous public news feeds and a deterministic editorial shortlist for weekly/deep."""
from __future__ import annotations

import datetime as dt
import gzip
import html
import io
import re
import time
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from email.utils import parsedate_to_datetime

# Source, URL, kind, filter mixed-topic feeds by title. Keep feeds independent of Pulse.
FEEDS = (
    ("量子位·第2页", "https://www.qbitai.com/feed?paged=2", "zh_media", False),
    ("量子位·第3页", "https://www.qbitai.com/feed?paged=3", "zh_media", False),
    ("DeepSeek 更新", "https://api-docs.deepseek.com/updates/", "official", False),
    ("Kimi CLI", "https://github.com/MoonshotAI/kimi-cli/releases.atom", "opensource", False),
    ("ERNIE", "https://github.com/PaddlePaddle/ERNIE/releases.atom", "opensource", False),
    ("DeepSeek-V3", "https://github.com/deepseek-ai/DeepSeek-V3/releases.atom", "opensource", False),
    ("Qwen3", "https://github.com/QwenLM/Qwen3/releases.atom", "opensource", False),
    ("OpenAI", "https://openai.com/news/rss.xml", "official", False),
    ("Google DeepMind", "https://deepmind.google/blog/rss.xml", "official", False),
    ("Google AI", "https://blog.google/innovation-and-ai/technology/ai/rss/", "official", False),
    ("Google Research", "https://research.google/blog/rss/", "official", False),
    ("Hugging Face Blog", "https://huggingface.co/blog/feed.xml", "blog", False),
    ("GitHub Blog", "https://github.blog/ai-and-ml/feed/", "official", True),
    ("量子位", "https://www.qbitai.com/feed", "zh_media", False),
    ("IT之家", "https://www.ithome.com/rss/", "zh_media", True),
    ("爱范儿", "https://www.ifanr.com/feed", "zh_media", True),
    ("开源中国", "https://www.oschina.net/news/rss", "zh_media", True),
    ("TechCrunch AI", "https://techcrunch.com/category/artificial-intelligence/feed/", "media", False),
    ("MIT Technology Review", "https://www.technologyreview.com/topic/artificial-intelligence/feed/", "media", True),
    ("The Verge AI", "https://www.theverge.com/rss/ai-artificial-intelligence/index.xml", "media", False),
)
AI_TERMS = re.compile(
    r"(?<![a-z])(?:ai|llms?|gpt|chatgpt|claude|gemini|mistral|anthropic|openai|deepmind|"
    r"deepseek|qwen|llama|copilot|agentic|ai agents?|codex|machine learning|neural|"
    r"inference|transformer|diffusion|hugging\s*face|generative|artificial intelligence)(?![a-z])"
    r"|人工智能|大模型|多模态|智能体|机器学习|神经网络|具身智能|文生(?:图|视频)|"
    r"通义千问|千问|豆包|智谱|可灵|大语言模型|深度求索|模型推理|生成式|混元|蚂蚁百灵|"
    r"(?<![a-z])(?:kimi|glm|minimax|hunyuan|seedance|kling|doubao)(?![a-z])",
    re.I,
)
LABELS = {
    "official": "官方博客", "blog": "技术博客", "zh_media": "中文报道", "media": "媒体报道",
    "news": "资讯", "discussion": "社区讨论", "opensource": "开源项目",
    "activity": "仓库推送", "paper": "论文", "kol": "观点",
}


def public_bytes(url: str) -> bytes:
    """Use public endpoints without account credentials, cookies or implicit proxy settings."""
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    req = urllib.request.Request(url, headers={"User-Agent": "ai-weekly-video-bot/5.0"})
    with opener.open(req, timeout=12) as response:
        data = response.read(4_000_001)
    if len(data) > 4_000_000:
        raise ValueError("Oversized response")
    if data.startswith(b"\x1f\x8b"):
        with gzip.GzipFile(fileobj=io.BytesIO(data)) as stream:
            data = stream.read(4_000_001)
        if len(data) > 4_000_000:
            raise ValueError("Oversized uncompressed response")
    return data


def error_name(exc: Exception) -> str:
    if isinstance(exc, urllib.error.HTTPError):
        return f"HTTP {exc.code}"
    return type(exc).__name__


def timestamp(value: str) -> dt.datetime | None:
    try:
        value = value.strip()
        try:
            stamp = dt.datetime.fromisoformat(value.replace("Z", "+00:00"))
        except ValueError:
            stamp = parsedate_to_datetime(value)
        if stamp.tzinfo is None:
            stamp = stamp.replace(tzinfo=dt.timezone.utc)
        return stamp.astimezone(dt.timezone.utc)
    except (AttributeError, ValueError, TypeError, OverflowError, IndexError):
        return None


def plain_text(value: str) -> str:
    return " ".join(html.unescape(re.sub(r"<[^>]+>", " ", value or "")).split())


def normalize_url(url: str) -> str:
    """Drop tracking parameters, preserving article selectors and case-sensitive paths."""
    if not url:
        return ""
    parts = urllib.parse.urlsplit(url.strip())
    host = parts.netloc.lower().removeprefix("www.")
    pairs = urllib.parse.parse_qsl(parts.query)
    query = urllib.parse.urlencode([(k, v) for k, v in pairs
                                    if not k.lower().startswith(("utm_", "ref", "fbclid", "gclid"))])
    fragment = ""
    if host == "api-docs.deepseek.com":
        anchor = urllib.parse.unquote(parts.fragment)
        if re.fullmatch(r"(?:date|时间)-\d{4}-\d{2}-\d{2}", anchor):
            fragment = anchor
    return urllib.parse.urlunsplit((parts.scheme.lower() or "https", host, parts.path.rstrip("/"), query, fragment))


UPDATE_SECTION = re.compile(
    r"""<h2\b[^>]*\bid=["']((?:date|时间)-(\d{4}-\d{2}-\d{2}))["'][^>]*>(.*?)(?=<h2\b|</article>|$)""",
    re.I | re.S,
)


def parse_updates(data, name, url, start, end):
    sections = UPDATE_SECTION.findall(data.decode("utf8"))
    if not sections:
        raise ValueError("Unexpected update page")
    rows = []
    for anchor, date, section in sections:
        stamp = timestamp(date)
        if not stamp or not start <= stamp <= end:
            continue
        heading = re.search(r"<h3\b[^>]*>(.*?)(?:<a\b|</h3>)", section, re.I | re.S)
        if heading and plain_text(heading[1]):
            rows.append({"title": "DeepSeek · " + plain_text(heading[1]), "source": name,
                         "url": url + "#" + urllib.parse.quote(anchor), "category": "news", "kind": "official",
                         "summary": plain_text(section)[:260], "long_summary": "", "release": True,
                         "published_at": stamp.isoformat(), "importance_score": 91, "provider": "official:DeepSeek"})
    return rows


def parse_feed(data: bytes, name: str, base: str, kind: str, mixed: bool,
               start: dt.datetime, end: dt.datetime) -> list[dict]:
    if b"<!DOCTYPE" in data.upper():
        raise ValueError("Unexpected doctype")
    root = ET.fromstring(data)
    if root.tag.rsplit("}", 1)[-1] not in {"rss", "RDF", "feed"}:
        raise ValueError("Expected RSS or Atom")
    rows = []
    for node in root.findall(".//{*}item") + root.findall(".//{*}entry"):
        date = next((node.findtext("{*}" + field) for field in ("pubDate", "published", "date", "updated")
                     if node.findtext("{*}" + field)), "")
        stamp = timestamp(date)
        if not stamp or not start <= stamp <= end:
            continue
        title = plain_text(node.findtext("{*}title"))
        if not title or (mixed and not AI_TERMS.search(title)):
            continue
        link = next((el.get("href") or el.text for el in node.findall("{*}link")
                     if el.get("rel", "alternate") == "alternate"), None)
        if not link or not link.strip():
            continue
        summary = plain_text(node.findtext("{*}description") or node.findtext("{*}summary"))
        rows.append({
            "title": title, "url": urllib.parse.urljoin(base, link.strip()), "source": name,
            "category": "news", "kind": kind, "summary": summary[:240], "long_summary": "",
            "published_at": stamp.isoformat(), "importance_score": 86 if kind == "official" else 78,
            "provider": "rss:" + name,
        })
    return rows


def fetch_feeds(start: dt.datetime, end: dt.datetime, status: dict[str, str]) -> list[dict]:
    def read_once(feed):
        name, url, kind, mixed = feed
        data = public_bytes(url)
        if name == "DeepSeek 更新":
            return parse_updates(data, name, url, start, end)
        rows = parse_feed(data, name.split("·")[0], url, kind, mixed, start, end)
        if url.endswith("/releases.atom"):
            for row in rows:
                row.update(title=name+" "+row["title"], release=True, importance_score=76)
        return rows

    def read(feed):
        for attempt in range(2):
            try:
                rows = read_once(feed)
                retry = ", retried" if attempt else ""
                return rows, f"ok (count={len(rows)}{retry})"
            except Exception as exc:
                transient = isinstance(exc, (TimeoutError, ConnectionError, urllib.error.URLError))
                if isinstance(exc, urllib.error.HTTPError):
                    transient = exc.code in (502, 503, 504)
                if attempt or not transient:
                    return [], f"error ({error_name(exc)})"
                time.sleep(0.35)

    items = []
    with ThreadPoolExecutor(max_workers=5) as pool:
        for feed, (rows, message) in zip(FEEDS, pool.map(read, FEEDS)):
            items.extend(rows)
            status["rss:" + feed[0]] = message
    return items


def _score(item: dict, end: dt.datetime) -> float:
    try:
        score = max(0, min(100, float(item.get("importance_score", 0))))
    except (TypeError, ValueError):
        score = 0
    score += {"official": 9, "blog": 7, "zh_media": 8, "media": 3, "news": 5,
              "discussion": -5, "activity": -42, "paper": 3, "opensource": 7}.get(item["kind"], 0)
    if item["kind"] == "discussion" and item["title"].lower().startswith("ask hn"):
        score -= 8
    if re.search(r"(?:发布|推出|开源|上线|实测|演示|首发|introducing|release[sd]?|launch|demo)", item["title"], re.I):
        score += 5
    if re.search(r"(?:大模型|多模态|视频生成|图像生成|文生图|机器人|LLM|video generation|3D|robotics)", item["title"], re.I):
        score += 4
    date = timestamp(item.get("published_at", ""))
    if date:
        score += max(0, 7 - (end - date).days)
    return score


def diversify_for_selection(items: list[dict], end: dt.datetime | None = None) -> list[dict]:
    """Diversify the first 24, then retain the entire tail in score order."""
    end = end or dt.datetime.now(dt.timezone.utc)
    remaining = []
    for item in items:
        kind = item.get("kind") or item.get("category") or "news"
        row = {**item, "kind": kind}
        row["selection_score"] = round(_score(row, end), 2)
        remaining.append(row)
    remaining.sort(key=lambda row: row["selection_score"], reverse=True)
    selected = []
    kinds, sources = Counter(), Counter()
    while remaining and len(selected) < 24:
        def utility(row):
            source = (row.get("source") or row["provider"]).casefold()
            return row["selection_score"] - 9 * kinds[row["kind"]] - 14 * sources[source]

        best = max(remaining, key=utility)
        remaining.remove(best)
        kinds[best["kind"]] += 1
        sources[(best.get("source") or best["provider"]).casefold()] += 1
        selected.append(best)
    selected.extend(remaining)
    for i, row in enumerate(selected, 1):
        row["selection_rank"] = i
    return selected


def build_pool(items: list[dict], recent: set[str], start: dt.datetime, end: dt.datetime,
               normalize_url) -> dict:
    """Prefer direct feeds to secondary mentions of the same link. Never relax the window."""
    seen = {}
    titles = {}
    filtered = Counter()
    candidates = []
    for row in items:
        if not isinstance(row.get("title"), str) or not isinstance(row.get("url"), str):
            filtered["invalid"] += 1
            continue
        title = row["title"].strip()
        link = row["url"].strip()
        try:
            url = urllib.parse.urlsplit(link)
            if (url.scheme not in ("https", "http") or not url.hostname or url.username is not None
                    or re.search(r'[\s<>\\]', link) or not title):
                raise ValueError
            key = normalize_url(link)
        except ValueError:
            filtered["invalid"] += 1
            continue
        date = timestamp(row.get("published_at"))
        if not date or not start <= date <= end:
            filtered["outside_window" if date else "undated"] += 1
            continue
        if key in recent:
            filtered["history"] += 1
            continue
        title_key = " ".join(title.casefold().split())
        if key in seen or (len(title_key) >= 18 and title_key in titles):
            first = seen.get(key) or titles[title_key]
            if key in seen:
                for metric in ("stars", "points", "comments", "upvotes", "hn_id"):
                    if metric in row:
                        first[metric] = row[metric]
            if (link, row.get("source")) != (first["url"], first["source"]):
                mention = {k:row[k] for k in ("title","url","source","kind","summary","hn_id") if k in row}
                mention.update(source=str(row.get("source") or row["provider"]), kind=row.get("kind") or row.get("category") or "news")
                first.setdefault("mentions", []).append(mention)
            filtered["duplicate"] += 1
            continue
        candidates.append({**row, "url": link, "norm_url": key, "title": title,
                           "source": str(row.get("source") or row["provider"]),
                           "category": str(row.get("category") or "news"), "published_at": date.isoformat()})
        seen[key] = candidates[-1]
        titles[title_key] = candidates[-1]

    ranked = diversify_for_selection(candidates, end)
    return {
        "count": len(ranked), "selection_pool_size": min(24, len(ranked)),
        "selection_pool": ranked[:24], "articles": ranked, "filtered": dict(filtered),
        "skipped_recent_history": filtered["history"],
        "by_kind": dict(Counter(row["kind"] for row in ranked)),
    }


def candidate_markdown(data: dict) -> str:
    def escape(text):
        return re.sub(r"([\\|*_\[\]<>`])", r"\\\1", " ".join(text.split()))

    def heading():
        return ["", "| 编号 | 来源类型 | 来源 | 日期 (UTC) | 线索与链接 |", "| ---: | --- | --- | --- | --- |"]

    size = data["selection_pool_size"]
    lines = [
        "# AI 选题清单", "",
        f"截至 {data['fetched_at'][:16].replace('T', ' ')} UTC，近 {data['hours']} 小时共 {data['count']} 条候选。",
        "按编号选题。讨论日期指发帖时间，仓库推送日期指最近一次推送。正式写稿前仍需核对原文和事件日期。", "",
        " · ".join(f"{LABELS.get(kind, '其他')} {count}" for kind, count in data["by_kind"].items()),
        "", f"## 优先浏览（{size} 条）", *heading(),
    ]

    def add_rows(rows):
        for row in rows:
            rank = row["selection_rank"]
            label = LABELS.get(row["kind"], "其他")
            source = escape(row.get("source") or row["provider"])
            title = escape(row["title"])
            url = row["url"].replace("|", "%7C")
            lines.append(f"| {rank:02d} | {label} | {source} | {row['published_at'][:10]} | [{title}](<{url}>) |")

    add_rows(data["articles"][:size])
    tail = data["articles"][size:]
    if tail:
        lines += ["", f"## 更多选题（{len(tail)} 条）", "", "按类型分组，编号沿用完整清单的排名。"]
        for kind in dict.fromkeys([*LABELS, *(row["kind"] for row in tail)]):
            group = [row for row in tail if row["kind"] == kind]
            if group:
                lines += ["", f"### {LABELS.get(kind, '其他')}（{len(group)} 条）", *heading()]
                add_rows(group)
    errors = [f"- {escape(name)} · {escape(message)}" for name, message in data["sources_status"].items()
              if message.startswith(("error", "partial"))]
    if errors:
        lines += ["", "## 抓取不完整的来源", "", *errors]
    return "\n".join(lines) + "\n"
