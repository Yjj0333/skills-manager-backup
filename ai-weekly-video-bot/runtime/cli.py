"""Command-line interface for the ai-weekly-video-bot orchestrator."""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any

from .commands import StageExecutionError, run_command_stage, validate_agent_completion
from .manifest import (
    VALID_MODES,
    adopt_run,
    append_event,
    collect_artifacts,
    create_run,
    load_run,
    mark_stage_succeeded,
    next_stage,
    refresh_run,
    resolve_run_dir,
    run_lock,
    save_run,
    stage_fingerprint,
)
from .paths import SKILL_ROOT, WORKSPACE_ROOT, configure_stdio, rel_or_absolute, utc_now
from .upstreams import load_lock, update_lock_entry, verify_skill


def _split_targets(values: list[str] | None) -> list[str]:
    out: list[str] = []
    for value in values or []:
        for item in value.split(","):
            item = item.strip()
            if item and item not in out:
                out.append(item)
    return out


def _stage_view(run_dir: Path, run: dict[str, Any], stage: dict[str, Any] | None) -> dict[str, Any]:
    if stage is None:
        return {"run_id": run["run_id"], "done": True, "next": None}
    instructions = stage.get("instructions")
    return {
        "run_id": run["run_id"],
        "done": False,
        "next": {
            "stage_id": stage["id"],
            "title": stage["title"],
            "kind": stage["kind"],
            "status": stage["status"],
            "depends_on": stage.get("depends_on", []),
            "outputs": stage.get("outputs", []),
            "instructions": instructions,
            "instructions_path": str((SKILL_ROOT / instructions).resolve())
            if instructions and instructions.startswith("references/")
            else None,
            "run": stage.get("run"),
        },
    }


def _print_next(run_dir: Path, run: dict[str, Any], stage: dict[str, Any] | None, *, as_json: bool = False) -> None:
    payload = _stage_view(run_dir, run, stage)
    if as_json:
        print(json.dumps(payload, ensure_ascii=False, indent=2))
        return
    if stage is None:
        print(f"[{run['run_id']}] all stages complete")
        return
    print(f"[{run['run_id']}] next: {stage['id']} ({stage['kind']}, {stage['status']}) — {stage['title']}")
    if stage["id"] in {"story", "topic"} and (run_dir / "news_candidates.md").is_file():
        if (run_dir / "news_board.html").is_file():
            print(f"  中文看板: {run_dir / 'news_board.html'}")
        print(f"  选题清单: {run_dir / 'news_candidates.md'}")
    if stage.get("instructions"):
        print(f"  instructions: {stage['instructions']}")
    if stage.get("outputs"):
        print(f"  expected outputs: {', '.join(stage['outputs'])}")


def _load_and_refresh(run_arg: str) -> tuple[Path, dict[str, Any]]:
    run_dir = resolve_run_dir(run_arg)
    run = load_run(run_dir)
    refresh_run(run)
    return run_dir, run


def cmd_init(args: argparse.Namespace) -> int:
    targets = _split_targets(args.targets)
    try:
        run_dir, run = create_run(
            args.mode,
            run_id=args.run_id,
            targets=targets,
            profile=args.profile,
            repo=args.repo or "",
            beat_preset=args.beat_preset,
            hours=args.hours,
            public_only=args.public_only,
            project_dir=args.project_dir,
        )
    except Exception as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1
    print(f"Created run: {run_dir}")
    _print_next(run_dir, run, next_stage(run))
    return 0


def cmd_status(args: argparse.Namespace) -> int:
    try:
        run_dir, run = _load_and_refresh(args.run)
    except Exception as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1
    if args.json:
        payload = {"run_dir": str(run_dir), "run": run}
        print(json.dumps(payload, ensure_ascii=False, indent=2))
        return 0
    print(f"Run: {run['run_id']} | mode={run['mode']} | status={run['status']} | root={run_dir}")
    if run.get("targets"):
        print(f"Targets: {', '.join(run['targets'])}")
    for stage in run["stages"]:
        print(f"  {stage['id']:<14} {stage['kind']:<7} {stage['status']:<14} {stage['title']}")
        if stage.get("error"):
            print(f"      error: {stage['error']}")
    nxt = next_stage(run)
    if nxt:
        _print_next(run_dir, run, nxt)
    return 0


def cmd_next(args: argparse.Namespace) -> int:
    try:
        run_dir, run = _load_and_refresh(args.run)
    except Exception as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1
    _print_next(run_dir, run, next_stage(run), as_json=True)
    return 0


def _execute_stage(run_dir: Path, run: dict[str, Any], stage: dict[str, Any], *, dry_run: bool = False) -> tuple[bool, bool]:
    """Execute/advance one stage. Returns (can_continue, ok)."""
    if stage["kind"] == "agent":
        stage["status"] = "waiting_agent"
        save_run(run_dir, run)
        append_event(run_dir, {"type": "waiting_agent", "stage": stage["id"]})
        _print_next(run_dir, run, stage)
        return False, True
    if stage["kind"] == "human":
        # Handled by caller with auto flag.
        raise RuntimeError("human stage reached _execute_stage")
    if dry_run:
        print(f"[dry-run] would run command stage {stage['id']} handler={stage.get('run')}")
        return False, True
    stage["status"] = "running"
    stage["attempts"] = int(stage.get("attempts") or 0) + 1
    stage["started_at"] = utc_now()
    stage["error"] = None
    save_run(run_dir, run)
    append_event(run_dir, {"type": "stage_started", "stage": stage["id"], "attempt": stage["attempts"]})
    try:
        paths, note = run_command_stage(run, run_dir, stage)
        artifacts = collect_artifacts(run_dir, paths)
        mark_stage_succeeded(run, stage["id"], artifacts=artifacts, note=note, exit_code=0)
        if stage.get("run") == "package":
            run["publish_bundle"] = "publish_bundle/publish.json"
        save_run(run_dir, run)
        append_event(run_dir, {"type": "stage_succeeded", "stage": stage["id"], "attempt": stage["attempts"], "note": note})
        print(f"[{stage['id']}] OK — {stage['title']}")
        return True, True
    except StageExecutionError as exc:
        stage["status"] = "failed"
        stage["error"] = str(exc)
        stage["exit_code"] = exc.exit_code
        stage["completed_at"] = None
        if exc.log_path:
            stage.setdefault("logs", []).append(rel_or_absolute(Path(exc.log_path), run_dir))
        save_run(run_dir, run)
        append_event(run_dir, {"type": "stage_failed", "stage": stage["id"], "error": str(exc), "log": exc.log_path})
        print(f"[{stage['id']}] FAILED: {exc}", file=sys.stderr)
        if exc.log_path:
            print(f"  log: {exc.log_path}", file=sys.stderr)
        return False, False
    except Exception as exc:
        stage["status"] = "failed"
        stage["error"] = f"{type(exc).__name__}: {exc}"
        stage["completed_at"] = None
        save_run(run_dir, run)
        append_event(run_dir, {"type": "stage_failed", "stage": stage["id"], "error": stage["error"]})
        print(f"[{stage['id']}] FAILED: {type(exc).__name__}: {exc}", file=sys.stderr)
        return False, False


def cmd_run(args: argparse.Namespace) -> int:
    try:
        run_dir = resolve_run_dir(args.run)
    except Exception as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1
    try:
        with run_lock(run_dir):
            run = load_run(run_dir)
            refresh_run(run)
            save_run(run_dir, run)
            executed_any = False
            while True:
                stage = next_stage(run)
                if stage is None:
                    print(f"[{run['run_id']}] all stages complete")
                    return 0
                if stage["kind"] == "human":
                    if stage.get("auto_completable") and args.auto:
                        mark_stage_succeeded(run, stage["id"], note="auto_approved")
                        save_run(run_dir, run)
                        append_event(run_dir, {"type": "stage_auto_approved", "stage": stage["id"]})
                        print(f"[{stage['id']}] AUTO-APPROVED — {stage['title']}")
                        if args.until and stage["id"] == args.until:
                            return 0
                        continue
                    stage["status"] = "waiting_human"
                    save_run(run_dir, run)
                    append_event(run_dir, {"type": "waiting_human", "stage": stage["id"]})
                    _print_next(run_dir, run, stage)
                    return 0
                can_continue, ok = _execute_stage(run_dir, run, stage, dry_run=args.dry_run)
                executed_any = True
                if not ok:
                    return 1
                if args.until and stage["id"] == args.until:
                    _print_next(run_dir, run, next_stage(run), as_json=False)
                    return 0
                if not can_continue:
                    return 0
    except Exception as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1


def cmd_complete(args: argparse.Namespace) -> int:
    try:
        run_dir = resolve_run_dir(args.run)
        with run_lock(run_dir):
            run = load_run(run_dir)
            refresh_run(run)
            try:
                stage = next(s for s in run["stages"] if s["id"] == args.stage)
            except StopIteration:
                raise ValueError(f"Unknown stage: {args.stage}")
            if stage["status"] in ("succeeded",):
                raise ValueError(f"Stage already succeeded: {args.stage}")
            if stage["kind"] == "human":
                mark_stage_succeeded(run, stage["id"], artifacts=[], note=args.note or "approved_by_user")
                save_run(run_dir, run)
                append_event(run_dir, {"type": "human_approved", "stage": stage["id"], "note": args.note})
                print(f"[{stage['id']}] approved")
                return 0
            if stage["kind"] != "agent":
                raise ValueError(f"Only agent/human stages can be completed manually; {stage['id']} is {stage['kind']}. Use `run` or `rerun`.")
            supplied: list[Path] = []
            for raw in args.artifact or []:
                p = Path(raw)
                if not p.is_absolute():
                    candidate = run_dir / p
                    p = candidate if candidate.exists() else (Path.cwd() / p)
                supplied.append(p.resolve())
            canonical = validate_agent_completion(run, run_dir, stage, supplied)
            artifacts = collect_artifacts(run_dir, canonical)
            mark_stage_succeeded(run, stage["id"], artifacts=artifacts, note=args.note, exit_code=None)
            if stage["id"] == "package":
                run["publish_bundle"] = "publish_bundle/publish.json"
            save_run(run_dir, run)
            append_event(run_dir, {"type": "agent_completed", "stage": stage["id"], "artifacts": [a["path"] for a in artifacts]})
            print(f"[{stage['id']}] completed — {len(artifacts)} artifact(s)")
            return 0
    except Exception as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1


def cmd_rerun(args: argparse.Namespace) -> int:
    try:
        run_dir = resolve_run_dir(args.run)
        with run_lock(run_dir):
            run = load_run(run_dir)
            refresh_run(run)
            try:
                stage = next(s for s in run["stages"] if s["id"] == args.stage)
            except StopIteration:
                raise ValueError(f"Unknown stage: {args.stage}")
            if stage["status"] == "succeeded" and not args.force:
                raise ValueError("Stage already succeeded; pass --force to rerun and invalidate downstream stages")
            stage["status"] = "pending"
            stage["error"] = None
            stage["completed_at"] = None
            stage["artifacts"] = []
            stage["result_digest"] = None
            refresh_run(run)
            save_run(run_dir, run)
            append_event(run_dir, {"type": "stage_reset", "stage": stage["id"]})
            print(f"[{stage['id']}] reset to pending; downstream stages are stale.")
            return 0
    except Exception as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1


def cmd_adopt(args: argparse.Namespace) -> int:
    try:
        run_dir, run = adopt_run(
            Path(args.legacy_dir),
            args.mode,
            run_id=args.run_id,
            targets=_split_targets(args.targets),
            profile=args.profile,
        )
    except Exception as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1
    print(f"Adopted legacy run: {run_dir}")
    print(f"Observed {sum(1 for s in run['stages'] if s['status'] == 'succeeded')}/{len(run['stages'])} stages.")
    _print_next(run_dir, run, next_stage(run))
    return 0


def cmd_lock_upstreams(args: argparse.Namespace) -> int:
    lock = load_lock()
    names = args.skill or list(lock.get("skills", {}).keys())
    payload: dict[str, Any] = {}
    failed = False
    for name in names:
        try:
            if args.accept:
                if name not in lock.get("skills", {}):
                    raise KeyError(f"No lock entry for {name}")
                status = update_lock_entry(name, accept=True)
                # verify after write to ensure it is now consistent
                status = verify_skill(name)
            else:
                if name not in lock.get("skills", {}):
                    raise KeyError(f"No lock entry for {name}")
                status = verify_skill(name)
            payload[name] = status
            if status["status"] != "verified":
                failed = True
        except Exception as exc:
            payload[name] = {"status": "error", "error": str(exc)}
            failed = True
    if args.json:
        print(json.dumps(payload, ensure_ascii=False, indent=2))
    else:
        for name, status in payload.items():
            print(f"{name}: {status.get('status')} rev={status.get('revision') or 'n/a'}")
            for rel in status.get("mismatches", {}):
                print(f"  changed: {rel}")
            if status.get("error"):
                print(f"  error: {status['error']}")
    return 1 if failed else 0


def cmd_board(args: argparse.Namespace) -> int:
    from .news_board import rebuild
    try:
        folder = resolve_run_dir(args.run)
        with run_lock(folder):
            missing = rebuild(folder)
        print(folder / "news_board.html")
        if missing:
            print(f"推荐与国产事件仍缺 {len(missing)} 条导读，编号为 " + " ".join(missing))
        else:
            print("推荐与国产事件导读已齐全。")
        return 0
    except (ValueError, OSError, RuntimeError) as exc:
        print(f"ERROR: {exc}",file=sys.stderr)
        return 1


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="video_bot",
        description="Resumable orchestrator for ai-weekly-video-bot (weekly / github / deep).",
    )
    sub = parser.add_subparsers(dest="command", required=True)

    p_board = sub.add_parser("board",help="Render the local event board without network requests")
    p_board.add_argument("--run",required=True)
    p_board.set_defaults(func=cmd_board)

    p_init = sub.add_parser("init", help="Create a new run manifest")
    p_init.add_argument("--mode", choices=VALID_MODES, required=True)
    p_init.add_argument("--run-id", default=None)
    p_init.add_argument("--targets", action="append", default=[], help="Comma-separated publish target IDs, e.g. douyin_main,youtube_main")
    p_init.add_argument("--profile", default="gpu", choices=["gpu", "balanced", "cpu"])
    p_init.add_argument("--repo", default="", help="GitHub mode: owner/repo or URL")
    p_init.add_argument("--beat-preset", default="tech-house")
    p_init.add_argument("--hours", type=int, default=168)
    p_init.add_argument("--public-only", action="store_true", help="Weekly/deep intake: anonymous public sources only")
    p_init.add_argument("--project-dir", default=None)
    p_init.set_defaults(func=cmd_init)

    for name, func, help_text in (
        ("status", cmd_status, "Show run status and next step"),
        ("next", cmd_next, "Return the next stage as JSON for the agent"),
    ):
        p = sub.add_parser(name, help=help_text)
        p.add_argument("--run", required=True)
        p.add_argument("--json", action="store_true")
        p.set_defaults(func=func)

    p_run = sub.add_parser("run", help="Advance runnable command stages; stop at agent/human checkpoints")
    p_run.add_argument("--run", required=True)
    p_run.add_argument("--until", default=None, help="Stop after this stage succeeds")
    p_run.add_argument("--auto", action="store_true", help="Auto-approve auto_completable render checkpoints (never publish review)")
    p_run.add_argument("--dry-run", action="store_true")
    p_run.set_defaults(func=cmd_run)

    p_complete = sub.add_parser("complete", help="Mark an agent/human stage complete and validate artifacts")
    p_complete.add_argument("--run", required=True)
    p_complete.add_argument("--stage", required=True)
    p_complete.add_argument("--artifact", action="append", default=[])
    p_complete.add_argument("--note", default=None)
    p_complete.set_defaults(func=cmd_complete)

    p_rerun = sub.add_parser("rerun", help="Reset a stage to pending and invalidate downstream stages")
    p_rerun.add_argument("--run", required=True)
    p_rerun.add_argument("--stage", required=True)
    p_rerun.add_argument("--force", action="store_true")
    p_rerun.set_defaults(func=cmd_rerun)

    p_adopt = sub.add_parser("adopt", help="Adopt a legacy run directory without modifying its media/reports")
    p_adopt.add_argument("legacy_dir")
    p_adopt.add_argument("--mode", choices=VALID_MODES, required=True)
    p_adopt.add_argument("--run-id", default=None)
    p_adopt.add_argument("--targets", action="append", default=[])
    p_adopt.add_argument("--profile", default="gpu", choices=["gpu", "balanced", "cpu"])
    p_adopt.set_defaults(func=cmd_adopt)

    p_lock = sub.add_parser("lock-upstreams", help="Verify or accept pinned upstream skill hashes")
    p_lock.add_argument("--accept", action="store_true")
    p_lock.add_argument("--skill", action="append", default=[])
    p_lock.add_argument("--json", action="store_true")
    p_lock.set_defaults(func=cmd_lock_upstreams)
    return parser


def main(argv: list[str] | None = None) -> int:
    configure_stdio()
    parser = build_parser()
    args = parser.parse_args(argv)
    return int(args.func(args))


if __name__ == "__main__":
    raise SystemExit(main())
