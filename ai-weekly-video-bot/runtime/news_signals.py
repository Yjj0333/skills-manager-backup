"""Bounded, credential-free enrichment of public articles and rolling activity metrics."""
from __future__ import annotations

import datetime as dt
import gzip
import ipaddress
import socket
import time
import re
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urljoin, urlsplit

from .manifest import run_lock
from .news_pool import timestamp, error_name
from .paths import atomic_write_json, read_json

VISUAL = {"视频": 30, "互动体验": 25, "效果对比": 20, "原理图表": 15, "可访问入口": 10}
NOISE = re.compile(r"logo|avatar|icon|advert|(?:^|[ /_-])ads?(?:[ /_-]|$)|banner|share[-_ ]?image|og[-_]image|social[-_]card|tracking|pixel\.gif|sponsor|favicon|author-photo|头像|广告|二维码", re.I)
CHART = re.compile(r"architecture|diagram|figure|chart|plot|graph|pipeline|benchmark|accuracy|results?|latency|throughput|流程|架构|示意图|原理|图表|图\s*\d|实验|基准|曲线", re.I)
COMPARE = re.compile(r"before|after|comparison|compare|generated|example|sample|gallery|versus|\bvs\b|output|对比|生成|样例|示例|效果|前后", re.I)
DEMO = re.compile(r"playground|interactive|/demo(?:\b|/)|try (?:it|now|the)|huggingface\.co/spaces/|live demo|在线体验|立即试用|交互演示|体验地址", re.I)
MOVIE = re.compile(r"youtube(?:-nocookie)?\.com/(?:watch|embed|shorts)|youtu\.be/|vimeo\.com/|bilibili\.com/(?:video|player)|\.(?:mp4|webm|mov|m3u8)(?:$|\?)|watch (?:the )?demo|演示视频|观看演示", re.I)


def web_url(value):
    try:
        parts = urlsplit(value)
        return bool(parts.scheme in {"http", "https"} and parts.hostname and parts.username is None
                    and parts.port in (None, 80, 443) and not re.search(r"[\x00-\x20<>\\]", value))
    except (ValueError, TypeError):
        return False


def validate_public(url):
    if not web_url(url):
        raise ValueError("Unsupported link")
    host = urlsplit(url).hostname
    addresses = socket.getaddrinfo(host, None)
    # Some local resolvers synthesize benchmark-range addresses. Permit these
    # only for exact, project-owned public feed destinations, never arbitrary links.
    from .news_pool import FEEDS
    known = {urlsplit(feed[1]).hostname for feed in FEEDS} | {
        "www.theverge.com","techcrunch.com","www.technologyreview.com","blog.github.com",
        "huggingface.co","github.com","news.ycombinator.com","arxiv.org","www.anthropic.com"}
    def allowed(ip):
        return ip.is_global or (host in known and ip in ipaddress.ip_network("198.18.0.0/15"))
    if not addresses or any(not allowed(ipaddress.ip_address(a[4][0])) for a in addresses):
        raise ValueError("Non-public address")


class PublicRedirect(urllib.request.HTTPRedirectHandler):
    max_redirections = 3

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        validate_public(newurl)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def read_page(url):
    validate_public(url)
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), PublicRedirect())
    req = urllib.request.Request(url, headers={"User-Agent": "ai-weekly-video-bot/5.0", "Accept": "text/html"})
    with opener.open(req, timeout=6) as response:
        if response.headers.get_content_type() not in ("text/html", "application/xhtml+xml"):
            raise ValueError("Not HTML")
        stream = gzip.GzipFile(fileobj=response) if response.headers.get("Content-Encoding") == "gzip" else response
        body = stream.read(2_000_000).decode(response.headers.get_content_charset() or "utf-8", "replace")
        return response.geturl(), body


class ArticleParser(HTMLParser):
    """Inspect markup only. Never fetch embedded assets or execute page scripts."""
    void = set("area base br col embed hr img input link meta param source track wbr".split())

    def __init__(self, url):
        super().__init__()
        self.url = url
        self.stack = []
        self.media = []
        self.links = []
        self.anchors = []
        self.text_size = 0
        self.has_article = False

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        marker = " ".join(a.get(k) or "" for k in ("class", "id", "role"))
        ignored = bool(self.stack and self.stack[-1][1]) or tag in {"script","style","noscript","nav","aside","footer","header","head","svg"} or bool(NOISE.search(marker))
        inside = tag in {"article","main"} or bool(self.stack and self.stack[-1][2])
        self.has_article |= inside and not ignored
        if tag not in self.void:
            self.stack.append((tag, ignored, inside))
        if ignored:
            return
        if tag == "a":
            self.anchors.append((len(self.stack), a.get("href") or "", [], inside))
        if tag in ("video", "iframe", "img", "source", "embed"):
            src = a.get("data-src") or a.get("src") or a.get("data-original") or ""
            if tag == "source" and not any(t == "video" for t, _, _ in self.stack):
                return
            if tag == "img" and any(str(a.get(k, "")).isdigit() and int(a[k]) < 90 for k in ("width","height")):
                return
            if src:
                self.media.append((tag, src, " ".join([marker, a.get("alt") or "", a.get("title") or ""]), inside))

    def handle_data(self, data):
        if self.stack and self.stack[-1][1]:
            return
        self.text_size += len(data.strip())
        if self.anchors:
            self.anchors[-1][2].append(data)

    def handle_endtag(self, tag):
        for i in range(len(self.stack)-1, -1, -1):
            if self.stack[i][0] == tag:
                del self.stack[i:]
                while self.anchors and self.anchors[-1][0] > i:
                    _, href, words, inside = self.anchors.pop()
                    self.media.append(("a", href, " ".join(words)[:180], inside))
                break

    def result(self):
        evidence = {}
        for tag, src, caption, inside in self.media:
            if (self.has_article and not inside) or not src or src.startswith(("#","data:","blob:")):
                continue
            try:
                link = urljoin(self.url, src)
            except ValueError:
                continue
            if not web_url(link) or len(link) > 1300:
                continue
            path = urlsplit(link).path
            desc = caption + " " + link.split("?")[0]
            if NOISE.search(desc):
                continue
            kind = None
            if tag == "a":
                self.links.append(link)
            if tag in ("source","video") or (tag in ("iframe","a","embed") and MOVIE.search(desc)):
                kind = "视频"
            elif tag in ("a","iframe") and DEMO.search(desc):
                kind = "互动体验"
            elif tag == "img" and CHART.search(caption + " " + path.rsplit("/",1)[-1]):
                kind = "原理图表"
            elif tag == "img" and COMPARE.search(caption + " " + path.rsplit("/",1)[-1]):
                kind = "效果对比"
            if kind:
                evidence.setdefault(kind, {"type":kind, "page":self.url, "url":link,
                                            "reason":tag + " · " + (" ".join(caption.split())[:95] or path[-65:])})
        if evidence:
            evidence["可访问入口"] = {"type":"可访问入口","page":self.url,"url":self.url,
                                   "reason":"公开正文可访问且含素材入口，未下载媒体"}
        if not evidence and self.text_size < 150:
            raise ValueError("Insufficient public text")
        return {"state":"checked","evidence":list(evidence.values()),"links":list(dict.fromkeys(self.links))[:150]}


def inspect_page(url):
    try:
        final, body = read_page(url)
        if re.search(r"<title[^>]*>\s*(?:Just a moment|Access denied|Sign in|Forbidden|验证码)",body,re.I):
            raise ValueError("Not available")
        parser = ArticleParser(final)
        parser.feed(body)
        parser.close()
        return parser.result()
    except Exception as exc:
        return {"state":"failed","reason":error_name(exc),"evidence":[],"links":[]}


def inspect_events(events, limit=30):
    queue = events[:24] + sorted(events[24:], key=lambda e:(not e["domestic"],not e["hint"]))
    urls = list(dict.fromkeys(e["url"] for e in queue))[:min(30,max(0,limit))]
    with ThreadPoolExecutor(5) as workers:
        return dict(zip(urls,workers.map(inspect_page,urls)))


def visual_result(pages):
    valid = [page for page in pages if page["state"] == "checked"]
    signals = {s["type"]:s for page in valid for s in page["evidence"]}
    return {"visual":sum(VISUAL[k] for k in signals) if valid else None, "evidence":list(signals.values()),
            "visual_state":"已检查" if valid else "待核实",
            "checks":[{k:v for k,v in p.items() if k not in {"links","evidence"}} for p in pages]}


def observe(event):
    metrics = {}
    for item in event["sources"]:
        for name in ("stars","points","comments","upvotes"):
            value = item.get(name)
            if isinstance(value,(int,float)) and value >= 0:
                obj = item.get("hn_id") or item["norm_url"]
                metrics[name + "|" + str(obj)] = value
    return metrics


def compare_heat(events, snapshots, now):
    """Take the most recent comparable value for each identity, not a global last-run count."""
    recent = {}
    for snap in sorted(snapshots, key=lambda s:s["at"]):
        when = timestamp(snap["at"])
        if when and dt.timedelta(0) < now - when <= dt.timedelta(days=30):
            for key,value in snap["values"].items():
                recent[key] = (when, value)
    values, by_type = {}, {}
    for event in events:
        changes = []
        current = observe(event)
        publishers = sorted({r["source"] for r in event["sources"]
                             if r["kind"] in {"news","official","media","zh_media","blog"}})
        if publishers:
            for key in event["keys"]:
                current["reports|" + key] = publishers
        values.update(current)
        best_report = None
        for key,value in current.items():
            if key not in recent:
                continue
            when,old = recent[key]
            name = key.partition("|")[0]
            interval = (now-when).total_seconds()
            delta = len(set(value)-set(old)) if name == "reports" else value-old
            change = {"metric":name, "delta":delta, "days":round(interval/86400,5),
                      "per_day":round(delta*86400/interval,3), "since":when.isoformat()}
            if name == "reports":
                if best_report is None or when.isoformat() > best_report["since"]:
                    best_report = change
            else:
                changes.append(change)
        if best_report:
            changes.append(best_report)
        event["changes"] = changes
        for row in changes:
            by_type.setdefault(row["metric"],[]).append(row["per_day"])
    for event in events:
        scores = []
        for ch in event["changes"]:
            speeds = by_type[ch["metric"]]
            v = ch["per_day"]
            scores.append(100*sum(x <= v for x in speeds)/len(speeds) if v > 0 else (50 if v==0 else 0))
        event["heat"] = round(max(scores),1) if scores else None
        event["rising"] = any(c["delta"]>0 for c in event["changes"])
    return {"at":now.isoformat(),"values":values}


def record_heat(events, folder: Path, now, save):
    folder.mkdir(parents=True,exist_ok=True)
    file = folder / "observations.json"
    with run_lock(folder):
        history = read_json(file) if file.exists() else []
        keep = [s for s in history if timestamp(s["at"]) >= now-dt.timedelta(days=30)]
        snap = compare_heat(events,keep,now)
        save()
        if events:
            atomic_write_json(file,[s for s in keep if s["at"] != snap["at"]] + [snap])
