#!/usr/bin/env python3
"""Pre-render cinematic craft, card fidelity/usage & performance gate (v4).

Checks:
  1. GPU Texture Limit (`<= 4096px`): scans all PNG/JPEG/WEBP images under `<remotion-dir>/public/`
     in pure Python stdlib. Any texture > 4096px wide or tall -> FAIL (`OVERSIZED_TEXTURE`).
  2. Real Component Usage Gate: scans `<remotion-dir>/src/scenes/*.tsx` (or shot files).
     Every scene must genuinely import AND render at least one Shotcraft cinematic component
     (`PageCam`, `Stage`, `SpeedBlur`, `TextReveal`, `DigitRoll`, `ClipCard`, `Sheen`, `GridFloor`,
     `PageCam2D`, `DesignStage`) OR a real copied `cards/*` / `demos/*` component.
     Hand-written bare `<div>` scenes with zero real components -> FAIL (`BARE_DIV_SCENE`).
  3. Shotcraft Engine Presence: ensures the project as a whole actually integrates Shotcraft
     camera/polish/look/demo primitives (unless `--allow-legacy-cards-only` is explicitly passed).
  4. Project-owned Card Gate: when `src/cards/*.tsx` exists, each card must match a pinned
     `video-talkcraft/template/cards/<slug>.tsx` (normalized similarity >= 0.55) AND be imported
     and referenced by a non-card source file. This deliberately does not depend on the upstream
     card_lint.py, which can be replaced by skills-manager updates.
  5. Mode-specific checks: in `--mode github`, verifies `src/workbench.ts` exists for the workbench.
  6. Optional JSON report via `--report` for the orchestrator.
"""
from __future__ import annotations

import argparse
import difflib
import json
import re
import struct
import sys
from datetime import datetime, timezone
from pathlib import Path

_SKILL_ROOT = Path(__file__).resolve().parent.parent
if str(_SKILL_ROOT) not in sys.path:
    sys.path.insert(0, str(_SKILL_ROOT))
from runtime.upstreams import find_skill_dir  # noqa: E402

CARD_SIMILARITY_THRESHOLD = 0.55
SHOTCRAFT_IDENTIFIERS = {
    "PageCam",
    "PageCam2D",
    "Stage",
    "SpeedBlur",
    "TextReveal",
    "DigitRoll",
    "ClipCard",
    "Sheen",
    "GridFloor",
    "DesignStage",
    "ShotcraftBackdrop",
}


def configure_stdio() -> None:
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            try:
                stream.reconfigure(encoding="utf-8", errors="replace")
            except Exception:
                pass


def read_image_dimensions(path: Path) -> tuple[int, int] | None:
    """Read (width, height) of PNG, JPEG, or WEBP without external libraries."""
    try:
        with path.open("rb") as fh:
            head = fh.read(64)
            if len(head) < 24:
                return None
            # PNG
            if head[:8] == b"\x89PNG\r\n\x1a\n":
                w, h = struct.unpack(">II", head[16:24])
                return int(w), int(h)
            # WEBP
            if head[:4] == b"RIFF" and head[8:12] == b"WEBP":
                chunk = head[12:16]
                if chunk == b"VP8 " and len(head) >= 30:
                    w, h = struct.unpack("<HH", head[26:30])
                    return w & 0x3FFF, h & 0x3FFF
                if chunk == b"VP8L" and len(head) >= 25:
                    b0, b1, b2, b3 = head[21:25]
                    w = 1 + (((b1 & 0x3F) << 8) | b0)
                    h = 1 + (((b3 & 0x0F) << 10) | (b2 << 2) | ((b1 & 0xC0) >> 6))
                    return w, h
                if chunk == b"VP8X" and len(head) >= 30:
                    w = 1 + int.from_bytes(head[24:27], "little")
                    h = 1 + int.from_bytes(head[27:30], "little")
                    return w, h
            # JPEG
            if head[:2] == b"\xff\xd8":
                fh.seek(2)
                while True:
                    marker = fh.read(2)
                    if len(marker) < 2 or marker[0] != 0xFF:
                        break
                    while marker[1] == 0xFF:
                        b = fh.read(1)
                        if not b:
                            return None
                        marker = bytes([0xFF, b[0]])
                    mtype = marker[1]
                    if mtype in (0xD8, 0xD9):
                        continue
                    seg_len_bytes = fh.read(2)
                    if len(seg_len_bytes) < 2:
                        break
                    seg_len = struct.unpack(">H", seg_len_bytes)[0]
                    if mtype in (0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF):
                        sof = fh.read(5)
                        if len(sof) == 5:
                            _, h, w = struct.unpack(">BHH", sof)
                            return int(w), int(h)
                        break
                    fh.seek(seg_len - 2, 1)
    except OSError:
        return None
    return None


def strip_comments(code: str) -> str:
    code = re.sub(r"/\*.*?\*/", "", code, flags=re.S)
    code = re.sub(r"//[^\n]*", "", code)
    return code


def analyze_scene_file(path: Path) -> dict[str, list[str]]:
    code = strip_comments(path.read_text(encoding="utf-8", errors="replace"))
    import_re = re.compile(r"import\s+(?!type\b)([^;'\"]+?)\s+from\s+['\"]([^'\"]+)['\"]")

    shotcraft_used: list[str] = []
    cards_used: list[str] = []
    demos_used: list[str] = []

    body = import_re.sub("", code)
    for m in import_re.finditer(code):
        clause, mod = m.group(1), m.group(2)
        cleaned = re.sub(r"\btype\s+\w+(?:\s+as\s+\w+)?", "", clause)
        cleaned = re.sub(r"\w+\s+as\s+(\w+)", r"\1", cleaned)
        idents = [i for i in re.findall(r"[A-Za-z_$][\w$]*", cleaned) if i not in ("as", "type")]
        active = [i for i in idents if re.search(rf"<\s*{re.escape(i)}\b|\b{re.escape(i)}\s*\(", body)]
        if not active:
            continue
        if "shotcraft" in mod or "_fixtures" in mod or "assets/lib" in mod:
            shotcraft_used.extend(active)
        elif "/cards/" in mod or mod.startswith("./cards/"):
            cards_used.extend(active)
        elif "/demos/" in mod or mod.startswith("./demos/"):
            demos_used.extend(active)
        else:
            for ident in active:
                if ident in SHOTCRAFT_IDENTIFIERS:
                    shotcraft_used.append(ident)

    return {
        "shotcraft": sorted(set(shotcraft_used)),
        "cards": sorted(set(cards_used)),
        "demos": sorted(set(demos_used)),
    }


def _normalize_ws(text: str) -> str:
    return re.sub(r"\s+", " ", text).strip()


def _non_card_sources(src_dir: Path) -> list[tuple[Path, str]]:
    cards_dir = (src_dir / "cards").resolve()
    sources: list[tuple[Path, str]] = []
    for ext in ("*.tsx", "*.ts"):
        for path in sorted(src_dir.rglob(ext)):
            resolved = path.resolve()
            if cards_dir in resolved.parents or "node_modules" in resolved.parts:
                continue
            try:
                raw = path.read_text(encoding="utf-8", errors="replace")
            except OSError:
                continue
            sources.append((path, strip_comments(raw)))
    return sources


def _find_card_usages(slug: str, sources: list[tuple[Path, str]]) -> list[str]:
    """Return non-card source files that import a card and use an imported binding."""
    escaped = re.escape(slug)
    import_re = re.compile(
        rf"import\s+(?!type\b)([^;'\"]+?)\s+from\s+['\"][^'\"]*cards/{escaped}(?:\.tsx)?['\"]"
    )
    side_effect_re = re.compile(rf"import\s+['\"][^'\"]*cards/{escaped}(?:\.tsx)?['\"]")
    used_in: list[str] = []
    for path, content in sources:
        bindings: list[str] = []
        for match in import_re.finditer(content):
            clause = match.group(1).strip()
            cleaned = re.sub(r"\btype\s+\w+(?:\s+as\s+\w+)?", "", clause)
            cleaned = re.sub(r"\w+\s+as\s+(\w+)", r"\1", cleaned)
            for ident in re.findall(r"[A-Za-z_$][\w$]*", cleaned):
                if ident not in ("as", "type") and ident not in bindings:
                    bindings.append(ident)
        if bindings:
            body = import_re.sub("", content)
            if any(re.search(rf"(?<![\w$.]){re.escape(b)}(?![\w$])", body) for b in bindings):
                used_in.append(path.name)
                continue
        # Side-effect-only imports do not mount a card; dynamic import references are detected
        # when the file also contains a callable import expression for that card.
        if side_effect_re.search(content) and re.search(r"import\s*\(", content):
            used_in.append(path.name)
    return used_in


def audit_cards(src_dir: Path, talkcraft_root: Path | None) -> dict[str, object]:
    """Evaluate project-owned cards against pinned upstream templates and scene usage."""
    cards_dir = src_dir / "cards"
    result: dict[str, object] = {
        "present": cards_dir.is_dir(),
        "talkcraft_root": str(talkcraft_root) if talkcraft_root else None,
        "checked": [],
        "fails": [],
        "warns": [],
    }
    if not cards_dir.is_dir():
        return result
    card_files = sorted(p for p in cards_dir.glob("*.tsx") if p.is_file())
    if not card_files:
        result["fails"].append("EMPTY_CARDS_DIR: src/cards exists but contains no .tsx cards")
        return result
    if talkcraft_root is None or not (talkcraft_root / "template" / "cards").is_dir():
        result["fails"].append(
            "TALKCRAFT_TEMPLATE_ROOT_MISSING: cannot verify card fidelity without video-talkcraft/template/cards"
        )
        return result
    sources = _non_card_sources(src_dir)
    templates_dir = talkcraft_root / "template" / "cards"
    for card in card_files:
        slug = card.stem
        template = templates_dir / f"{slug}.tsx"
        entry: dict[str, object] = {"slug": slug, "file": card.name, "template": str(template), "similarity": None, "usages": []}
        if not template.is_file():
            result["fails"].append(
                f"CARD_TEMPLATE_MISSING: {card.name} has no template {slug}.tsx in pinned video-talkcraft/template/cards"
            )
            result["checked"].append(entry)
            continue
        try:
            ratio = difflib.SequenceMatcher(
                None,
                _normalize_ws(template.read_text(encoding="utf-8", errors="replace")),
                _normalize_ws(card.read_text(encoding="utf-8", errors="replace")),
            ).ratio()
        except OSError as exc:
            result["fails"].append(f"CARD_READ_FAILED: {card.name}: {exc}")
            result["checked"].append(entry)
            continue
        entry["similarity"] = round(ratio, 4)
        usages = _find_card_usages(slug, sources)
        entry["usages"] = usages
        result["checked"].append(entry)
        if ratio < CARD_SIMILARITY_THRESHOLD:
            result["fails"].append(
                f"CARD_FIDELITY_FAIL: {card.name} similarity {ratio:.2f} < {CARD_SIMILARITY_THRESHOLD:.2f}"
            )
        if not usages:
            result["fails"].append(
                f"UNUSED_CARD: {card.name} (similarity {ratio:.2f}) is not imported and rendered by any scene/entry file"
            )
    return result


def main() -> int:
    configure_stdio()
    parser = argparse.ArgumentParser(
        description="Verify <=4096px textures, real Shotcraft usage, and project-owned card fidelity/mount gates."
    )
    parser.add_argument("--remotion-dir", type=Path, required=True, help="Path to Remotion directory (containing src/ & public/)")
    parser.add_argument("--mode", choices=["weekly", "github"], default="weekly")
    parser.add_argument("--max-texture-px", type=int, default=4096)
    parser.add_argument("--allow-no-workbench", action="store_true", help="Do not fail if src/workbench.ts is not written yet")
    parser.add_argument("--talkcraft-root", type=Path, default=None, help="Pinned video-talkcraft root for card templates")
    parser.add_argument("--report", type=Path, default=None, help="Write a JSON gate report")
    args = parser.parse_args()

    rem_dir = args.remotion_dir
    pub_dir = rem_dir / "public"
    src_dir = rem_dir / "src"

    fails: list[str] = []
    warns: list[str] = []

    # 1. Texture <= 4096px scan
    img_count = 0
    if pub_dir.is_dir():
        for p in sorted(pub_dir.rglob("*")):
            if not p.is_file() or p.suffix.lower() not in (".png", ".jpg", ".jpeg", ".webp"):
                continue
            dims = read_image_dimensions(p)
            if not dims:
                continue
            img_count += 1
            w, h = dims
            rel = p.relative_to(pub_dir)
            if w > args.max_texture_px or h > args.max_texture_px:
                fails.append(
                    f"OVERSIZED_TEXTURE: public/{rel} is {w}x{h}px (> {args.max_texture_px}px GPU texture limit; slice via capture_webpage.py)"
                )

    # 2. Scene real component audit
    scenes_dir = src_dir / "scenes"
    scene_files = sorted(p for p in scenes_dir.glob("*.tsx") if p.name != "index.ts") if scenes_dir.is_dir() else []
    if not scene_files and src_dir.is_dir():
        scene_files = sorted(
            p
            for p in src_dir.glob("*.tsx")
            if p.stem not in ("Root", "Main", "Subtitles", "Environment", "workbench", "camera", "backdrop", "life", "schematic", "transitions", "ui")
        )

    if not scene_files:
        fails.append(f"NO_SCENES_FOUND: Could not find scene TSX files under {src_dir}")

    total_shotcraft_scenes = 0
    for sf in scene_files:
        usage = analyze_scene_file(sf)
        has_any = bool(usage["shotcraft"] or usage["cards"] or usage["demos"])
        if usage["shotcraft"] or usage["demos"]:
            total_shotcraft_scenes += 1
        if not has_any:
            fails.append(
                f"BARE_DIV_SCENE: {sf.name} imports/renders ZERO Shotcraft primitives, demos, or template cards (hand-rolled PPT div)"
            )
        else:
            tags = usage["shotcraft"] + [f"demo:{d}" for d in usage["demos"]] + [f"card:{c}" for c in usage["cards"]]
            print(f"[CRAFT] OK   {sf.name}: {', '.join(tags)}")

    if scene_files and total_shotcraft_scenes == 0:
        fails.append(
            "NO_SHOTCRAFT_ENGINE: Zero scenes use video-shotcraft primitives (PageCam / Stage / SpeedBlur / TextReveal / DigitRoll / demos/*)"
        )

    # 3. Mode-specific check
    if args.mode == "github" and not args.allow_no_workbench:
        if not (src_dir / "workbench.ts").is_file() and not (src_dir / "workbench.tsx").is_file():
            fails.append("MISSING_WORKBENCH_MANIFEST: --mode github requires src/workbench.ts for video-shotcraft 5198 workbench")

    # 4. GPU config check
    cfg_file = rem_dir / "remotion.config.ts"
    if cfg_file.is_file():
        cfg_txt = cfg_file.read_text(encoding="utf-8", errors="replace")
        if "angle" not in cfg_txt:
            warns.append("remotion.config.ts does not enable `angle` OpenGL renderer (RTX GPU idle)")
    else:
        warns.append("remotion.config.ts missing (run scaffold_shotcraft_kit.py)")

    # 5. Project-owned card gate (does not call upstream card_lint.py)
    talkcraft_root = args.talkcraft_root or find_skill_dir("video-talkcraft")
    card_result = audit_cards(src_dir, talkcraft_root)
    for fail in card_result["fails"]:
        fails.append(str(fail))
    for entry in card_result["checked"]:
        if entry["usages"]:
            print(
                f"[CARD] OK   {entry['file']}: similarity={entry['similarity']} usages={', '.join(entry['usages'])}"
            )
    if card_result["present"] and not card_result["fails"]:
        print(f"[CARD] checked {len(card_result['checked'])} card(s) against {card_result['talkcraft_root']}")
    elif not card_result["present"]:
        print("[CARD] src/cards not present; card gate not applicable (Shotcraft/demos gate still enforced)")

    print(
        f"\n=== verify_scene_craft summary (images={img_count}, scenes={len(scene_files)}, "
        f"shotcraft_scenes={total_shotcraft_scenes}, cards={len(card_result['checked'])}) ==="
    )
    for w in warns:
        print(f"  WARN: {w}")
    for f in fails:
        print(f"  FAIL: {f}")
    print(f"Status: {'FAIL' if fails else 'PASS'} ({len(fails)} fail, {len(warns)} warn)")
    if args.report:
        payload = {
            "schema_version": 1,
            "checked_at": datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z"),
            "mode": args.mode,
            "remotion_dir": str(rem_dir.resolve()),
            "images": img_count,
            "scenes": len(scene_files),
            "shotcraft_scenes": total_shotcraft_scenes,
            "cards": card_result,
            "fails": fails,
            "warns": warns,
            "status": "fail" if fails else "pass",
        }
        args.report.parent.mkdir(parents=True, exist_ok=True)
        args.report.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return 1 if fails else 0


if __name__ == "__main__":
    raise SystemExit(main())
