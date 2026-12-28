"""Build a portable, local-only event index and render it without fetching on rebuild."""
from __future__ import annotations
import json
import re
from pathlib import Path
from .news_pool import timestamp, LABELS
from .news_events import group_events, rank_events
from .news_signals import inspect_events, record_heat, web_url
from .paths import read_json, atomic_write_text, atomic_write_json, sha256_json


def event_index(raw, run_id, state=None):
    now = timestamp(raw["fetched_at"])
    hours = raw["hours"]
    rows = raw["articles"]
    initial = group_events(rows)
    pages = inspect_events(initial) if state is not None else {}
    events = group_events(rows,pages) if pages else initial
    data = {"version":5,"run_id":run_id,"fetched_at":raw["fetched_at"],"hours":hours,
            "article_count":len(rows),"page_count":len(pages),
            "checked":sum(p["state"]=="checked" for p in pages.values()),
            "sources_status":raw.get("sources_status",{}),"labels":LABELS}
    def finish():
        data["events"] = rank_events(events,now,hours)
        data["edition"] = sha256_json([[e["id"],e["keys"]] for e in events])[:10]
    if state is None:
        for event in events:
            event.update(heat=None,rising=False,changes=[])
        finish()
    else:
        record_heat(events,state,now,finish)
    return data


def markdown(data, guides):
    rows = ["# AI 选题清单 · "+data["run_id"],"",
            f"{data['article_count']} 条线索，{len(data['events'])} 个事件。按 E 编号选择，写稿前需核实原文。",
            f"截至 {data['fetched_at'][:16].replace('T', ' ')} UTC，近 {data['hours']} 小时。"
            f"检查 {data['page_count']} 页，成功 {data['checked']} 页。未检查和检查失败的画面均待核实。",""]
    def esc(text):
        return re.sub(r"([\\|*_\[\]<>\x60])",r"\\\1"," ".join(text.split()))
    for section,flag in (("优先推荐",True),("更多事件",False)):
        rows += ["## "+section,"","|编号|选题|综合|画面|热度|报道与原文|","|---|---|---:|---|---|---|"]
        for e in data["events"]:
            if e["recommended"] != flag:
                continue
            title = guides.get(e["id"],{}).get("title") or e["title"]
            visual = e["visual"] if e["visual"] is not None else "待核实"
            heat = "暂无基线" if e["heat"] is None else ("上升" if e["rising"] else "未上升")
            sources = " · ".join("[{}](<{}>)".format(esc(r["source"]),r["url"].replace("|","%7C"))
                               for s in e["sources"] for r in [s, *s.get("mentions", [])] if web_url(r["url"]))
            rows.append(f"|{e['id']}|{esc(title)}|{e['score']}|{visual}|{heat}|{sources}|")
        rows.append("")
    issues = [f"- {esc(k)} · {esc(v)}" for k,v in data.get("sources_status",{}).items()
              if v.startswith(("error", "partial"))]
    if issues:
        rows += ["## 抓取不完整的来源", "", *issues, ""]
    return "\n".join(rows)


def missing_guides(data, notes):
    return [e["id"] for e in data["events"] if (e["recommended"] or e["domestic"]) and e["id"] not in notes]


def render(folder: Path, data, guide=None):
    if guide is None:
        guide = {}
    if not isinstance(guide, dict):
        raise ValueError("导读必须是 JSON 对象")
    if guide and (guide.get("run_id"),guide.get("edition")) != (data["run_id"],data["edition"]):
        raise ValueError("导读与本期事件编号不匹配")
    notes = guide.get("events",{})
    if not isinstance(notes,dict) or set(notes)-{e["id"] for e in data["events"]}:
        raise ValueError("Unknown guide IDs")
    for note in notes.values():
        if not isinstance(note,dict) or not all(isinstance(note.get(k),str) and note[k].strip() for k in ("title","angle","shot")):
            raise ValueError("Guide requires title, angle and shot")
    template = Path(__file__).with_name("news_board.html").read_text(encoding="utf8")
    payload = json.dumps({**data,"guides":notes},ensure_ascii=False).replace("<",r"\u003c").replace(">",r"\u003e").replace("&",r"\u0026")
    atomic_write_text(folder/"news_board.html",template.replace("%%DATA%%",payload))
    atomic_write_text(folder/"news_candidates.md",markdown(data,notes))
    return missing_guides(data, notes)


def intake(folder, run_id, state):
    data = event_index(read_json(folder/"raw_pulse.json"),run_id,state)
    atomic_write_json(folder/"news_events.json",data)
    guide_path = folder/"news_guide.json"
    if not guide_path.exists():
        atomic_write_json(guide_path,{"run_id":run_id,"edition":data["edition"],"events":{}})
    notes = read_json(guide_path)
    if notes.get("edition") != data["edition"]:
        notes = {}
    render(folder,data,notes)
    return data


def rebuild(folder):
    path = folder/"news_events.json"
    if not path.exists():
        raise ValueError("该旧运行没有事件快照，请继续使用原文章编号。")
    guide = folder/"news_guide.json"
    return render(folder,read_json(path),read_json(guide) if guide.exists() else {})
