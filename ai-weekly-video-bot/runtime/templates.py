"""Mode DAG templates for the video orchestrator."""
from __future__ import annotations

from typing import Any


TEMPLATE_VERSION = "4.0"

KNOWN_PLATFORM_TARGETS = {
    "douyin": "douyin_main",
    "youtube": "youtube_main",
    "xiaohongshu": "xiaohongshu_main",
}

STAGE_INSTRUCTIONS = {
    "weekly": "references/stages/weekly.md",
    "github": "references/stages/github.md",
    "deep": "references/stages/deep.md",
    "publish": "references/stages/publish.md",
}


def _stage(
    stage_id: str,
    title: str,
    kind: str,
    *,
    run: str | None = None,
    outputs: list[str] | None = None,
    instructions: str | None = None,
    auto_completable: bool = False,
    optional: bool = False,
) -> dict[str, Any]:
    return {
        "id": stage_id,
        "title": title,
        "kind": kind,
        "run": run,
        "outputs": outputs or [],
        "instructions": instructions,
        "auto_completable": auto_completable,
        "optional": optional,
    }


def _publish_stages(targets: list[str]) -> list[dict[str, Any]]:
    if not targets:
        return []
    return [
        _stage(
            "publish_copy",
            "平台化文案与发布包",
            "agent",
            outputs=["publish_copy.json", "publish_bundle/publish.json"],
            instructions=STAGE_INSTRUCTIONS["publish"],
        ),
        _stage(
            "publish_review",
            "发布前审核",
            "human",
            outputs=[],
            instructions=STAGE_INSTRUCTIONS["publish"],
            auto_completable=False,
        ),
    ]


def _chain(stages: list[dict[str, Any]]) -> list[dict[str, Any]]:
    previous: str | None = None
    for stage in stages:
        stage["depends_on"] = [previous] if previous else []
        previous = stage["id"]
    return stages


def weekly_stages(targets: list[str]) -> list[dict[str, Any]]:
    stages = [
        _stage("intake", "抓取本周 AI 资讯", "command", run="fetch_weekly", outputs=["raw_pulse.json", "news_events.json"]),
        _stage(
            "story",
            "精选条目与原文核实",
            "agent",
            outputs=["sources.md"],
            instructions=STAGE_INSTRUCTIONS["weekly"],
        ),
        _stage(
            "script",
            "写口播稿",
            "agent",
            outputs=["script.md", "script_plain.txt"],
            instructions=STAGE_INSTRUCTIONS["weekly"],
        ),
        _stage(
            "script_review",
            "口播稿确认",
            "human",
            auto_completable=True,
            instructions=STAGE_INSTRUCTIONS["weekly"],
        ),
        _stage(
            "voice",
            "配音与字级时间戳",
            "command",
            run="tts",
            outputs=["voiceover.wav", "timestamps.json", "timing.json", "subtitles.srt"],
        ),
        _stage(
            "assets",
            "网页切片、DOM 抠图与 B-roll",
            "agent",
            outputs=["assets_manifest.json"],
            instructions=STAGE_INSTRUCTIONS["weekly"],
        ),
        _stage(
            "prep_review",
            "预备阶段审阅",
            "human",
            auto_completable=True,
            instructions=STAGE_INSTRUCTIONS["weekly"],
        ),
        _stage(
            "build",
            "实现 Remotion 镜头",
            "agent",
            outputs=["build_manifest.json"],
            instructions=STAGE_INSTRUCTIONS["weekly"],
        ),
        _stage(
            "gates",
            "电影工艺门禁",
            "command",
            run="gates",
            outputs=["qa/gates.json"],
            instructions=STAGE_INSTRUCTIONS["weekly"],
        ),
        _stage(
            "render",
            "Delta 渲染有声初版",
            "agent",
            outputs=["talkcraft-proj/remotion/out/raw_render.mp4"],
            instructions=STAGE_INSTRUCTIONS["weekly"],
        ),
        _stage(
            "mix",
            "BGM 自动闪避与响度归一",
            "command",
            run="mix",
            outputs=["weekly_ai.mp4", "weekly_ai_nobgm.mp4"],
        ),
        _stage(
            "package",
            "组装发布交接包",
            "command",
            run="package",
            outputs=["publish_bundle/publish.json", "publish_bundle/brief.md"],
        ),
        *_publish_stages(targets),
    ]
    return _chain(stages)


def github_stages(targets: list[str]) -> list[dict[str, Any]]:
    stages = [
        _stage("intake", "抓取本周 GitHub 高星仓库", "command", run="fetch_github", outputs=["github_candidates.json"]),
        _stage(
            "select",
            "选择仓库与成片形态",
            "agent",
            outputs=["selection.md"],
            instructions=STAGE_INSTRUCTIONS["github"],
        ),
        _stage(
            "beats",
            "分析 BGM 节拍网格",
            "command",
            run="beats",
            outputs=["github-promo/src/beatsGrid.ts", "github-promo/src/beat_grid.json"],
        ),
        _stage(
            "assets",
            "仓库切片、DOM 抠图与图标",
            "agent",
            outputs=["assets_manifest.json"],
            instructions=STAGE_INSTRUCTIONS["github"],
        ),
        _stage(
            "build",
            "实现黄金 6 镜",
            "agent",
            outputs=["build_manifest.json"],
            instructions=STAGE_INSTRUCTIONS["github"],
        ),
        _stage(
            "gates",
            "Shotcraft 门禁",
            "command",
            run="gates",
            outputs=["qa/gates.json"],
            instructions=STAGE_INSTRUCTIONS["github"],
        ),
        _stage(
            "render",
            "渲染带 BGM 与无 BGM 双版",
            "agent",
            outputs=["github_spotlight.mp4", "github_spotlight_nobgm.mp4"],
            instructions=STAGE_INSTRUCTIONS["github"],
        ),
        _stage(
            "package",
            "组装发布交接包",
            "command",
            run="package",
            outputs=["publish_bundle/publish.json", "publish_bundle/brief.md"],
        ),
        *_publish_stages(targets),
    ]
    return _chain(stages)


def deep_stages(targets: list[str]) -> list[dict[str, Any]]:
    stages = [
        _stage("intake", "抓取本周资讯线索", "command", run="fetch_weekly", outputs=["raw_pulse.json", "news_events.json"]),
        _stage(
            "topic",
            "确定深度主题与一手信源",
            "agent",
            outputs=["deep_topic.md"],
            instructions=STAGE_INSTRUCTIONS["deep"],
        ),
        _stage(
            "build",
            "实现科普片",
            "agent",
            outputs=["build_manifest.json"],
            instructions=STAGE_INSTRUCTIONS["deep"],
        ),
        _stage(
            "render",
            "渲染深度科普片",
            "agent",
            outputs=["deep_explainer.mp4"],
            instructions=STAGE_INSTRUCTIONS["deep"],
        ),
        _stage(
            "qc",
            "独立审片",
            "agent",
            outputs=["qa/deep_review.md"],
            instructions=STAGE_INSTRUCTIONS["deep"],
        ),
        _stage(
            "package",
            "组装发布交接包",
            "command",
            run="package",
            outputs=["publish_bundle/publish.json", "publish_bundle/brief.md"],
        ),
        *_publish_stages(targets),
    ]
    return _chain(stages)


def build_stages(mode: str, targets: list[str] | None = None) -> list[dict[str, Any]]:
    targets = targets or []
    if mode == "weekly":
        return weekly_stages(targets)
    if mode == "github":
        return github_stages(targets)
    if mode == "deep":
        return deep_stages(targets)
    raise ValueError(f"Unsupported mode: {mode}")


def stage_map(stages: list[dict[str, Any]]) -> dict[str, dict[str, Any]]:
    return {stage["id"]: stage for stage in stages}


def normalize_targets(targets: list[str] | tuple[str, ...] | None) -> list[str]:
    """Normalize bare platform names and 'all' to stable logical target IDs."""
    out: list[str] = []
    for raw in targets or []:
        for item in str(raw).split(","):
            token = item.strip()
            if not token:
                continue
            if token in ("all", "*"):
                for tid in KNOWN_PLATFORM_TARGETS.values():
                    if tid not in out:
                        out.append(tid)
                continue
            token = KNOWN_PLATFORM_TARGETS.get(token, token)
            if token not in out:
                out.append(token)
    return out
