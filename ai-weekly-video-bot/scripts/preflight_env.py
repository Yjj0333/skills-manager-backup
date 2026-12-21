#!/usr/bin/env python3
"""Environment & automation readiness preflight check for ai-weekly-video-bot on Windows."""
from __future__ import annotations

import argparse
import importlib
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path


def configure_stdio() -> None:
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            try:
                stream.reconfigure(encoding="utf-8", errors="replace")
            except Exception:
                pass


def find_git_bash() -> str | None:
    git_exe = shutil.which("git")
    candidates = [
        Path(r"E:\Development\Git\bin\bash.exe"),
        Path(r"C:\Program Files\Git\bin\bash.exe"),
        Path(r"C:\Program Files (x86)\Git\bin\bash.exe"),
    ]
    if git_exe:
        p = Path(git_exe).resolve()
        # Usually <GitRoot>/cmd/git.exe -> <GitRoot>/bin/bash.exe
        candidates.insert(0, p.parent.parent / "bin" / "bash.exe")
    for c in candidates:
        if c.is_file():
            return str(c)
    return None


def disk_free_gb(path: Path) -> float:
    try:
        usage = shutil.disk_usage(path if path.exists() else path.anchor or ".")
        return round(usage.free / (1024**3), 2)
    except Exception:
        return -1.0


def main() -> int:
    configure_stdio()
    parser = argparse.ArgumentParser(description="Preflight check for ai-weekly-video-bot automation.")
    parser.add_argument("--json", action="store_true", help="Output JSON report")
    args = parser.parse_args()

    home = Path.home()
    report: dict[str, object] = {
        "cli_tools": {},
        "python_packages": {},
        "skills": {},
        "runtimes": {},
        "optional_keys": {},
        "disk_free_gb": {},
        "warnings": [],
        "blocking_errors": [],
    }

    # 1. CLI tools
    for tool in ("node", "npm", "python", "ffmpeg", "ffprobe", "uv", "edge-tts", "git"):
        path = shutil.which(tool)
        report["cli_tools"][tool] = path or "MISSING"
        if not path and tool in ("node", "python", "ffmpeg", "ffprobe", "edge-tts"):
            report["blocking_errors"].append(f"Missing required CLI tool: {tool}")

    default_bash = shutil.which("bash")
    git_bash = find_git_bash()
    report["cli_tools"]["bash_default"] = default_bash or "MISSING"
    report["cli_tools"]["git_bash"] = git_bash or "MISSING"
    if default_bash and "system32" in default_bash.lower() and git_bash:
        report["warnings"].append(
            f"Default `bash` points to WSL ({default_bash}); invoke Git Bash explicitly at `{git_bash}` for .sh scripts."
        )

    # 2. Python packages
    for mod in ("edge_tts", "requests", "dotenv", "trafilatura", "playwright", "numpy"):
        try:
            importlib.import_module(mod)
            report["python_packages"][mod] = "OK"
        except Exception:
            report["python_packages"][mod] = "MISSING"
            if mod in ("edge_tts", "requests", "trafilatura", "playwright"):
                report["warnings"].append(f"Python package missing: {mod}")

    # 3. Skills check
    skill_names = (
        "ai-weekly-video-bot",
        "ai-news-skill",
        "video-talkcraft",
        "anything2explainer",
        "video-shotcraft",
        "humanizer-zh",
    )
    for name in skill_names:
        found = None
        for root in (
            home / ".gemini" / "config" / "skills",
            home / ".skills-manager" / "skills",
            Path.cwd() / ".agents" / "skills",
        ):
            if (root / name / "SKILL.md").is_file():
                found = str(root / name)
                break
        report["skills"][name] = found or "MISSING"
        if not found and name in ("ai-weekly-video-bot", "ai-news-skill", "video-talkcraft", "anything2explainer"):
            report["blocking_errors"].append(f"Required skill missing: {name}")

    # 4. Runtimes (video-talkcraft node_modules + Remotion headless shell + Playwright Chromium)
    vt_rt = home / ".gemini" / "config" / "skills" / "video-talkcraft" / "runtime"
    report["runtimes"]["video_talkcraft_node_modules"] = (vt_rt / "node_modules").is_dir()
    report["runtimes"]["video_talkcraft_remotion_browser"] = (
        vt_rt / "node_modules" / ".remotion" / "chrome-headless-shell"
    ).is_dir()
    if not report["runtimes"]["video_talkcraft_node_modules"]:
        report["warnings"].append("video-talkcraft/runtime/node_modules not initialized yet")

    pw_browser_ok = False
    try:
        from playwright.sync_api import sync_playwright

        with sync_playwright() as p:
            pw_browser_ok = Path(p.chromium.executable_path).is_file()
    except Exception:
        pw_browser_ok = False
    report["runtimes"]["playwright_chromium"] = pw_browser_ok
    if not pw_browser_ok:
        report["warnings"].append("Playwright Chromium browser binary not installed")

    # 5. Optional keys / configs
    vt_env = home / ".gemini" / "config" / "skills" / "video-talkcraft" / ".env"
    news_cfg = home / ".gemini" / "config" / "skills" / "ai-news-skill" / "config.yaml"
    report["optional_keys"] = {
        "FISH_AUDIO_API_KEY": bool(os.getenv("FISH_AUDIO_API_KEY") or os.getenv("FISH_API_KEY") or vt_env.is_file()),
        "LOCAL_TTS_URL": bool(os.getenv("LOCAL_TTS_URL")),
        "PEXELS_API_KEY": bool(os.getenv("PEXELS_API_KEY")),
        "PIXABAY_API_KEY": bool(os.getenv("PIXABAY_API_KEY")),
        "ai_news_config_yaml": news_cfg.is_file(),
    }

    # 6. Disk free space
    cwd_free = disk_free_gb(Path.cwd())
    c_free = disk_free_gb(Path("C:/"))
    report["disk_free_gb"] = {"workspace": cwd_free, "system_C": c_free}
    if 0 <= cwd_free < 5.0:
        report["warnings"].append(f"Workspace disk free space low: {cwd_free} GB (< 5 GB recommended)")

    if args.json:
        print(json.dumps(report, ensure_ascii=False, indent=2))
    else:
        print("=== ai-weekly-video-bot Preflight Report ===")
        for section in ("cli_tools", "python_packages", "runtimes", "skills", "optional_keys", "disk_free_gb"):
            print(f"\n[{section}]")
            for k, v in report[section].items():
                print(f"  {k}: {v}")
        if report["warnings"]:
            print("\n[warnings]")
            for w in report["warnings"]:
                print(f"  WARN: {w}")
        if report["blocking_errors"]:
            print("\n[blocking_errors]")
            for e in report["blocking_errors"]:
                print(f"  FAIL: {e}")
        print(f"\nStatus: {'FAIL' if report['blocking_errors'] else 'READY'}")

    return 1 if report["blocking_errors"] else 0


if __name__ == "__main__":
    raise SystemExit(main())
