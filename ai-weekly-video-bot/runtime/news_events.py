"""Conservative event grouping, domestic model tracking and editorial ranking."""
from __future__ import annotations

import re
import unicodedata
from difflib import SequenceMatcher
from urllib.parse import urlsplit

from .news_pool import timestamp, LABELS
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
           "Anthropic":r"anthropic|claude|sonnet|opus","Meta":r"\bmeta\b|llama","Mistral":r"mistral"}
ACTIONS = [
    ("降价",r"降价|费用下调|price cut|cheaper"),
    ("实测",r"实测|测评|评测|review\b|hands.on|benchmark"),
    ("开源",r"开源了?|open[- ]sourc(?:es|ed|ing)|open weights"),
    ("升级",r"升级|更新|upgrad|update[sd]?|新版本"),
    ("上线",r"上线|上线公测|正式开放|rolls? out|now available"),
    ("发布",r"发布|推出|首发|官宣|introduc|releas|launch|unveil|announc"),
    ("演示",r"展示|演示|demo\b|showcase"),
]
V_HINT = re.compile(r"视频|动画|图片|图像|3d|实测|对比|演示|video|animation|demo|playground|sample|comparison|diagram|robot|image|benchmark",re.I)
AUTHORS = {"openai.com","deepmind.google","blog.google","research.google","api-docs.deepseek.com",
           "qwen.ai","qwenlm.github.io","anthropic.com","seed.bytedance.com","github.blog",
           "moonshot.ai","z.ai","minimax.io","klingai.com","hunyuan.tencent.com"}


def clean(s):
    return re.sub(r"[\u200b-\u200f\u2060\ufeff]", "", unicodedata.normalize("NFKC",s)).casefold().replace("‑","-")


def identify(row):
    title = clean(row["title"])
    summary = clean(row.get("summary") or "")[:240]
    path = urlsplit(row["url"]).path.casefold().strip("/")
    host = urlsplit(row["url"]).hostname or ""
    names = [v for v,p in VENDORS.items() if re.search(p,title,re.I)]
    if row["kind"] == "official" and not names:
        names = [v for v,p in VENDORS.items() if re.search(p,row["source"],re.I)]
    action = next((a for a,p in ACTIONS if re.search(p,title,re.I)),"讨论")
    if row.get("release"):
        action = "升级"
    if row["kind"]=="activity":
        action = "推送"
    versions = set(re.findall(r"(?<!\d)\d{1,2}(?:\.\d+){1,3}(?!\d)", title))
    versions.update(re.findall(r"(?:qwen|deepseek|glm|gpt|gemini|claude|kimi|ernie|hunyuan|ling|kling|v)[ -]?[vrk]?(\d{1,2})(?![\d.])", title))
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
    return {"title":title,"summary":summary,"names":names,"action":action,"versions":versions,"ids":ids,
            "terms":terms,"domestic":domestic, "key":clean(row["norm_url"]).rstrip("/")}


def conflict(a,b):
    if a["versions"] and b["versions"] and a["versions"] != b["versions"]:
        return True
    if a["names"] and b["names"] and not set(a["names"]).intersection(b["names"]):
        return True
    return a["action"] != b["action"] and "讨论" not in (a["action"],b["action"])


def similar(a,b):
    if conflict(a,b):
        return 0
    for x,y in ((a,b),(b,a)):
        if x["key"] in y["refs"]:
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
    return int(len(common)>=2 or (same_vendor and (ratio>=0.45 or len(common)>1)))


def group_events(rows, pages=None):
    pages = pages or {}
    features = [identify(row) for row in rows]
    for row,f in zip(rows,features):
        f["refs"] = {clean(link).split("#")[0].split("?")[0].replace("://www.","://").rstrip("/")
                     for link in pages.get(row["url"],{}).get("links",[]) if web_url(link)
                     and (urlsplit(link).hostname or "").removeprefix("www.") in AUTHORS
                     and len(urlsplit(link).path.strip("/"))>9}
    groups, pairs = [], {}
    for i,f in enumerate(features):
        for j in range(i):
            if abs(timestamp(rows[i]["published_at"])-timestamp(rows[j]["published_at"])).days <= 7:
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
    china = [e for e in ordered if e["focus"]][:4]
    top = list(china)
    for e in ordered:
        if len(top)>=24:
            break
        if e not in top:
            top.append(e)
    ids = {e["id"] for e in top}
    for e in events:
        e["recommended"] = e["id"] in ids
        e["high_visual"] = (e["visual"] or 0)>=35
    return sorted(ordered,key=lambda x:not x["recommended"])
