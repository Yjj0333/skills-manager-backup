"""Run manifest, atomic persistence, lock handling, staleness and artifacts."""
from __future__ import annotations

import json
import os
import shutil
import subprocess
import time
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Iterator

from .paths import (
    SKILL_ROOT,
    WORKSPACE_ROOT,
    atomic_write_json,
    atomic_write_text,
    is_pid_alive,
    read_json,
    rel_or_absolute,
    safe_relative_to,
    sha256_file,
    sha256_json,
    slugify,
    utc_now,
)
from . import templates
from .upstreams import LOCK_PATH


SCHEMA_VERSION = 1
VALID_MODES = ("weekly", "github", "deep")
CORE_INPUT_KEYS = ("mode", "repo", "beat_preset", "project_dir", "hours", "profile")


def _lock_digest() -> str:
    return sha256_file(LOCK_PATH) if LOCK_PATH.is_file() else ""


def core_inputs_hash(run: dict[str, Any]) -> str:
    inputs = run.get("inputs", {})
    core = {k: inputs.get(k) for k in CORE_INPUT_KEYS}
    # Preserve the exact fingerprint of runs created before this option existed.
    if inputs.get("public_only"):
        core["public_only"] = True
    return sha256_json(core)


def stage_fingerprint(run: dict[str, Any], stage: dict[str, Any], tmap: dict[str, dict[str, Any]]) -> str:
    upstream: list[list[Any]] = []
    for dep_id in stage.get("depends_on", []):
        dep = tmap.get(dep_id, {})
        upstream.append([dep_id, dep.get("status"), dep.get("result_digest")])
    core = {
        "template_version": templates.TEMPLATE_VERSION,
        "stage": {
            "id": stage["id"],
            "kind": stage["kind"],
            "run": stage.get("run"),
            "outputs": stage.get("outputs", []),
            "instructions": stage.get("instructions"),
        },
        "upstream": upstream,
        "inputs": core_inputs_hash(run),
        "upstream_lock": _lock_digest(),
    }
    return sha256_json(core)


def refresh_run(run: dict[str, Any]) -> dict[str, Any]:
    """Recompute fingerprints, mark stale stages, and cascade invalidation."""
    tmap = {s["id"]: s for s in run["stages"]}
    stale_ids: set[str] = set()
    for stage in run["stages"]:
        fp = stage_fingerprint(run, stage, tmap)
        if (
            stage["status"] in ("succeeded", "waiting_human", "waiting_agent")
            and stage.get("input_fingerprint") is not None
            and stage.get("input_fingerprint") != fp
        ):
            stage["status"] = "stale"
            stage["error"] = "Inputs or upstream artifacts changed; rerun required."
            stage["completed_at"] = None
        if stage["status"] == "stale":
            stale_ids.add(stage["id"])
        elif any(dep in stale_ids for dep in stage.get("depends_on", [])) and stage["status"] in (
            "succeeded",
            "pending",
            "waiting_agent",
            "waiting_human",
        ):
            stage["status"] = "stale"
            stage["error"] = "Upstream stage is stale."
            stage["completed_at"] = None
            stale_ids.add(stage["id"])
        stage["input_fingerprint"] = fp
        if stage["status"] == "succeeded":
            if stage.get("artifacts"):
                stage["result_digest"] = sha256_json([a.get("sha256") for a in stage.get("artifacts", [])])
            else:
                stage["result_digest"] = stage_fingerprint(run, stage, tmap)
        else:
            stage["result_digest"] = None
    run["status"] = "blocked" if any(s["status"] == "blocked" for s in run["stages"]) else "active"
    # Recompute dependent fingerprints after stale status changed.
    for stage in run["stages"]:
        stage["input_fingerprint"] = stage_fingerprint(run, stage, tmap)
    run["updated_at"] = utc_now()
    return run


def _make_stage(defn: dict[str, Any]) -> dict[str, Any]:
    return {
        **{k: defn.get(k) for k in ("id", "title", "kind", "run", "outputs", "instructions", "auto_completable", "optional")},
        "depends_on": list(defn.get("depends_on", [])),
        "status": "pending",
        "input_fingerprint": None,
        "result_digest": None,
        "attempts": 0,
        "exit_code": None,
        "started_at": None,
        "completed_at": None,
        "artifacts": [],
        "note": None,
        "error": None,
        "logs": [],
    }


def save_run(run_dir: Path, run: dict[str, Any]) -> None:
    run["updated_at"] = utc_now()
    atomic_write_json(run_dir / "run.json", run)


def append_event(run_dir: Path, event: dict[str, Any]) -> None:
    path = run_dir / "events.jsonl"
    path.parent.mkdir(parents=True, exist_ok=True)
    line = json.dumps({"ts": utc_now(), **event}, ensure_ascii=False)
    with path.open("a", encoding="utf-8", newline="\n") as fh:
        fh.write(line + "\n")


def create_run(
    mode: str,
    *,
    workspace_root: Path = WORKSPACE_ROOT,
    run_id: str | None = None,
    targets: list[str] | None = None,
    profile: str = "gpu",
    repo: str = "",
    beat_preset: str = "tech-house",
    hours: int = 168,
    public_only: bool = False,
    project_dir: str | None = None,
    output_root: Path | None = None,
) -> tuple[Path, dict[str, Any]]:
    if mode not in VALID_MODES:
        raise ValueError(f"Unsupported mode: {mode}")
    if public_only and mode == "github":
        raise ValueError("--public-only only applies to weekly/deep news intake")
    if mode in ("weekly", "deep") and hours <= 0:
        raise ValueError("--hours must be positive")
    targets = templates.normalize_targets(targets)
    if run_id:
        rid = slugify(run_id, f"{time.strftime('%Y-%m-%d')}-{mode}")
        run_dir = (output_root or workspace_root / "output") / rid
        if (run_dir / "run.json").exists():
            raise FileExistsError(f"Run already exists: {run_dir}")
        if run_dir.exists() and any(run_dir.iterdir()):
            raise FileExistsError(f"Output directory is not empty and has no run.json: {run_dir}")
    else:
        stamp = time.strftime("%Y-%m-%d")
        base_root = output_root or workspace_root / "output"
        base_id = f"{stamp}-{mode}"
        n = 1
        while True:
            rid = base_id if n == 1 else f"{base_id}-{n}"
            run_dir = base_root / rid
            if not run_dir.exists():
                break
            n += 1
    run_dir.mkdir(parents=True, exist_ok=True)
    inputs: dict[str, Any] = {
        "mode": mode,
        "profile": profile,
        "repo": repo,
        "beat_preset": beat_preset,
        "hours": hours,
    }
    if public_only:
        inputs["public_only"] = True
    if project_dir:
        inputs["project_dir"] = project_dir
    stages = [_make_stage(d) for d in templates.build_stages(mode, targets)]
    run: dict[str, Any] = {
        "schema_version": SCHEMA_VERSION,
        "run_id": rid,
        "mode": mode,
        "created_at": utc_now(),
        "updated_at": utc_now(),
        "status": "active",
        "legacy_adopted": False,
        "inputs": inputs,
        "targets": targets,
        "upstream_lock_at_start": _lock_digest(),
        "stages": stages,
        "publish_bundle": None,
    }
    refresh_run(run)
    save_run(run_dir, run)
    append_event(run_dir, {"type": "run_created", "mode": mode, "targets": targets})
    return run_dir, run


def load_run(run_dir: Path) -> dict[str, Any]:
    path = run_dir / "run.json" if run_dir.is_dir() else run_dir
    data = read_json(path)
    if data.get("schema_version") != SCHEMA_VERSION:
        raise ValueError(f"Unsupported run manifest schema: {path}")
    return data


def resolve_run_dir(run_ref: str, *, workspace_root: Path = WORKSPACE_ROOT) -> Path:
    p = Path(run_ref)
    if p.is_file() and p.name == "run.json":
        return p.parent.resolve()
    if p.is_dir() and (p / "run.json").is_file():
        return p.resolve()
    in_output = workspace_root / "output" / run_ref
    if in_output.is_dir() and (in_output / "run.json").is_file():
        return in_output.resolve()
    raise FileNotFoundError(f"Run not found (expected a directory containing run.json): {run_ref}")


def describe_artifact(path: Path, run_dir: Path, *, probe_media: bool = True) -> dict[str, Any]:
    if not path.is_file():
        raise FileNotFoundError(f"Artifact not found: {path}")
    rel = safe_relative_to(path, run_dir)
    suffix = path.suffix.lower()
    kind = {
        ".mp4": "video", ".mov": "video", ".mkv": "video", ".webm": "video",
        ".wav": "audio", ".mp3": "audio", ".m4a": "audio", ".flac": "audio",
        ".png": "image", ".jpg": "image", ".jpeg": "image", ".webp": "image", ".svg": "image",
        ".json": "json", ".md": "markdown", ".txt": "text", ".srt": "subtitle", ".tsx": "source", ".ts": "source",
    }.get(suffix, "file")
    record: dict[str, Any] = {
        "path": rel,
        "sha256": sha256_file(path),
        "size": path.stat().st_size,
        "kind": kind,
    }
    if probe_media and suffix in {".mp4", ".mov", ".mkv", ".webm", ".wav", ".mp3", ".m4a", ".flac"}:
        meta = probe_media_quick(path)
        if meta:
            record["meta"] = meta
    return record


def probe_media_quick(path: Path) -> dict[str, Any] | None:
    exe = shutil.which("ffprobe")
    if not exe:
        return None
    try:
        proc = subprocess.run(
            [exe, "-v", "error", "-print_format", "json", "-show_format", "-show_streams", str(path)],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=20,
            check=False,
        )
        if proc.returncode != 0:
            return None
        data = json.loads(proc.stdout)
        vstream = next((s for s in data.get("streams", []) if s.get("codec_type") == "video"), None)
        astream = next((s for s in data.get("streams", []) if s.get("codec_type") == "audio"), None)
        info: dict[str, Any] = {
            "duration": float(data.get("format", {}).get("duration") or 0) or None,
            "has_audio": astream is not None,
            "has_video": vstream is not None,
        }
        if vstream:
            info.update(
                width=vstream.get("width"),
                height=vstream.get("height"),
                fps=vstream.get("r_frame_rate"),
                video_codec=vstream.get("codec_name"),
            )
        if astream:
            info["audio_codec"] = astream.get("codec_name")
        return info
    except Exception:
        return None


def collect_artifacts(run_dir: Path, paths: list[Path]) -> list[dict[str, Any]]:
    artifacts: list[dict[str, Any]] = []
    seen: set[str] = set()
    for path in paths:
        record = describe_artifact(path, run_dir)
        if record["path"] in seen:
            continue
        seen.add(record["path"])
        artifacts.append(record)
    return artifacts


def stage_default_paths(run_dir: Path, stage: dict[str, Any], artifacts: list[dict[str, Any]]) -> list[str]:
    if artifacts:
        return [a["path"] for a in artifacts]
    found: list[str] = []
    for rel in stage.get("outputs", []):
        p = (run_dir / rel).resolve()
        if p.is_file():
            found.append(safe_relative_to(p, run_dir))
    return found


def _exists_rel(run_dir: Path, rel: str) -> bool:
    p = run_dir / rel
    return p.is_file() and p.stat().st_size > 0


def _files_under(run_dir: Path, rel_dir: str, limit: int = 80) -> list[Path]:
    base = run_dir / rel_dir
    if not base.is_dir():
        return []
    files = sorted(p for p in base.rglob("*") if p.is_file() and p.stat().st_size > 0)
    return files[:limit]


def _legacy_paths(run_dir: Path, mode: str, stage_id: str) -> list[Path]:
    if stage_id == "intake":
        return [run_dir / f for f in ("raw_pulse.json", "github_candidates.json") if _exists_rel(run_dir, f)]
    if stage_id == "story":
        out = [run_dir / "sources.md"] if _exists_rel(run_dir, "sources.md") else []
        out.extend(_files_under(run_dir, "extracted"))
        return out
    if stage_id == "script":
        return [run_dir / f for f in ("script.md", "script_plain.txt") if _exists_rel(run_dir, f)]
    if stage_id == "voice":
        return [run_dir / f for f in ("voiceover.wav", "timestamps.json", "timing.json", "subtitles.srt") if _exists_rel(run_dir, f)]
    if stage_id == "assets":
        if _exists_rel(run_dir, "assets_manifest.json"):
            return [run_dir / "assets_manifest.json"]
        files: list[Path] = []
        for d in ("pages", "visuals"):
            files.extend(_files_under(run_dir, d, limit=40))
        return files
    if stage_id == "beats":
        return [run_dir / f for f in ("github-promo/src/beatsGrid.ts", "github-promo/src/beat_grid.json") if _exists_rel(run_dir, f)]
    if stage_id in ("build", "render", "mix", "qc", "select", "topic", "package", "publish_copy"):
        for rel in _legacy_stage_candidates(mode, stage_id):
            if _exists_rel(run_dir, rel):
                return [run_dir / rel]
        if stage_id == "build":
            proj = run_dir / ("talkcraft-proj/remotion/src" if mode == "weekly" else "github-promo/src")
            if proj.is_dir():
                return [proj / n for n in ("Main.tsx", "Root.tsx", "index.ts") if (proj / n).is_file()]
        return []
    return []


def _legacy_stage_candidates(mode: str, stage_id: str) -> list[str]:
    if stage_id == "render":
        if mode == "weekly":
            return ["talkcraft-proj/remotion/out/raw_render.mp4", "weekly_ai.mp4"]
        if mode == "github":
            return ["github_spotlight.mp4"]
        return ["deep_explainer.mp4"]
    if stage_id == "mix":
        return ["weekly_ai.mp4", "weekly_ai_nobgm.mp4"]
    if stage_id == "select":
        return ["selection.md"]
    if stage_id == "topic":
        return ["deep_topic.md"]
    if stage_id == "qc":
        return ["qa/deep_review.md"]
    if stage_id == "package":
        return ["publish_bundle/publish.json"]
    if stage_id == "publish_copy":
        return ["publish_copy.json"]
    return []


def adopt_run(
    legacy_dir: Path,
    mode: str,
    *,
    run_id: str | None = None,
    targets: list[str] | None = None,
    workspace_root: Path = WORKSPACE_ROOT,
    profile: str = "gpu",
) -> tuple[Path, dict[str, Any]]:
    if mode not in VALID_MODES:
        raise ValueError(f"Unsupported mode: {mode}")
    root = legacy_dir.resolve()
    if not root.is_dir():
        raise FileNotFoundError(f"Legacy run directory not found: {root}")
    manifest = root / "run.json"
    if manifest.exists():
        raise FileExistsError(f"run.json already exists in {root}; refusing to overwrite adoption")
    targets = templates.normalize_targets(targets)
    rid = slugify(run_id or root.name, f"{root.name}-{mode}")
    stages = [_make_stage(d) for d in templates.build_stages(mode, targets)]
    run: dict[str, Any] = {
        "schema_version": SCHEMA_VERSION,
        "run_id": rid,
        "mode": mode,
        "created_at": utc_now(),
        "updated_at": utc_now(),
        "status": "active",
        "legacy_adopted": True,
        "legacy_source": str(root),
        "inputs": {"mode": mode, "profile": profile, "repo": "", "beat_preset": "tech-house", "hours": 168},
        "targets": targets,
        "upstream_lock_at_start": _lock_digest(),
        "stages": stages,
        "publish_bundle": None,
    }
    # Mark only artifacts that can be observed; never claim a gate passed unless its report exists.
    tmap = {s["id"]: s for s in stages}
    max_succeeded_idx = -1
    for idx, stage in enumerate(stages):
        if stage["id"] == "gates":
            paths = [root / "qa/gates.json"] if _exists_rel(root, "qa/gates.json") else []
        else:
            paths = _legacy_paths(root, mode, stage["id"])
        if not paths:
            continue
        artifacts = collect_artifacts(root, paths)
        if not artifacts:
            continue
        stage["status"] = "succeeded"
        stage["artifacts"] = artifacts
        stage["note"] = "legacy_adopted"
        stage["attempts"] = 0
        stage["completed_at"] = utc_now()
        max_succeeded_idx = max(max_succeeded_idx, idx)
        # Weekly final videos imply the earlier raw-render stage was completed.
        if mode == "weekly" and stage["id"] == "mix":
            render_stage = tmap.get("render")
            if render_stage and render_stage["status"] != "succeeded":
                render_stage["status"] = "succeeded"
                render_stage["note"] = "legacy_inferred_from_final_video"
                render_stage["artifacts"] = [a for a in artifacts if a["path"] == "weekly_ai.mp4"]
                render_stage["completed_at"] = utc_now()
    for idx, stage in enumerate(stages):
        if stage["kind"] == "human" and stage["id"] != "publish_review" and stage["status"] == "pending" and idx < max_succeeded_idx:
            stage["status"] = "succeeded"
            stage["note"] = "legacy_inferred"
            stage["completed_at"] = utc_now()
    refresh_run(run)
    for stage in stages:
        if stage["status"] == "succeeded":
            stage["input_fingerprint"] = stage_fingerprint(run, stage, tmap)
    save_run(root, run)
    append_event(root, {"type": "run_adopted", "mode": mode, "targets": targets})
    return root, run


def mark_stage_succeeded(
    run: dict[str, Any],
    stage_id: str,
    *,
    artifacts: list[dict[str, Any]] | None = None,
    note: str | None = None,
    exit_code: int | None = 0,
) -> None:
    stage = next(s for s in run["stages"] if s["id"] == stage_id)
    stage["status"] = "succeeded"
    stage["error"] = None
    stage["exit_code"] = exit_code
    stage["completed_at"] = utc_now()
    stage["attempts"] = int(stage.get("attempts") or 0) + (1 if stage["kind"] != "human" else 0)
    if artifacts is not None:
        stage["artifacts"] = artifacts
    if note is not None:
        stage["note"] = note
    refresh_run(run)


def next_stage(run: dict[str, Any]) -> dict[str, Any] | None:
    tmap = {s["id"]: s for s in run["stages"]}
    for stage in run["stages"]:
        if stage["status"] == "succeeded":
            continue
        deps_ok = all(tmap[d]["status"] == "succeeded" for d in stage.get("depends_on", []))
        if deps_ok:
            return stage
    return None


@contextmanager
def run_lock(run_dir: Path, *, stale_seconds: float = 24 * 3600) -> Iterator[None]:
    lock_path = run_dir / ".lock"
    for attempt in range(2):
        try:
            fd = os.open(str(lock_path), os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o644)
            with os.fdopen(fd, "w", encoding="utf-8") as fh:
                fh.write(json.dumps({"pid": os.getpid(), "created_at": utc_now(), "epoch": time.time()}))
            break
        except FileExistsError:
            try:
                info = read_json(lock_path)
                age = time.time() - float(info.get("epoch", 0))
                pid = int(info.get("pid", -1))
                if age > stale_seconds or not is_pid_alive(pid):
                    lock_path.unlink(missing_ok=True)
                    continue
            except Exception:
                try:
                    lock_path.unlink(missing_ok=True)
                    continue
                except OSError:
                    pass
            raise RuntimeError(f"Run is locked by another process: {lock_path}")
    else:
        raise RuntimeError(f"Could not acquire run lock: {lock_path}")
    try:
        yield
    finally:
        try:
            info = read_json(lock_path)
            if int(info.get("pid", -1)) == os.getpid():
                lock_path.unlink(missing_ok=True)
        except Exception:
            try:
                lock_path.unlink(missing_ok=True)
            except OSError:
                pass
