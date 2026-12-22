"""关卡 1.75：卡片保真 + 真实调用 lint——动效实现必须复制自 template/cards/<slug>.tsx 且在场景中真实挂载渲染。

用法：
  python3 scripts/card_lint.py <工程src目录> [slug,slug,...] [--skip-usage]
  slug 列表给出时逐一要求存在（从 SHOTBOOK 用到的卡列出）；省略时只查
  <工程src>/cards/ 里已有的文件（此时"漏复制整张卡"查不出来，尽量传全量清单）。

判定：
  1) <工程src>/cards/<slug>.tsx 必须存在——SKILL.md ④ 的实现方式就是
     "复制 tsx 进工程改 CONFIG"，工程里没有这份文件 = 凭卡名手写了简化版
     （回弹/拍击/密度全丢、取景框括号方向画反，2026-08-30 翻车实录）→ FAIL（P1 级）。
  2) 与 skill 的 template/cards/<slug>.tsx 归一化文本相似度 ≥ 0.55
     （difflib；改 CONFIG/theme/文案在容忍内，从零重写过不了）。
  3) [v3 新增 Usage Gate] 除非显式传 --skip-usage，否则每张卡必须至少被一个非 cards/ 的
     场景或入口文件（如 src/scenes/*.tsx、src/Main.tsx）真实 import 并在 JSX/代码中引用。
     仅把模板卡复制进 src/cards/ 凑数、场景却手写普通 div 的"假用卡"行为一律判 FAIL。
"""
import difflib
import re
import sys
from pathlib import Path

TEMPLATE = Path(__file__).resolve().parent.parent / "template" / "cards"
THRESHOLD = 0.55


def configure_stdio() -> None:
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            try:
                stream.reconfigure(encoding="utf-8", errors="replace")
            except Exception:
                pass


def norm(text: str) -> str:
    return re.sub(r"\s+", " ", text).strip()


def strip_comments(code: str) -> str:
    code = re.sub(r"/\*.*?\*/", "", code, flags=re.S)
    code = re.sub(r"//[^\n]*", "", code)
    return code


def collect_non_card_sources(src: Path) -> list[tuple[Path, str]]:
    cards_dir = (src / "cards").resolve()
    files: list[tuple[Path, str]] = []
    for ext in ("*.tsx", "*.ts"):
        for p in src.rglob(ext):
            rp = p.resolve()
            if cards_dir in rp.parents or "node_modules" in rp.parts:
                continue
            try:
                files.append((p, strip_comments(p.read_text(encoding="utf-8", errors="replace"))))
            except OSError:
                continue
    return files


def find_card_usages(slug: str, sources: list[tuple[Path, str]]) -> list[str]:
    """Return relative file names that both import cards/<slug> and use the imported binding."""
    escaped = re.escape(slug)
    # Match default, named, or namespace imports from .../cards/<slug>
    import_re = re.compile(
        rf"import\s+(?!type\b)([^;'\"]+?)\s+from\s+['\"][^'\"]*cards/{escaped}(?:\.tsx)?['\"]"
    )
    side_re = re.compile(rf"cards/{escaped}(?:\.tsx)?['\"]")
    used_in: list[str] = []

    for path, content in sources:
        bindings: list[str] = []
        for m in import_re.finditer(content):
            clause = m.group(1).strip()
            # Extract identifiers from `Foo`, `{ A, B as C }`, `* as NS`, `Foo, { Bar }`
            cleaned = re.sub(r"\btype\s+\w+(?:\s+as\s+\w+)?", "", clause)
            cleaned = re.sub(r"\w+\s+as\s+(\w+)", r"\1", cleaned)
            for ident in re.findall(r"[A-Za-z_$][\w$]*", cleaned):
                if ident not in ("as", "type"):
                    bindings.append(ident)

        if bindings:
            # Remove the import lines themselves before checking binding usage
            body = import_re.sub("", content)
            if any(re.search(rf"\b{re.escape(b)}\b", body) for b in bindings):
                used_in.append(path.name)
                continue
        elif side_re.search(content) and f"import(" in content:
            used_in.append(path.name)

    return used_in


def main() -> int:
    configure_stdio()
    raw_args = [a for a in sys.argv[1:] if a != "--skip-usage"]
    skip_usage = "--skip-usage" in sys.argv[1:]
    if not raw_args:
        print(__doc__)
        return 2

    src = Path(raw_args[0])
    cards_dir = src / "cards"
    if len(raw_args) > 1:
        slugs = [s.strip() for s in raw_args[1].split(",") if s.strip()]
    else:
        slugs = sorted(p.stem for p in cards_dir.glob("*.tsx")) if cards_dir.is_dir() else []
        print(f"（未传 slug 清单，只校验 {cards_dir} 里已有的 {len(slugs)} 份——漏复制的卡查不出来）")
    if not slugs:
        print("FAIL: 工程里没有 src/cards/*.tsx——所有动效都不是从卡片源码复制的")
        return 1

    sources = [] if skip_usage else collect_non_card_sources(src)

    bad = 0
    for slug in slugs:
        tpl = TEMPLATE / f"{slug}.tsx"
        got = cards_dir / f"{slug}.tsx"
        if not tpl.exists():
            print(f"SKIP {slug}: template 里没有这张卡（slug 拼错？）")
            bad += 1
            continue
        if not got.exists():
            print(f"MISS {slug}: 工程缺 src/cards/{slug}.tsx（没有复制卡源码 = 手写简化版）")
            bad += 1
            continue
        ratio = difflib.SequenceMatcher(
            None,
            norm(tpl.read_text(encoding="utf-8", errors="replace")),
            norm(got.read_text(encoding="utf-8", errors="replace")),
        ).ratio()
        if ratio < THRESHOLD:
            bad += 1
            print(f"FAIL {slug}: 相似度 {ratio:.2f} < {THRESHOLD}（改动大到不像同一张卡）")
            continue

        if not skip_usage:
            usages = find_card_usages(slug, sources)
            if not usages:
                bad += 1
                print(
                    f"FAIL {slug}: UNUSED_CARD（相似度 {ratio:.2f}，但未被任何场景真实 import 并渲染 = 假用卡）"
                )
                continue
            print(f"OK   {slug}: 相似度 {ratio:.2f} · 真实挂载于 {', '.join(usages)}")
        else:
            print(f"OK   {slug}: 相似度 {ratio:.2f}")

    gate_label = "保真" if skip_usage else "保真 + 真实挂载"
    print(f"\n{'PASS' if bad == 0 else 'FAIL'}: {len(slugs) - bad}/{len(slugs)} 张卡通过（{gate_label}）")
    return 0 if bad == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
