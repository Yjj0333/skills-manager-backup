"""Resolve downstream skills and verify them against a pinned content lock."""
from __future__ import annotations

import os
import re
from pathlib import Path
from typing import Any, Iterable

from .paths import SKILL_ROOT, WORKSPACE_ROOT, atomic_write_json, read_json, sha256_file, utc_now


LOCK_PATH = SKILL_ROOT / "config" / "upstreams.lock.json"


def skill_env_name(name: str) -> str:
    return "VIDEO_BOT_SKILL_" + re.sub(r"[^A-Za-z0-9]+", "_", name).strip("_").upper()


def candidate_skill_roots(name: str) -> list[Path]:
    """Canonical order: explicit override, manager central, deployed copy, workspace fallback.

    The workspace copy is deliberately last because it may contain local generated files or
    older content; skills-manager's central library is the clean upstream source of truth.
    """
    roots: list[Path] = []
    override = os.environ.get(skill_env_name(name))
    if override:
        roots.append(Path(override).expanduser())
    home = Path.home()
    roots.extend(
        [
            home / ".skills-manager" / "skills" / name,
            home / ".gemini" / "config" / "skills" / name,
            WORKSPACE_ROOT / ".agents" / "skills" / name,
        ]
    )
    return roots


def is_skill_dir(path: Path) -> bool:
    return (path / "SKILL.md").is_file()


def find_skill_dir(name: str) -> Path | None:
    for root in candidate_skill_roots(name):
        if is_skill_dir(root):
            return root
    return None


def resolve_dependency(name: str, aliases: dict[str, list[str]] | None = None) -> dict[str, Any]:
    """Resolve a logical dependency, trying configured aliases after the exact name."""
    aliases = aliases or {}
    candidates = [name, *aliases.get(name, [])]
    tried: list[str] = []
    for candidate in candidates:
        if candidate in tried:
            continue
        tried.append(candidate)
        found = find_skill_dir(candidate)
        if found:
            return {"logical_name": name, "resolved_name": candidate, "path": found, "tried": tried}
    return {"logical_name": name, "resolved_name": None, "path": None, "tried": tried}


def load_lock(path: Path | None = None) -> dict[str, Any]:
    target = path or LOCK_PATH
    if not target.is_file():
        return {"schema_version": 1, "skills": {}}
    data = read_json(target)
    if not isinstance(data, dict) or not isinstance(data.get("skills"), dict):
        raise ValueError(f"Malformed upstream lock: {target}")
    return data


def compute_entry_hashes(skill_dir: Path, critical_files: Iterable[str]) -> dict[str, str | None]:
    out: dict[str, str | None] = {}
    for rel in critical_files:
        p = skill_dir / rel
        out[rel] = sha256_file(p) if p.is_file() else None
    return out


def verify_skill(name: str, lock: dict[str, Any] | None = None, *, resolved_dir: Path | None = None) -> dict[str, Any]:
    lock = lock or load_lock()
    entry = lock.get("skills", {}).get(name)
    path = resolved_dir or find_skill_dir(name)
    base: dict[str, Any] = {
        "name": name,
        "path": str(path) if path else None,
        "revision": entry.get("revision") if entry else None,
        "license": entry.get("license") if entry else None,
        "license_class": entry.get("license_class") if entry else None,
    }
    if entry is None:
        base.update({"status": "untracked" if path else "missing", "mismatches": {}, "missing_files": []})
        return base
    if path is None:
        base.update({"status": "missing", "mismatches": {}, "missing_files": list(entry.get("critical_files", {}))})
        return base
    mismatches: dict[str, dict[str, str | None]] = {}
    missing_files: list[str] = []
    for rel, expected in entry.get("critical_files", {}).items():
        p = path / rel
        actual = sha256_file(p) if p.is_file() else None
        if actual is None:
            missing_files.append(rel)
            mismatches[rel] = {"expected": expected, "actual": None}
        elif expected and actual != expected:
            mismatches[rel] = {"expected": expected, "actual": actual}
    base["mismatches"] = mismatches
    base["missing_files"] = missing_files
    base["status"] = "verified" if not mismatches else "drift"
    return base


def update_lock_entry(name: str, *, accept: bool = False, root: Path | None = None) -> dict[str, Any]:
    """Verify a skill, or with accept=True refresh its critical-file hashes in the lock."""
    lock = load_lock()
    entry = lock["skills"].get(name)
    if entry is None:
        raise KeyError(f"No lock entry for {name}; add metadata before accepting it.")
    status = verify_skill(name, lock, resolved_dir=root)
    if status["status"] == "missing" or not status.get("path"):
        raise FileNotFoundError(f"Skill not found for lock check: {name}")
    if accept:
        hashes: dict[str, str] = {}
        for rel in entry.get("critical_files", {}):
            p = Path(status["path"]) / rel
            if not p.is_file():
                raise FileNotFoundError(f"Critical file missing for {name}: {rel}")
            hashes[rel] = sha256_file(p)
        entry["critical_files"] = hashes
        entry["locked_at"] = utc_now()
        lock.setdefault("updated_at", utc_now())
        lock["updated_at"] = utc_now()
        atomic_write_json(LOCK_PATH, lock)
    return status


def build_initial_lock(entries: dict[str, dict[str, Any]]) -> dict[str, Any]:
    skills: dict[str, Any] = {}
    for name, meta in entries.items():
        path = find_skill_dir(name)
        if not path:
            raise FileNotFoundError(f"Cannot lock missing skill: {name}")
        critical = meta["critical_files"]
        hashes = compute_entry_hashes(path, critical)
        absent = [rel for rel, digest in hashes.items() if digest is None]
        if absent:
            raise FileNotFoundError(f"{name}: critical files missing: {absent}")
        skills[name] = {
            "source": meta["source"],
            "revision": meta["revision"],
            "license": meta["license"],
            "license_class": meta["license_class"],
            "critical_files": {rel: digest for rel, digest in hashes.items() if digest},
        }
    return {
        "schema_version": 1,
        "captured_at": utc_now(),
        "note": "Pin downstream skills. Upstream updates must pass compatibility checks before lock-upstreams --accept.",
        "skills": skills,
    }


def critical_summary(status: dict[str, Any]) -> str:
    if status["status"] == "verified":
        return f"verified rev={status.get('revision') or 'n/a'}"
    if status["status"] == "drift":
        changed = sorted((status.get("mismatches") or {}).keys())
        return f"DRIFT ({len(changed)} critical files): {', '.join(changed)}"
    return status["status"]
