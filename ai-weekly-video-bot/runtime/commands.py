"""Deterministic command handlers and artifact validators for stage execution."""
from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path
from typing import Any

from .paths import SKILL_ROOT, WORKSPACE_ROOT, safe_relative_to, utc_now
from .manifest import collect_artifacts, describe_artifact


class StageExecutionError(RuntimeError):
    def __init__(self, message: str, *, log_path: str | None = None, exit_code: int | None = None):
        super().__init__(message)
        self.log_path = log_path
        self.exit_code = exit_code


def _script_path(name: str) -> Path:
    return SKILL_ROOT / "scripts" / name


def _run_logged(
    stage_id: str,
    run_dir: Path,
    argv: list[str],
    *,
    timeout: int,
    cwd: Path | None = None,
) -> Path:
    logs_dir = run_dir / "logs"
    logs_dir.mkdir(parents=True, exist_ok=True)
    stamp = utc_now().replace(":", "").replace("-", "")
    log_path = logs_dir / f"{stage_id}-{stamp}.log"
    header = "$ " + " ".join(f'"{a}"' if " " in a else a for a in argv) + "\n\n"
    try:
        proc = subprocess.run(
            argv,
            cwd=str(cwd or WORKSPACE_ROOT),
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=timeout,
            check=False,
        )
    except subprocess.TimeoutExpired as exc:
        out = ((exc.stdout or "") if isinstance(exc.stdout, str) else (exc.stdout or b"").decode("utf-8", "replace"))
        err = ((exc.stderr or "") if isinstance(exc.stderr, str) else (exc.stderr or b"").decode("utf-8", "replace"))
        log_path.write_text(header + out + "\n[STDERR]\n" + err + f"\n[TIMEOUT after {timeout}s]\n", encoding="utf-8")
        raise StageExecutionError(f"Stage {stage_id} timed out after {timeout}s", log_path=str(log_path)) from exc
    except OSError as exc:
        log_path.write_text(header + f"[OSERROR] {exc}\n", encoding="utf-8")
        raise StageExecutionError(f"Failed to start stage {stage_id}: {exc}", log_path=str(log_path)) from exc
    body = header + (proc.stdout or "") + ("\n[STDERR]\n" + proc.stderr if proc.stderr else "")
    log_path.write_text(body + f"\n[exit code: {proc.returncode}]\n", encoding="utf-8")
    if proc.returncode != 0:
        tail = "\n".join((proc.stderr or proc.stdout or "").strip().splitlines()[-8:])
        raise StageExecutionError(
            f"Stage {stage_id} command failed with exit code {proc.returncode}: {tail}",
            log_path=str(log_path),
            exit_code=proc.returncode,
        )
    return log_path


def _require_file(path: Path, label: str) -> Path:
    if not path.is_file() or path.stat().st_size == 0:
        raise StageExecutionError(f"Expected {label} at {path}")
    return path


def _paths(run_dir: Path, rels: list[str]) -> list[Path]:
    return [_require_file(run_dir / rel, rel) for rel in rels]


def _handle_fetch_weekly(run: dict[str, Any], run_dir: Path, stage: dict[str, Any]) -> tuple[list[Path], str]:
    out = run_dir / "raw_pulse.json"
    argv = [
        sys.executable, str(_script_path("fetch_news.py")),
        "--mode", "weekly",
        "--hours", str(run["inputs"].get("hours", 168)),
        "--history", str(WORKSPACE_ROOT / "output" / "state" / "history.json"),
        "--with-fallbacks",
        "--candidates-out", str(run_dir / "news_candidates.md"),
        "--out", str(out),
    ]
    if run["inputs"].get("public_only"):
        argv.append("--public-only")
    log = _run_logged("intake", run_dir, argv, timeout=420)
    if "news_events.json" in stage["outputs"]:
        from .news_board import intake
        data = intake(run_dir, run["run_id"], WORKSPACE_ROOT / "output" / "state" / "news_metrics")
        # The board, guide and markdown are rebuildable views, separate from immutable intake evidence.
        _paths(run_dir, ["news_candidates.md", "news_guide.json", "news_board.html"])
        return _paths(run_dir, ["raw_pulse.json", "news_events.json"]), f"events={len(data['events'])} log={safe_relative_to(log, run_dir)}"
    return _paths(run_dir, ["raw_pulse.json", "news_candidates.md"]), f"log={safe_relative_to(log, run_dir)}"


def _handle_fetch_github(run: dict[str, Any], run_dir: Path, stage: dict[str, Any]) -> tuple[list[Path], str]:
    out = run_dir / "github_candidates.json"
    argv = [
        sys.executable, str(_script_path("fetch_news.py")),
        "--mode", "github",
        "--hours", str(run["inputs"].get("hours", 168)),
        "--top-repos", "5",
        "--history", str(WORKSPACE_ROOT / "output" / "state" / "history.json"),
        "--out", str(out),
    ]
    repo = run["inputs"].get("repo")
    if repo:
        argv.extend(["--repo", repo])
    log = _run_logged("intake", run_dir, argv, timeout=420)
    return _paths(run_dir, ["github_candidates.json"]), f"log={safe_relative_to(log, run_dir)}"


def _handle_tts(run: dict[str, Any], run_dir: Path, stage: dict[str, Any]) -> tuple[list[Path], str]:
    _require_file(run_dir / "script_plain.txt", "script_plain.txt")
    argv = [
        sys.executable, str(_script_path("tts_generate.py")),
        "--input", str(run_dir / "script_plain.txt"),
        "--output", str(run_dir / "voiceover.wav"),
        "--timestamps-out", str(run_dir / "timestamps.json"),
        "--timing-out", str(run_dir / "timing.json"),
        "--srt-out", str(run_dir / "subtitles.srt"),
    ]
    voice = run["inputs"].get("voice")
    if voice:
        argv.extend(["--voice", str(voice)])
    log = _run_logged("voice", run_dir, argv, timeout=1200)
    return _paths(run_dir, ["voiceover.wav", "timestamps.json", "timing.json", "subtitles.srt"]), f"log={safe_relative_to(log, run_dir)}"


def _handle_beats(run: dict[str, Any], run_dir: Path, stage: dict[str, Any]) -> tuple[list[Path], str]:
    project_rel = run["inputs"].get("project_dir") or "github-promo"
    out_dir = run_dir / project_rel / "src"
    out_dir.mkdir(parents=True, exist_ok=True)
    argv = [
        sys.executable, str(_script_path("analyze_bgm_beats.py")),
        "--preset", str(run["inputs"].get("beat_preset", "tech-house")),
        "--out-dir", str(out_dir),
    ]
    log = _run_logged("beats", run_dir, argv, timeout=300)
    rels = [f"{project_rel}/src/beatsGrid.ts", f"{project_rel}/src/beat_grid.json"]
    return _paths(run_dir, rels), f"log={safe_relative_to(log, run_dir)}"


def _handle_gates(run: dict[str, Any], run_dir: Path, stage: dict[str, Any]) -> tuple[list[Path], str]:
    mode = run["mode"]
    if mode == "weekly":
        project_rel = run["inputs"].get("project_dir") or "talkcraft-proj/remotion"
        gate_mode = "weekly"
    elif mode == "github":
        project_rel = run["inputs"].get("project_dir") or "github-promo"
        gate_mode = "github"
    else:
        raise StageExecutionError(f"gates handler does not apply to mode {mode}")
    project = (run_dir / project_rel).resolve()
    if not project.is_dir():
        raise StageExecutionError(f"Project directory not found for gates: {project_rel}")
    qa = run_dir / "qa"
    qa.mkdir(parents=True, exist_ok=True)
    report = qa / "gates.json"
    argv = [
        sys.executable, str(_script_path("verify_scene_craft.py")),
        "--remotion-dir", str(project),
        "--mode", gate_mode,
        "--report", str(report),
    ]
    log = _run_logged("gates", run_dir, argv, timeout=300)
    return _paths(run_dir, ["qa/gates.json"]), f"log={safe_relative_to(log, run_dir)}"


def _handle_mix(run: dict[str, Any], run_dir: Path, stage: dict[str, Any]) -> tuple[list[Path], str]:
    raw = run_dir / "talkcraft-proj/remotion/out/raw_render.mp4"
    _require_file(raw, "raw_render.mp4 (complete the render stage first)")
    timestamps = _require_file(run_dir / "timestamps.json", "timestamps.json")
    argv = [
        sys.executable, str(_script_path("mix_bgm_ducking.py")),
        "--video", str(raw),
        "--timestamps", str(timestamps),
        "--preset", str(run["inputs"].get("beat_preset", "tech-house")),
        "--also-nobgm",
        "--output", str(run_dir / "weekly_ai.mp4"),
    ]
    log = _run_logged("mix", run_dir, argv, timeout=1800)
    return _paths(run_dir, ["weekly_ai.mp4", "weekly_ai_nobgm.mp4"]), f"log={safe_relative_to(log, run_dir)}"


def _handle_package(run: dict[str, Any], run_dir: Path, stage: dict[str, Any]) -> tuple[list[Path], str]:
    mode = run["mode"]
    master_rel = {
        "weekly": "weekly_ai.mp4",
        "github": "github_spotlight.mp4",
        "deep": "deep_explainer.mp4",
    }[mode]
    master = _require_file(run_dir / master_rel, master_rel)
    publisher_entry = WORKSPACE_ROOT / "social-video-publisher" / "scripts" / "publisher.py"
    if not publisher_entry.is_file():
        raise StageExecutionError(
            "social-video-publisher skill is missing. Install it at social-video-publisher/ before packaging."
        )
    bundle_dir = run_dir / "publish_bundle"
    argv = [
        sys.executable, str(publisher_entry), "prepare",
        "--run-dir", str(run_dir),
        "--master", str(master),
        "--output", str(bundle_dir),
        "--force",
    ]
    if run.get("targets"):
        argv.extend(["--targets", ",".join(run["targets"])])
    brief = run_dir / "brief.json"
    if brief.is_file():
        argv.extend(["--brief", str(brief)])
    copy_file = run_dir / "publish_copy.json"
    if copy_file.is_file():
        argv.extend(["--copy-file", str(copy_file)])
    log = _run_logged("package", run_dir, argv, timeout=600)
    artifacts = _paths(run_dir, ["publish_bundle/publish.json", "publish_bundle/brief.md"])
    # Make the generated copy template easy to find for the next agent stage.
    template = run_dir / "publish_copy.template.json"
    if template.is_file():
        artifacts.append(template)
    return artifacts, f"log={safe_relative_to(log, run_dir)}"


HANDLERS = {
    "fetch_weekly": _handle_fetch_weekly,
    "fetch_github": _handle_fetch_github,
    "tts": _handle_tts,
    "beats": _handle_beats,
    "gates": _handle_gates,
    "mix": _handle_mix,
    "package": _handle_package,
}


def run_command_stage(run: dict[str, Any], run_dir: Path, stage: dict[str, Any]) -> tuple[list[Path], str]:
    handler = HANDLERS.get(stage.get("run", ""))
    if handler is None:
        raise StageExecutionError(f"No command handler registered for stage {stage['id']} ({stage.get('run')})")
    return handler(run, run_dir, stage)


def _load_manifest(run_dir: Path, rel: str) -> dict[str, Any]:
    p = _require_file(run_dir / rel, rel)
    try:
        data = json.loads(p.read_text(encoding="utf-8-sig"))
    except Exception as exc:
        raise StageExecutionError(f"{rel} is not valid JSON: {exc}") from exc
    if not isinstance(data, dict):
        raise StageExecutionError(f"{rel} must contain a JSON object")
    return data


def validate_agent_completion(
    run: dict[str, Any],
    run_dir: Path,
    stage: dict[str, Any],
    supplied: list[Path],
) -> list[Path]:
    """Validate agent-supplied outputs; returns the canonical artifact paths."""
    mode = run["mode"]
    sid = stage["id"]
    if sid in ("story",):
        p = _require_file(run_dir / "sources.md", "sources.md")
        text = p.read_text(encoding="utf-8", errors="replace")
        if "http://" not in text and "https://" not in text:
            raise StageExecutionError("sources.md must include at least one source URL")
        return [p]
    if sid == "script":
        _require_file(run_dir / "script.md", "script.md")
        plain = _require_file(run_dir / "script_plain.txt", "script_plain.txt")
        if not plain.read_text(encoding="utf-8", errors="replace").strip():
            raise StageExecutionError("script_plain.txt is empty")
        return [run_dir / "script.md", plain]
    if sid == "select":
        return [_require_file(run_dir / "selection.md", "selection.md")]
    if sid == "topic":
        p = _require_file(run_dir / "deep_topic.md", "deep_topic.md")
        text = p.read_text(encoding="utf-8", errors="replace")
        if "http://" not in text and "https://" not in text:
            raise StageExecutionError("deep_topic.md must include at least one primary source URL")
        return [p]
    if sid == "assets":
        p = _require_file(run_dir / "assets_manifest.json", "assets_manifest.json")
        data = json.loads(p.read_text(encoding="utf-8-sig"))
        items = data.get("assets") if isinstance(data, dict) else data
        if not items:
            raise StageExecutionError("assets_manifest.json contains no assets")
        return [p]
    if sid == "build":
        p = _require_file(run_dir / "build_manifest.json", "build_manifest.json")
        data = _load_manifest(run_dir, "build_manifest.json")
        project_rel = data.get("project_dir")
        if not isinstance(project_rel, str) or not project_rel.strip():
            raise StageExecutionError("build_manifest.json must declare project_dir")
        project = (run_dir / project_rel).resolve()
        try:
            safe_relative_to(project, run_dir)
        except ValueError as exc:
            raise StageExecutionError("build_manifest.json project_dir must stay inside the run directory") from exc
        if not project.is_dir():
            raise StageExecutionError(f"build_manifest.json project_dir does not exist: {project_rel}")
        return [p]
    if sid == "render":
        rels = {
            "weekly": ["talkcraft-proj/remotion/out/raw_render.mp4"],
            "github": ["github_spotlight.mp4", "github_spotlight_nobgm.mp4"],
            "deep": ["deep_explainer.mp4"],
        }[mode]
        return _paths(run_dir, rels)
    if sid == "qc":
        return [_require_file(run_dir / "qa/deep_review.md", "qa/deep_review.md")]
    if sid == "publish_copy":
        copy_path = _require_file(run_dir / "publish_copy.json", "publish_copy.json")
        data = json.loads(copy_path.read_text(encoding="utf-8-sig"))
        if not isinstance(data, dict) or not isinstance(data.get("targets"), dict):
            raise StageExecutionError("publish_copy.json must contain a 'targets' object")
        bundle_path = _require_file(run_dir / "publish_bundle/publish.json", "publish_bundle/publish.json")
        bundle = json.loads(bundle_path.read_text(encoding="utf-8-sig"))
        targets = bundle.get("targets") or []
        if run.get("targets"):
            by_id = {t.get("target_id"): t for t in targets if isinstance(t, dict)}
            for tid in run["targets"]:
                if tid not in by_id:
                    raise StageExecutionError(f"publish bundle is missing target {tid}; rerun publisher prepare with --copy-file")
                if by_id[tid].get("copy_source") != "file":
                    raise StageExecutionError(
                        f"target {tid} still uses default copy; rerun publisher prepare --copy-file publish_copy.json"
                    )
        return [copy_path, bundle_path]
    if supplied:
        return supplied
    out = []
    for rel in stage.get("outputs", []):
        p = run_dir / rel
        if p.is_file():
            out.append(p)
    if not out:
        raise StageExecutionError(f"No artifacts supplied or discovered for stage {sid}")
    return out
