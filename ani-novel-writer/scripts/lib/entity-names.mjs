// 从项目设定自动汇总专名清单（人物名、地名、术语），供 check-style / audit-upload 做复读检测。
// 额外名称可写在 `.ani-novel/entity-names.yaml`：
//   characters: [沈知微, 周砚辞]
//   places: [盛京, 微澜]
//   terms: [...]
// 或在命令行用 --names / --names-file 临时补充。

import path from "node:path";
import { parseJsonOrYaml, parseListFlag, readOptional } from "./common.mjs";
import { parseYaml } from "./simple-yaml.mjs";
import {
  extractCharacterDisplayName,
  listNovelDiskFiles,
  loadState,
} from "./novel-store.mjs";

function pushName(map, kind, value) {
  const name = String(value ?? "").trim();
  if (Array.from(name).length < 2) return;
  if (!map.has(name)) map.set(name, kind);
}

export async function collectEntityNames(novelDir, ctx = null) {
  const { state, layout } = ctx ?? await loadState(novelDir);
  const map = new Map();

  // 1) 连续性台账中的人物名
  const ledgerRaw = await readOptional(path.join(novelDir, layout.ledgerRel));
  if (ledgerRaw) {
    let ledger = null;
    try { ledger = parseYaml(ledgerRaw); } catch { ledger = null; }
    const chars = Array.isArray(ledger?.characters) ? ledger.characters : [];
    for (const c of chars) pushName(map, "character", c?.name);
  }

  // 2) 人物卡标题 / 姓名栏
  const diskFiles = await listNovelDiskFiles(novelDir, layout);
  const charPrefix = `${layout.charactersDir}/`;
  for (const rel of diskFiles.filter((p) => p.startsWith(charPrefix) && p.endsWith(".md"))) {
    const raw = await readOptional(path.join(novelDir, rel));
    if (raw === null) continue;
    let id = path.basename(rel, ".md");
    try { id = extractCharacterDisplayName({ id, content: raw }); } catch { /* keep basename */ }
    pushName(map, "character", id);
  }

  // 3) 项目内可选专名表（人物之外的地名/术语放这里）
  const extraRaw = await readOptional(path.join(novelDir, ".ani-novel/entity-names.yaml"));
  if (extraRaw) {
    const extra = parseJsonOrYaml(extraRaw, ".yaml") ?? {};
    for (const key of ["characters", "character"]) {
      for (const n of parseListFlag(extra[key])) pushName(map, "character", n);
    }
    for (const key of ["places", "place"]) {
      for (const n of parseListFlag(extra[key])) pushName(map, "place", n);
    }
    for (const key of ["terms", "term", "names"]) {
      for (const n of parseListFlag(extra[key])) pushName(map, "term", n);
    }
  }

  const byKind = (kind) => [...map.entries()].filter(([, k]) => k === kind).map(([n]) => n);
  return {
    ok: true,
    novelDir,
    characters: byKind("character"),
    places: byKind("place"),
    terms: byKind("term"),
    names: [...map.keys()],
  };
}

// 解析 --names / --names-file / .yaml 的统一入口，返回扁平名称数组。
export async function resolveNameList({ namesFlag, namesFile, baseNames = [] } = {}) {
  const list = [...(baseNames ?? [])];
  for (const n of parseListFlag(namesFlag)) list.push(n);
  if (namesFile) {
    const raw = await readOptional(path.resolve(String(namesFile)));
    if (raw === null) throw new Error(`名称文件不存在：${namesFile}`);
    const lower = String(namesFile).toLowerCase();
    if (lower.endsWith(".yaml") || lower.endsWith(".yml")) {
      const parsed = parseYaml(raw) ?? {};
      if (Array.isArray(parsed)) {
        for (const n of parsed) list.push(n);
      } else {
        for (const key of ["characters", "places", "terms", "names"]) {
          for (const n of parseListFlag(parsed[key])) list.push(n);
        }
      }
    } else if (lower.endsWith(".json")) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) for (const n of parsed) list.push(n);
      else for (const key of ["characters", "places", "terms", "names"]) for (const n of parseListFlag(parsed[key])) list.push(n);
    } else {
      for (const line of raw.split(/\r?\n/)) for (const n of parseListFlag(line)) list.push(n);
    }
  }
  return [...new Set(list.map((n) => String(n ?? "").trim()).filter(Boolean))];
}
