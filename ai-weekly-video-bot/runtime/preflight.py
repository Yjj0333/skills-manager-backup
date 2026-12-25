"""Mode-aware environment preflight.

This module never instantiates Playwright and never launches a browser. It only
inspects installed metadata, filesystem locations and short version commands.
"""
from __future__ import annotations

import argparse
import importlib.util
import json
import os
import platform
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Any

try:
    import tomllib
except ModuleNotFoundError:  # pragma: no cover - Python < 3.11 fallback
    tomllib = None  # type: ignore[assignment]

from .paths import SKILL_ROOT, WORKSPACE_ROOT, configure_stdio, utc_now
from .upstreams import candidate_skill_roots, load_lock, resolve_dependency, verify_skill


DEPENDENCIES_PATH = SKILL_ROOT / "config" / "dependencies.toml"


def load_dependencies(path: Path | None = None) -> dict[str, Any]:
    target = path or DEPENDENCIES_PATH
    if tomllib is None:
        raise RuntimeError("Python 3.11+ tomllib is required")
    with target.open("rb") as fh:
        return tomllib.load(fh)


def parse_for_spec(spec: str | None) -> tuple[list[str], list[str]]:
    """Parse 'mode=weekly,publish=douyin,youtube' or 'weekly,publish'."""
    if not spec:
        return ["weekly"], []
    text = spec.strip()
    publish_targets: list[str] = []
    modes: list[str] = []
    if "publish=" in text:
        before, after = text.split("publish=", 1)
        publish_targets = [x.strip() for x in after.split(",") if x.strip() and x.strip() != "publish"]
        if publish_targets or "publish" in before.split(","):
            modes.append("publish")
        before = before.replace("mode=", "")
        modes.extend(x.strip() for x in before.split(",") if x.strip() and x.strip() not in ("publish", "mode"))
    else:
        for token in text.split(","):
            token = token.strip().replace("mode=", "")
            if token:
                modes.append(token)
    # de-dup preserving order
    seen: set[str] = set()
    modes = [m for m in modes if not (m in seen or seen.add(m))]
    return modes, publish_targets


def _find_browser_caches() -> list[str]:
    candidates: list[Path] = []
    env_path = os.environ.get("PLAYWRIGHT_BROWSERS_PATH")
    if env_path:
        candidates.append(Path(env_path).expanduser())
    home = Path.home()
    if os.name == "nt":
        local = os.environ.get("LOCALAPPDATA")
        if local:
            candidates.append(Path(local) / "ms-playwright")
            candidates.append(Path(local) / "patchright")
    candidates.extend(
        [
            home / ".cache" / "ms-playwright",
            home / ".cache" / "patchright",
        ]
    )
    found: list[str] = []
    for base in candidates:
        try:
            if base.is_dir() and any(p.name.lower().startswith(("chromium", "chrome")) for p in base.iterdir()):
                found.append(str(base))
        except OSError:
            continue
    return found


def _tool_version(name: str, executable: str, *, timeout: int = 6) -> str | None:
    if name == "python":
        return platform.python_version()
    probe_args = {
        "node": ["--version"],
        "npm": ["--version"],
        "ffmpeg": ["-version"],
        "ffprobe": ["-version"],
        "uv": ["--version"],
        "git": ["--version"],
    }.get(name)
    if not probe_args:
        return None
    try:
        proc = subprocess.run(
            [executable, *probe_args],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=timeout,
            check=False,
        )
    except Exception:
        return None
    text = (proc.stdout or proc.stderr or "").strip().splitlines()
    if not text:
        return None
    first = text[0].strip()
    return first[:160]


def _module_available(name: str) -> bool:
    try:
        return importlib.util.find_spec(name) is not None
    except Exception:
        return False


def _disk_free_gb(path: Path) -> float:
    try:
        anchor = path if path.exists() else (path.anchor or ".")
        return round(shutil.disk_usage(anchor).free / (1024**3), 2)
    except Exception:
        return -1.0


def build_report(
    for_spec: str | None = None,
    *,
    allow_drift: bool = False,
    cwd: Path | None = None,
) -> dict[str, Any]:
    cwd = cwd or Path.cwd()
    deps = load_dependencies()
    lock = load_lock()
    modes, publish_targets = parse_for_spec(for_spec)
    known_modes = deps.get("modes", {})
    unknown_modes = [m for m in modes if m not in known_modes]

    required_skills: list[str] = []
    required_python: list[str] = []
    required_tools: list[str] = []
    for mode in modes:
        cfg = known_modes.get(mode, {})
        for value, target in (
            (cfg.get("required_skills", []), required_skills),
            (cfg.get("required_python", []), required_python),
            (cfg.get("required_tools", []), required_tools),
        ):
            for item in value:
                if item not in target:
                    target.append(item)

    blocking_errors: list[str] = []
    warnings: list[str] = []
    setup_hints: list[str] = []
    if unknown_modes:
        blocking_errors.append(f"Unknown mode(s): {', '.join(unknown_modes)}")

    # Tools
    cli_tools: dict[str, Any] = {}
    versions: dict[str, str | None] = {"python_runtime": platform.python_version()}
    all_tools = ["node", "npm", "python", "ffmpeg", "ffprobe", "uv", "edge-tts", "git"]
    for tool in all_tools:
        path = shutil.which(tool)
        cli_tools[tool] = path or "MISSING"
        if path:
            versions[tool] = _tool_version(tool, path)
        if tool in required_tools and not path:
            msg = f"Missing required CLI tool: {tool}"
            blocking_errors.append(msg)
    for tool in required_tools:
        if not cli_tools.get(tool) or cli_tools.get(tool) == "MISSING":
            setup_hints.append(f"安装并确保 PATH 中可调用 `{tool}`")

    default_bash = shutil.which("bash")
    git_exe = shutil.which("git")
    git_bash: str | None = None
    candidates: list[Path] = []
    if git_exe:
        resolved_git = Path(git_exe).resolve()
        candidates.append(resolved_git.parent.parent / "bin" / "bash.exe")
    candidates.extend(
        [
            Path(r"E:\Development\Git\bin\bash.exe"),
            Path(r"C:\Program Files\Git\bin\bash.exe"),
            Path(r"C:\Program Files (x86)\Git\bin\bash.exe"),
        ]
    )
    for cand in candidates:
        if cand.is_file():
            git_bash = str(cand)
            break
    cli_tools["bash_default"] = default_bash or "MISSING"
    cli_tools["git_bash"] = git_bash or "MISSING"
    if default_bash and "system32" in default_bash.lower() and "bash.exe" in default_bash.lower():
        warnings.append(
            f"Default `bash` is WSL ({default_bash}); invoke Git Bash explicitly at `{git_bash}` when a .sh script is required."
        )

    # Python modules: metadata only, no import side effects.
    python_modules: dict[str, str] = {}
    for mod in ("edge_tts", "requests", "dotenv", "trafilatura", "playwright", "numpy"):
        ok = _module_available(mod)
        python_modules[mod] = "OK" if ok else "MISSING"
    for mod in required_python:
        if not _module_available(mod):
            msg = f"Missing required Python module: {mod}"
            blocking_errors.append(msg)
            pip_name = {"edge_tts": "edge-tts"}.get(mod, mod)
            setup_hints.append(f"`python -m pip install {pip_name}`")

    # Skills + upstream drift
    aliases = deps.get("aliases", {})
    resolved_skills: dict[str, Any] = {}
    checked_actual: set[str] = set()
    for logical in required_skills:
        resolved = resolve_dependency(logical, aliases)
        actual = resolved.get("resolved_name")
        resolved_skills[logical] = {
            "resolved_name": actual,
            "path": str(resolved["path"]) if resolved.get("path") else None,
            "tried": resolved.get("tried", []),
            "status": "ok" if actual else "missing",
        }
        if not actual:
            msg = f"Required skill missing: {logical} (tried {', '.join(resolved.get('tried', []))})"
            blocking_errors.append(msg)
            setup_hints.append(f"通过 skills-manager 安装并启用 `{logical}`，或设置对应 VIDEO_BOT_SKILL_* 覆盖")
        else:
            checked_actual.add(actual)

    upstream_status: dict[str, Any] = {}
    for name, entry in lock.get("skills", {}).items():
        status = verify_skill(name, lock)
        upstream_status[name] = status
        if status["status"] == "drift":
            msg = f"UPSTREAM_DRIFT: {name} changed critical files: {', '.join(sorted(status['mismatches']))}"
            if name in checked_actual and not allow_drift:
                blocking_errors.append(msg)
                setup_hints.append(
                    f"验证兼容性后运行 `python scripts/video_bot.py lock-upstreams --accept --skill {name}`；仅确认无影响时可加 --allow-drift"
                )
            else:
                warnings.append(msg)
        elif status["status"] == "missing":
            warnings.append(f"Tracked upstream skill not installed: {name}")

    if "publish" in modes:
        publisher_skill = WORKSPACE_ROOT / "social-video-publisher" / "SKILL.md"
        resolved_skills["social-video-publisher"] = {
            "resolved_name": "social-video-publisher" if publisher_skill.is_file() else None,
            "path": str(publisher_skill.parent) if publisher_skill.is_file() else None,
            "status": "ok" if publisher_skill.is_file() else "missing",
        }
        if not publisher_skill.is_file():
            blocking_errors.append("social-video-publisher skill not found in workspace")
            setup_hints.append("创建或安装工作区 `social-video-publisher` Skill")
        if publish_targets:
            supported = {"douyin", "youtube", "xiaohongshu"}
            unknown_targets = [t for t in publish_targets if t not in supported]
            if unknown_targets:
                warnings.append(f"Publisher targets without a first-party profile yet: {', '.join(unknown_targets)}")

    # Runtime hints
    talkcraft = upstream_status.get("video-talkcraft", {})
    talkcraft_candidates: list[Path] = []
    if talkcraft.get("path"):
        talkcraft_candidates.append(Path(str(talkcraft["path"])))
    talkcraft_candidates.extend(candidate_skill_roots("video-talkcraft"))
    runtime_node_modules = any((p / "runtime" / "node_modules").is_dir() for p in talkcraft_candidates)
    browser_caches = _find_browser_caches()
    runtimes = {
        "video_talkcraft_node_modules": runtime_node_modules,
        "browser_caches": browser_caches,
        "browser_cache_found": bool(browser_caches),
        "playwright_probe": "metadata-only (driver not launched)",
    }
    if not runtime_node_modules and "video-talkcraft" in checked_actual:
        warnings.append("video-talkcraft runtime/node_modules is not initialized")
    if not browser_caches and ("weekly" in modes or "github" in modes):
        warnings.append("No Playwright/Patchright browser cache found; webpage capture may need `playwright install chromium`")

    optional_keys: dict[str, bool] = {
        "FISH_AUDIO_API_KEY": bool(os.getenv("FISH_AUDIO_API_KEY") or os.getenv("FISH_API_KEY")),
        "LOCAL_TTS_URL": bool(os.getenv("LOCAL_TTS_URL")),
        "PEXELS_API_KEY": bool(os.getenv("PEXELS_API_KEY")),
        "PIXABAY_API_KEY": bool(os.getenv("PIXABAY_API_KEY")),
    }

    disk_free = {"workspace": _disk_free_gb(cwd), "system_C": _disk_free_gb(Path("C:/"))}
    if 0 <= disk_free["workspace"] < 5.0:
        warnings.append(f"Workspace disk free space low: {disk_free['workspace']} GB (< 5 GB recommended)")

    return {
        "schema_version": 1,
        "checked_at": utc_now(),
        "for": for_spec or "weekly",
        "modes_checked": modes,
        "publish_targets": publish_targets,
        "status": "blocked" if blocking_errors else "ready",
        "blocking_errors": blocking_errors,
        "warnings": warnings,
        "setup_hints": list(dict.fromkeys(setup_hints)),
        "cli_tools": cli_tools,
        "python_modules": python_modules,
        "versions": versions,
        "resolved_skills": resolved_skills,
        "upstream_status": upstream_status,
        "runtimes": runtimes,
        "optional_keys": optional_keys,
        "disk_free_gb": disk_free,
    }


def print_report(report: dict[str, Any]) -> None:
    print("=== ai-weekly-video-bot Preflight ===")
    print(f"checked_at: {report['checked_at']} | modes: {', '.join(report['modes_checked']) or '-'}")
    print("\n[skills]")
    for logical, info in report["resolved_skills"].items():
        print(f"  {logical}: {info['status']} -> {info.get('resolved_name') or 'MISSING'}")
        if info.get("path"):
            print(f"    path: {info['path']}")
    print("\n[upstreams]")
    for name, info in report["upstream_status"].items():
        print(f"  {name}: {info['status']} rev={info.get('revision') or 'n/a'}")
        for rel in info.get("mismatches", {}):
            print(f"    changed: {rel}")
    print("\n[runtimes]")
    for key, value in report["runtimes"].items():
        print(f"  {key}: {value}")
    print("\n[python_modules]")
    print("  " + ", ".join(f"{k}={v}" for k, v in report["python_modules"].items()))
    if report["warnings"]:
        print("\n[warnings]")
        for item in report["warnings"]:
            print(f"  WARN: {item}")
    if report["blocking_errors"]:
        print("\n[blocking_errors]")
        for item in report["blocking_errors"]:
            print(f"  FAIL: {item}")
    if report["setup_hints"]:
        print("\n[setup_hints]")
        for item in report["setup_hints"]:
            print(f"  - {item}")
    print(f"\nStatus: {report['status'].upper()}")


def main(argv: list[str] | None = None) -> int:
    configure_stdio()
    parser = argparse.ArgumentParser(description="Mode-aware preflight for ai-weekly-video-bot.")
    parser.add_argument("--for", dest="for_spec", default=None, help="e.g. weekly or mode=weekly,publish=douyin,youtube")
    parser.add_argument("--json", action="store_true", help="Print JSON report")
    parser.add_argument("--allow-drift", action="store_true", help="Report upstream drift without blocking")
    args = parser.parse_args(argv)
    report = build_report(args.for_spec, allow_drift=args.allow_drift)
    if args.json:
        print(json.dumps(report, ensure_ascii=False, indent=2))
    else:
        print_report(report)
    return 1 if report["blocking_errors"] else 0


if __name__ == "__main__":
    raise SystemExit(main())
