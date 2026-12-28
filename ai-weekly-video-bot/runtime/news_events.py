"""Conservative event grouping, domestic model tracking and editorial ranking."""
from __future__ import annotations

import re
import unicodedata
from collections import Counter
from difflib import SequenceMatcher
from urllib.parse import urlsplit

from .news_pool import normalize_url, timestamp
from .news_signals import visual_result, web_url

CHINA = {
    "深度求索":r"deepseek|深度求索",
    "阿里":r"通义千问|千问|qwen|通义万相|万相|wan2\.",
    "智谱":r"智谱(?:清言)?|(?<![a-z])glm(?![a-z])|zhipu|z\.ai\b",
    "字节跳动":r"豆包|doubao|字节(?:跳动)?.{0,6}seed|seed(?:ance|ream|[-\s]?\d)|即梦|bytedance.{0,5}seed",
    "快手":r"可灵|(?<![a-z])kling(?![a-z])",
    "月之暗面":r"月之暗面|(?<![a-z])kimi(?![a-z])|moonshotai",
    "MiniMax":r"minimax|海螺(?:ai|视频|模型)|hailuo",
    "腾讯":r"混元|hunyuan|(?<![a-z])hy[- ]?\d+\.\d+",
    "百度":r"文心|(?<![a-z])ernie(?![a-z])",
    "蚂蚁":r"百灵|(?<![a-z])ling(?=[- ]?\d|[- ](?:flash|plus|model))",
}
VENDORS = {**CHINA,"OpenAI":r"openai|chatgpt|gpt[-\d ]","Google":r"deepmind|google|谷歌|gemini",
           "Anthropic":r"anthropic|claude|(?:sonnet|opus)(?=[- ]?\d)","Meta":r"\bmeta\b|llama","Mistral":r"mistral"}
ACTIONS = [
    ("降价",r"降价|费用下调|price cut|cheaper"),
    ("实测",r"实测|测评|评测|review\b|hands.on|benchmark"),
    ("开源",r"开源了?|open[- ]sourc(?:es|ed|ing)|open weights"),
    ("升级",r"升级|更新|upgrad|update[sd]?|新版本"),
    ("上线",r"上线|正式开放|开放.{0,10}(?:api|接口)|rolls? out|now available"),
    ("发布",r"发布|推出|首发|官宣|introduc|releas|launch|unveil|announc"),
    ("演示",r"展示|演示|demo\b|showcase"),
]
V_HINT = re.compile(r"视频|动画|图片|图像|3d|实测|对比|演示|video|animation|demo|playground|sample|comparison|diagram|robot|image|benchmark",re.I)
AUTHORS = {"openai.com","deepmind.google","blog.google","research.google","api-docs.deepseek.com",
           "qwen.ai","qwenlm.github.io","anthropic.com","seed.bytedance.com","github.blog",
           "moonshot.ai","kimi.ai","platform.kimi.ai","z.ai","minimax.io","klingai.com","hunyuan.tencent.com"}
REPORT_KINDS = {"media", "zh_media", "news", "discussion", "kol"}
VERSION = re.compile(r"(?<![\d.])(\d{1,2}(?:\.\d+){1,3})(?!\d|\.\d|\s*(?:[%倍万元亿]|[kmbtx]\b|gb\b))")
GENERATION = re.compile(
    r"(?:qwen|deepseek|glm|gpt|gemini|claude|kimi|ernie|hunyuan|ling|kling|seedance|"
    r"千问|混元|可灵|豆包|(?<![a-z])v)[ -]?[vrk]?(\d{1,2})(?![\d.]|[bmk]\b)")
VARIANT = re.compile(r"(?<![a-z])(?:flash|pro|max|mini|plus|ultra|turbo|lite|coder|vl|sonnet|opus|haiku)(?![a-z])")
API_FEATURES = (
    r"image search|search (?:for )?images|以图搜图|图片搜索|图像检索|搜图",
    r"image generation|图像生成|图片生成|文生图",
    r"video generation|视频生成|文生视频",
    r"speech.to.text|audio transcription|语音转写|语音转文字",
    r"text.to.speech|speech synthesis|语音合成|文字转语音",
    r"batch inference|批量推理",
)


def clean(s):
    text = unicodedata.normalize("NFKC",s).casefold()
    return re.sub(r"[\u200b-\u200f\u2060\ufeff]", "", re.sub(r"[‐‑–—]", "-", text))


def identify(row):
    title = clean(row["title"])
    summary = clean(row.get("summary") or "")[:240]
    path = urlsplit(row["url"]).path.casefold().strip("/")
    host = urlsplit(row["url"]).hostname or ""
    names = [v for v,p in VENDORS.items() if re.search(p,title,re.I)]
    if row["kind"] == "official" and not names:
        names = [v for v,p in VENDORS.items() if re.search(p,row["source"],re.I)]
    action = next((a for a,p in ACTIONS if re.search(p,title,re.I)),"讨论")
    api = set()
    if re.search(r"(?<![a-z])api(?![a-z])|接口", title):
        api = {pattern for pattern in API_FEATURES if re.search(pattern, title)}
    if api and action == "讨论" and re.search(r"now supports?|新增支持|现已支持", title):
        action = "上线"
    if row.get("release") and action != "上线":
        action = "升级"
    if row["kind"]=="activity":
        action = "推送"
    versions = set(VERSION.findall(title)) | set(GENERATION.findall(title))
    ids = set()
    paper = re.search(r"(?:arxiv\.org/(?:abs|pdf)|huggingface\.co/papers)/(\d{4}\.\d+)",row["url"])
    if paper:
        ids.add("paper:"+paper[1])
    if host=="github.com" and len(path.split("/"))>=2:
        ids.add("repo:" + "/".join(path.split("/")[:2]).removesuffix(".git"))
    terms = set(re.findall(r"[a-z][a-z0-9_-]{3,}", title)) - {"with","from","this","that","news","model","models","open","release","launch","introducing","using","source","will","flash"}
    domestic = [v for v in names if v in CHINA]
    if len(domestic)>2 or re.search(r"支持.{0,10}(?:接入|切换)|supports? (?:multiple|over)|兼容多", title):
        domestic = []
    if row["kind"] in {"opensource", "activity", "discussion"}:
        # Mentions in compatibility lists or baseline comparisons are not the subject.
        subject = re.split(r"\bsupports?\b|\bcompatible with\b|\bcompetitive with\b|兼容|支持接入", title, 1)[0]
        domestic = [v for v in domestic if re.search(CHINA[v], subject)]
    return {"title":title,"summary":summary,"names":names,"action":action,"versions":versions,"ids":ids,
            "terms":terms,"domestic":domestic, "key":normalize_url(row["norm_url"]),
            "variants":set(VARIANT.findall(title)), "report":row["kind"] in REPORT_KINDS,
            "kind":row["kind"], "api":api, "at":timestamp(row["published_at"])}


def conflict(a,b):
    if a["versions"] and b["versions"] and a["versions"] != b["versions"]:
        return True
    if a["variants"] and b["variants"] and a["variants"].isdisjoint(b["variants"]):
        return True
    if a["names"] and b["names"] and not set(a["names"]).intersection(b["names"]):
        return True
    return a["action"] != b["action"] and "讨论" not in (a["action"],b["action"])


def similar(a,b):
    if conflict(a,b):
        return 0
    # Bilingual notices can describe the same API launch without sharing a headline.
    if (len(a["api"]) == 1 and a["api"] == b["api"] and len(a["names"]) == 1 and a["names"] == b["names"]
            and a["action"] == b["action"] and a["action"] in {"上线", "发布"}
            and "official" in {a["kind"], b["kind"]} and {a["kind"], b["kind"]} & {"zh_media","media","news"}
            and abs((a["at"] - b["at"]).total_seconds()) <= 48 * 3600):
        return 2
    for x,y in ((a,b),(b,a)):
        if y["report"] and x["key"] in y["refs"]:
            return 2
        if len(x["title"])>=14 and x["title"] in y["summary"] and re.search(r"《|[“\"]|题为|titled", y["summary"]):
            return 2
    if a["ids"] & b["ids"]:
        if any(k.startswith("paper:") for k in a["ids"] & b["ids"]):
            return 2
        if a["action"]==b["action"] and (a["versions"] or "show hn" in a["title"]+b["title"]):
            return 2
        return 1
    common = a["terms"] & b["terms"]
    same_vendor = bool(set(a["names"]) & set(b["names"]))
    if not same_vendor and len(common)<2:
        return 0
    ratio = SequenceMatcher(None,a["title"],b["title"]).ratio()
    if a["action"]==b["action"] and ratio>=0.82 and (len(common)>=3 or (same_vendor and a["versions"] and b["versions"])):
        return 2
    same_version = same_vendor and a["versions"] and a["versions"] == b["versions"]
    return int(bool(len(common)>=2 or same_version or (same_vendor and ratio>=0.55)))


def article_refs(page):
    """Match the exact linked article, keeping query IDs and dated changelog anchors."""
    if page.get("state") != "checked":
        return set()
    refs = set()
    for link in page.get("links", []):
        if not web_url(link):
            continue
        parts = urlsplit(link)
        if parts.hostname.removeprefix("www.") not in AUTHORS:
            continue
        key = normalize_url(link)
        if len(parts.path.strip("/").split("/")) >= 2 or "#" in key or parts.query:
            refs.add(key)
    return refs


def group_events(rows, pages=None):
    pages = pages or {}
    features = [identify(row) for row in rows]
    for row,f in zip(rows,features):
        f["refs"] = article_refs(pages.get(row["url"], {}))
    groups, pairs = [], {}
    for i,f in enumerate(features):
        for j in range(i):
            if abs((f["at"]-features[j]["at"]).total_seconds()) <= 7 * 86400:
                link = similar(f,features[j])
                if link:
                    pairs[j,i] = link
        for group in groups:
            if any(pairs.get((j,i))==2 for j in group) and all(not conflict(f,features[j]) for j in group):
                group.append(i)
                break
        else:
            groups.append([i])
    events, mapping = [], {}
    for indexes in groups:
        source_rows = sorted([rows[i] for i in indexes],key=lambda r:(
            r["kind"] not in {"official","paper","opensource","blog"},r["kind"]=="discussion",r["selection_rank"]))
        primary = source_rows[0]
        parts = [features[i] for i in indexes]
        event_id = f"E{len(events)+1:03d}"
        for i in indexes:
            mapping[i] = event_id
        action = next((f["action"] for f in parts if f["action"]!="讨论"),"讨论")
        domestic = sorted({v for f in parts for v in f["domestic"]})
        signals = [dict(pages[x["url"]],page=x["url"]) for x in source_rows if x["url"] in pages]
        event = {"id":event_id,"title":primary["title"],"url":primary["url"],"kind":primary["kind"],
            "published_at":primary["published_at"],"sources":source_rows,"keys":[f["key"] for f in parts],
            "vendors":sorted({v for f in parts for v in f["names"]}),"domestic":domestic,
            "action":action,"versions":sorted({v for f in parts for v in f["versions"]}),
            "focus":bool(domestic and action not in ("讨论","推送")),"related":[],
            "hint":bool(any(V_HINT.search(f["title"]+" "+f["summary"]) for f in parts)),
            **visual_result(signals)}
        events.append(event)
    for i,j in pairs:
        for x,y in ((i,j),(j,i)):
            rel = events[int(mapping[x][1:])-1]["related"]
            if mapping[x]!=mapping[y] and mapping[y] not in rel:
                rel.append(mapping[y])
    return events


def rank_events(events,now,hours):
    for e in events:
        priority = max(min(100,max(0,float(r.get("importance_score") or 0))) for r in e["sources"])
        priority += {"official":8,"activity":-28,"discussion":-7}.get(e["kind"],0)
        priority += min(6,3*(len({r["source"] for r in e["sources"]})-1))
        age = (now-timestamp(e["published_at"])).total_seconds()/3600
        e["importance"] = min(100,max(0,priority))
        e["freshness"] = round(max(0,min(100,100*(1-age/hours))),1)
        scores = [(e[k],w) for k,w in (("importance",50),("visual",25),("heat",15),("freshness",10)) if e.get(k)!=None]
        e["score"] = round(sum(v*w for v,w in scores)/sum(w for _,w in scores),1)
    ordered = sorted(events,key=lambda x:-x["score"])
    # Diversify membership without changing the comparable score displayed on each card.
    reserved = [e["id"] for e in ordered if e["focus"]][:4]
    ids = set()
    top = []
    def publisher(e):
        return e["sources"][0]["source"].casefold()
    counts, kinds = Counter(), Counter()
    def priority(e):
        return e["score"] - 6 * counts[publisher(e)] - 2 * kinds[e["kind"]]
    while len(ids) < min(24, len(ordered)):
        remaining = set(reserved) - ids
        eligible = (e for e in ordered if e["id"] not in ids)
        if len(remaining) == 24 - len(ids):
            eligible = (e for e in ordered if e["id"] in remaining)
        pick = max(eligible, key=priority)
        ids.add(pick["id"])
        top.append(pick)
        counts[publisher(pick)] += 1
        kinds[pick["kind"]] += 1
    for e in events:
        e["recommended"] = e["id"] in ids
        e["high_visual"] = (e["visual"] or 0)>=35
    return top + [e for e in ordered if not e["recommended"]]
