// Dual-layout store, transactional multi-file writer, volume/phase transitions,
// author preferences, 9-layer context assembly, book stats & Obsidian dashboard.

import { randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, stat, unlink } from "node:fs/promises";
import path from "node:path";
import {
  CliError,
  atomicWrite,
  contentHash,
  pad3,
  parseFrontmatter,
  readOptional,
  sanitizeFileSegment,
  stripFrontmatter,
} from "./common.mjs";
import { parseYaml, stringifyYaml } from "./simple-yaml.mjs";
import { diagnoseTension } from "./tension.mjs";
import { CHAPTER_LENGTH, DASH_LIMIT } from "./platform-rules.mjs";
import { analyzeProseStyle } from "./prose-style.mjs";
import { getEnabledRuleCards } from "./rule-cards.mjs";
import { readMemeSelection } from "./meme-selection.mjs";
import { validateCooccurrenceRule as validateRuleShape } from "./custom-style-rules.mjs";

export const LEDGER_KEYS = new Set(["version", "decisions", "characters", "worldRules", "openThreads", "worldFacts", "timeline", "continuity"]);
export const THREAD_KINDS = new Set(["promise", "mystery", "conflict"]);
export const THREAD_STATUSES = new Set(["open", "advanced", "resolved"]);
export const WORLD_FACT_KINDS = new Set(["item", "location", "secret", "faction", "event", "物品", "地点", "秘密", "势力", "事件"]);
export const MISSING_APPEARANCE = /^(?:暂无|未知|待补充|待确认|待作者确认|未设定)$/;
export const KEBAB_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const SYNC_START = "<!-- ani-sync:start -->";
export const SYNC_END = "<!-- ani-sync:end -->";
export const DASHBOARD_REL = "00_作品总览.md";
export const CONTEXT_BUDGET_DEFAULTS = Object.freeze({
  maxChars: 15000,
  rollingMemoryChars: 900,
  rollingMemoryEarliest: 2,
  rollingMemoryRecent: 6,
  previousTailChars: 1100,
  previousFullIfShortChars: 1400,
  maxCharacters: 4,
  maxCharacterChars: 3500,
  maxThreads: 6,
  maxThreadsFinale: 12,
  maxBlueprintChars: 900,
  maxWorldChars: 800,
  ledgerTailItems: 4,
  ledgerCharKnowledgeTail: 3,
  ledgerCharItemsTail: 4,
  ledgerCharAbilitiesTail: 3,
  ledgerCharRelationshipsTail: 3,
  nextRoadmapChapters: 1,
  nextRoadmapEachChars: 150,
  maxPreferences: 8,
});

export const CONTEXT_BUDGET_FULL = Object.freeze({
  maxChars: 32000,
  rollingMemoryChars: 1500,
  rollingMemoryEarliest: 2,
  rollingMemoryRecent: 10,
  previousTailChars: 2600,
  previousFullIfShortChars: 5000,
  maxCharacters: 10,
  maxCharacterChars: 9000,
  maxThreads: 10,
  maxThreadsFinale: 16,
  maxBlueprintChars: 6000,
  maxWorldChars: 4000,
  ledgerTailItems: 20,
  ledgerCharKnowledgeTail: 8,
  ledgerCharItemsTail: 10,
  ledgerCharAbilitiesTail: 8,
  ledgerCharRelationshipsTail: 6,
  nextRoadmapChapters: 2,
  nextRoadmapEachChars: 220,
  maxPreferences: 12,
});

function truncateMiddleText(text, maxChars, label) {
  const raw = String(text ?? "");
  const limit = Math.max(200, Math.floor(Number(maxChars) || 0));
  if (raw.length <= limit) return { text: raw, truncated: false, originalChars: raw.length };
  const headLen = Math.floor(limit * 0.68);
  const tailLen = Math.max(1, limit - headLen);
  return {
    text: `${raw.slice(0, headLen)}\n\n……（上下文预算：${label}中段省略，仅保留前后锚点；完整文件以磁盘为准）……\n\n${raw.slice(-tailLen)}`,
    truncated: true,
    originalChars: raw.length,
  };
}

function threadUrgency(thread, chapter) {
  const from = Number(thread?.dueFrom);
  const to = Number(thread?.dueTo);
  if (Number.isFinite(to) && to < chapter) return { rank: 0, label: "已逾期" };
  if (Number.isFinite(from) && Number.isFinite(to) && from <= chapter && chapter <= to) return { rank: 1, label: "回收期内" };
  if (Number.isFinite(to) && to - chapter <= 2) return { rank: 1, label: "即将到期" };
  if (Number.isFinite(from) || Number.isFinite(to)) return { rank: 2, label: "已排期" };
  return { rank: 3, label: "未排期" };
}

function countOccurrences(haystack, needle) {
  const text = String(haystack ?? "");
  const key = String(needle ?? "").trim();
  if (!key) return 0;
  let count = 0;
  let from = 0;
  while (true) {
    const idx = text.indexOf(key, from);
    if (idx === -1) break;
    count += 1;
    from = idx + key.length;
  }
  return count;
}

export function getLayout(name = "standard") {
  if (name === "obsidian") {
    return {
      name: "obsidian",
      stateRel: ".ani-novel/novel-state.yaml",
      blueprintRel: "01_大纲/总纲.md",
      worldRel: "00_设定/世界观.md",
      ledgerRel: ".ani-novel/ledger.yaml",
      bookCurveRel: ".ani-novel/tension-curve.yaml",
      charactersDir: "00_设定/人物",
      volumePlanRel: (v) => `01_大纲/第${v}卷.md`,
      volumeCurveRel: (v) => `.ani-novel/volume-${pad3(v)}-tension.yaml`,
      actualCurveRel: (v) => `.ani-novel/volume-${pad3(v)}-tension-actual.yaml`,
      chaptersDir: "02_正文",
      chapterRel: (n, title) => title ? `02_正文/第${pad3(n)}章_${sanitizeFileSegment(title, `第${n}章`)}.md` : `02_正文/第${pad3(n)}章.md`,
      findChapterRel: (diskFiles, n) => {
        const padded = pad3(n);
        return diskFiles.find((p) => {
          if (!p.startsWith("02_正文/") || !p.endsWith(".md")) return false;
          const base = path.basename(p, ".md");
          const m = base.match(/^第0*(\d+)章(?:_|$)/);
          return m && Number(m[1]) === n;
        }) ?? diskFiles.find((p) => p === `02_正文/第${padded}章.md`);
      },
      ideasRel: ".ani-novel/ideas.md",
      adaptationsDir: ".ani-novel/adaptations",
      exportsDir: "04_资料与审查/exports",
      reviewsDir: "04_资料与审查/reviews",
      marketRadarDir: ".ani-novel/market-radar",
      memeRadarDir: ".ani-novel/meme-radar",
      marketReportsDir: "00_市场雷达",
      preferencesRel: ".ani-novel/author-preferences.yaml",
      versionsRootRel: ".ani-novel/versions",
      ledgerMd: {
        characters: "03_台账/人物状态.md",
        timeline: "03_台账/时间线.md",
        threads: "03_台账/伏笔.md",
      },
      scanRoots: ["00_设定", "01_大纲", "02_正文", "03_台账", "04_资料与审查", ".ani-novel"],
      allowedRoots: new Set(["00_设定", "01_大纲", "02_正文", "03_台账", "04_资料与审查", ".ani-novel"]),
      initDirs: [
        "00_设定/人物", "01_大纲", "02_正文", "03_台账",
        "04_资料与审查/reviews", "04_资料与审查/deconstruction", "04_资料与审查/exports",
        ".ani-novel/adaptations", ".ani-novel/proposals",
      ],
      isTargetCurvePath: (rel) => rel === ".ani-novel/tension-curve.yaml" || /^\.ani-novel\/volume-\d{3}-tension\.yaml$/.test(rel),
      volumeCurveRegex: /^\.ani-novel\/volume-(\d{3})-tension\.yaml$/,
    };
  }
  return {
    name: "standard",
    stateRel: "novel-state.yaml",
    blueprintRel: "book/blueprint.md",
    worldRel: null,
    ledgerRel: "book/ledger.yaml",
    bookCurveRel: "book/tension-curve.yaml",
    charactersDir: "book/characters",
    volumePlanRel: (v) => `volumes/volume-${pad3(v)}.md`,
    volumeCurveRel: (v) => `volumes/volume-${pad3(v)}-tension.yaml`,
    actualCurveRel: (v) => `workspace/analysis/volume-${pad3(v)}-tension-actual.yaml`,
    chaptersDir: "chapters",
    chapterRel: (n) => `chapters/chapter-${pad3(n)}.md`,
    findChapterRel: (diskFiles, n) => diskFiles.find((p) => p === `chapters/chapter-${pad3(n)}.md`),
    ideasRel: "workspace/ideas.md",
    adaptationsDir: "workspace/references/adaptations",
    exportsDir: "exports",
    reviewsDir: "workspace/reviews",
    marketRadarDir: "workspace/market-radar",
    memeRadarDir: "workspace/meme-radar",
    marketReportsDir: "workspace/market-radar",
    preferencesRel: "workspace/author-preferences.yaml",
    versionsRootRel: "workspace/versions",
    ledgerMd: null,
    scanRoots: ["book", "volumes", "chapters", "workspace", "exports"],
    allowedRoots: new Set(["book", "volumes", "chapters", "workspace", "exports"]),
    initDirs: [
      "book/characters", "volumes", "chapters",
      "workspace/proposals", "workspace/reviews", "workspace/references/adaptations", "workspace/analysis",
      "exports",
    ],
    isTargetCurvePath: (rel) => rel === "book/tension-curve.yaml" || /^volumes\/volume-\d{3}-tension\.yaml$/.test(rel),
    volumeCurveRegex: /^volumes\/volume-(\d{3})-tension\.yaml$/,
  };
}

export function normalizeRelPath(value, layout) {
  if (/^(?:[a-z]:[\\/]|[\\/]{1,2})/i.test(value)) throw new CliError("INVALID_NOVEL_PATH", `路径非法：${value}`);
  const norm = value.replaceAll("\\", "/");
  const parts = norm.split("/");
  if (parts.length < 2 || !layout.allowedRoots.has(parts[0]) || parts.some((p) => !p || p === "." || p === "..")) {
    throw new CliError("INVALID_NOVEL_PATH", `路径超出作品目录边界：${value}`);
  }
  return norm;
}

export function isAuthorityPlanPath(rel, volume, layout) {
  return [
    layout.blueprintRel,
    ...(layout.worldRel ? [layout.worldRel] : []),
    layout.bookCurveRel,
    layout.volumePlanRel(volume),
    layout.volumeCurveRel(volume),
  ].includes(rel);
}

export function createTransaction() {
  const snapshots = new Map();
  let rolledBack = false;
  return {
    committed: [],
    async write(filePath, content) {
      const abs = path.resolve(filePath);
      if (!snapshots.has(abs)) {
        const previousContent = await readOptional(abs);
        snapshots.set(abs, { existed: previousContent !== null, previousContent });
      }
      await atomicWrite(abs, content);
      this.committed.push(abs);
    },
    async rollback() {
      if (rolledBack) return;
      rolledBack = true;
      const entries = [...snapshots.entries()].reverse();
      for (const [abs, snap] of entries) {
        try {
          if (snap.existed) await atomicWrite(abs, snap.previousContent);
          else await unlink(abs).catch((err) => { if (err?.code !== "ENOENT") throw err; });
        } catch { /* best-effort rollback */ }
      }
    },
  };
}

export async function runTransactionalWrites(writes) {
  const tx = createTransaction();
  try {
    for (const entry of writes) {
      await tx.write(entry.filePath, entry.content);
    }
    return { ok: true, written: tx.committed };
  } catch (err) {
    await tx.rollback();
    throw err;
  }
}

export function hasDefinedCharacterAppearance(content) {
  return String(content ?? "").split(/\r?\n/).some((line) => {
    const field = line.trim().replace(/^(?:[-*]\s+|#{1,6}\s+)/, "");
    const match = /^外貌与辨识特征\s*[：:]\s*(.+)$/.exec(field);
    const value = match?.[1]?.trim() ?? "";
    return value.length >= 4 && !MISSING_APPEARANCE.test(value);
  });
}

export function extractCharacterId(rel, content, layout) {
  if (layout.name === "standard") return path.basename(rel, ".md");
  const { frontmatter, body } = parseFrontmatter(content);
  if (typeof frontmatter?.id === "string" && frontmatter.id.trim()) return frontmatter.id.trim();
  const idMatch = body.match(/角色\s*ID\s*[：:]\s*([a-z0-9-]+)/i);
  if (idMatch) return idMatch[1].trim();
  return null;
}

export function extractCharacterDisplayName(profile) {
  if (typeof profile.name === "string" && profile.name.trim()) return profile.name.trim();
  const heading = String(profile.content ?? "").match(/^#\s+(.+)$/m);
  if (heading) return heading[1].trim();
  return profile.id;
}

export function chineseChapterNumber(value) {
  if (/^\d+$/.test(value)) return Number(value);
  const digits = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
  const units = { 十: 10, 百: 100, 千: 1000 };
  let total = 0;
  let digit = 0;
  for (const ch of value) {
    if (ch in digits) digit = digits[ch];
    else if (ch in units) { total += (digit || 1) * units[ch]; digit = 0; }
    else return Number.NaN;
  }
  return total + digit;
}

export function chapterPlanNumbers(plan) {
  const re = /^#{1,6}\s*第\s*([\d零〇一二两三四五六七八九十百千]+)\s*章(?=\s|《|[：:—-]|$).*$/gm;
  return [...String(plan ?? "").matchAll(re)].map((m) => chineseChapterNumber(m[1])).filter(Number.isFinite);
}

export function extractChapterCardSection(planText, chapterNum) {
  const text = String(planText ?? "");
  const re = /^#{1,6}\s*第\s*([\d零〇一二两三四五六七八九十百千]+)\s*章(?=\s|《|[：:—-]|$).*$/gm;
  const matches = [...text.matchAll(re)].map((m) => ({
    num: chineseChapterNumber(m[1]),
    index: m.index,
  })).filter((m) => Number.isFinite(m.num));
  const targetIdx = matches.findIndex((m) => m.num === chapterNum);
  if (targetIdx < 0) return null;
  const start = matches[targetIdx].index;
  const end = targetIdx + 1 < matches.length ? matches[targetIdx + 1].index : text.length;
  return text.slice(start, end).trim();
}

export function parseDialogueModeOverride(value) {
  if (value === undefined || value === true) return undefined;
  const mode = String(value).trim().toLowerCase();
  if (mode !== "normal" && mode !== "solo") {
    throw new CliError("INVALID_ARGS", "--dialogue-mode 仅支持 normal 或 solo");
  }
  return mode;
}

export function chapterDialogueModeResolver(novelDir, state, layout) {
  let plans;
  return async (chapter) => {
    const stored = state.chapterDialogueModes?.[chapter];
    if (stored === "solo" || stored === "normal") return stored;
    plans ??= Promise.all([
      readOptional(path.join(novelDir, layout.volumePlanRel(state.currentVolume ?? 1))),
      state.scope === "short" ? readOptional(path.join(novelDir, layout.blueprintRel)) : null,
    ]);
    const [plan, blueprint] = await plans;
    const card = extractChapterCardSection(plan, chapter) ?? extractChapterCardSection(blueprint, chapter);
    return /^\s*(?:[-*]\s+)?\x60?(?:dialogueMode|对话模式)\s*[:=：]\s*["']?solo["']?\x60?\s*$/im.test(card ?? "") ? "solo" : "normal";
  };
}

export function mergeLedger(ledger, chapter, delta) {
  const next = structuredClone(ledger);
  next.decisions ??= [];
  next.characters ??= [];
  next.worldRules ??= [];
  next.openThreads ??= [];
  next.continuity ??= [];
  const unique = (arr) => [...new Set(arr)];

  for (const update of delta.characterUpdates ?? []) {
    const current = next.characters.find((c) => c.id === update.id);
    const kn = Array.isArray(update.knowledge) ? update.knowledge : [];
    const rels = Array.isArray(update.relationships) ? update.relationships : [];
    const items = Array.isArray(update.items) ? unique(update.items) : undefined;
    const abilities = Array.isArray(update.abilities) ? unique(update.abilities) : undefined;
    if (current) {
      if (update.name) current.name = update.name;
      if (update.role) current.role = update.role;
      if (update.goal) current.goal = update.goal;
      if (update.state) current.state = update.state;
      current.knowledge = unique([...(current.knowledge ?? []), ...kn]);
      if (rels.length) current.relationships = unique(rels);
      if (items !== undefined) current.items = items;
      if (abilities !== undefined) current.abilities = abilities;
    } else {
      next.characters.push({
        id: update.id,
        name: update.name ?? update.id,
        role: update.role ?? "待补充",
        goal: update.goal ?? "待补充",
        state: update.state ?? "未知",
        knowledge: unique(kn),
        relationships: unique(rels),
        ...(items !== undefined ? { items } : {}),
        ...(abilities !== undefined ? { abilities } : {}),
      });
    }
  }

  for (const rule of delta.worldRules ?? []) {
    const idx = next.worldRules.findIndex((r) => r.id === rule.id);
    const normalized = { id: rule.id, rule: rule.rule, exceptions: Array.isArray(rule.exceptions) ? unique(rule.exceptions) : [] };
    if (idx >= 0) next.worldRules[idx] = normalized;
    else next.worldRules.push(normalized);
  }

  for (const thread of delta.threads ?? []) {
    const current = next.openThreads.find((t) => t.id === thread.id);
    const schedule = {};
    if (Number.isInteger(thread.dueFrom)) schedule.dueFrom = thread.dueFrom;
    if (Number.isInteger(thread.dueTo)) schedule.dueTo = thread.dueTo;
    if (current) {
      Object.assign(current, { kind: thread.kind, text: thread.text, status: thread.status, lastAdvancedChapter: chapter, ...schedule });
    } else {
      next.openThreads.push({
        id: thread.id,
        kind: thread.kind,
        text: thread.text,
        status: thread.status,
        introducedChapter: chapter,
        lastAdvancedChapter: chapter,
        ...schedule,
      });
    }
  }

  if (Array.isArray(delta.worldFacts) && delta.worldFacts.length > 0) {
    next.worldFacts ??= [];
    for (const fact of delta.worldFacts) {
      if (!fact || typeof fact !== "object") continue;
      const kind = String(fact.kind ?? "").trim();
      const subject = String(fact.subject ?? "").trim();
      const change = String(fact.change ?? "").trim();
      if (!WORLD_FACT_KINDS.has(kind) || !subject || !change) continue;
      const normalized = {
        chapter,
        kind,
        subject: subject.slice(0, 80),
        change: change.slice(0, 200),
      };
      if (!next.worldFacts.some((x) => x.chapter === normalized.chapter && x.kind === normalized.kind && x.subject === normalized.subject && x.change === normalized.change)) {
        next.worldFacts.push(normalized);
      }
    }
  }

  if (Array.isArray(delta.timelineEvents) && delta.timelineEvents.length > 0) {
    next.timeline ??= [];
    for (const ev of delta.timelineEvents) {
      if (ev && typeof ev.event === "string" && ev.event.trim()) {
        next.timeline.push({
          chapter,
          time: String(ev.time ?? `第${chapter}章`),
          event: ev.event.trim(),
          ...(ev.location ? { location: String(ev.location).trim() } : {}),
        });
      }
    }
  }

  next.continuity.push({ chapter, changes: unique(delta.changes ?? []) });
  return next;
}

export function mergeLedgerWithDiagnostics(ledger, chapter, delta = {}) {
  const normalized = structuredClone(delta && typeof delta === "object" ? delta : {});
  for (const key of ["characterUpdates", "worldRules", "threads", "timelineEvents", "worldFacts", "changes"]) {
    if (!Array.isArray(normalized[key])) normalized[key] = [];
  }
  const current = structuredClone(ledger);
  let dedupedCount = 0;
  for (const update of normalized.characterUpdates) {
    if (!update || typeof update !== "object") continue;
    const existing = (current.characters ?? []).find((item) => item.id === update.id);
    if (!existing) continue;
    if (Array.isArray(update.knowledge) && Array.isArray(existing.knowledge)) {
      const existingSet = new Set(existing.knowledge);
      const nextKnowledge = [];
      for (const item of update.knowledge) {
        if (existingSet.has(item)) dedupedCount += 1;
        else nextKnowledge.push(item);
      }
      update.knowledge = nextKnowledge;
    }
    for (const key of ["items", "abilities", "relationships"]) {
      if (!Array.isArray(update[key]) || !Array.isArray(existing[key])) continue;
      const existingSet = new Set(existing[key]);
      const updateUnique = [...new Set(update[key])];
      const dupes = update[key].filter((item) => existingSet.has(item)).length;
      const sameSet = updateUnique.length === existingSet.size && updateUnique.every((item) => existingSet.has(item));
      if (sameSet) {
        dedupedCount += dupes;
        delete update[key];
      } else if (dupes > 0 && updateUnique.length > existingSet.size) {
        dedupedCount += dupes;
      }
    }
  }
  normalized.worldRules = normalized.worldRules.filter((rule) => {
    const duplicate = (current.worldRules ?? []).some((item) => item.id === rule?.id && item.rule === rule?.rule && JSON.stringify([...(item.exceptions ?? [])].sort()) === JSON.stringify([...(rule.exceptions ?? [])].sort()));
    if (duplicate) dedupedCount += 1;
    return !duplicate;
  });
  normalized.threads = normalized.threads.filter((thread) => {
    const item = (current.openThreads ?? []).find((entry) => entry.id === thread?.id);
    const duplicate = item && item.kind === thread.kind && item.text === thread.text && item.status === thread.status && item.dueFrom === thread.dueFrom && item.dueTo === thread.dueTo;
    if (duplicate) dedupedCount += 1;
    return !duplicate;
  });
  const latestWorldFactByKey = new Map();
  for (const item of current.worldFacts ?? []) {
    if (!item || typeof item !== "object") continue;
    latestWorldFactByKey.set(`${item.kind ?? ""}::${item.subject ?? ""}`, item);
  }
  normalized.worldFacts = normalized.worldFacts.filter((fact) => {
    const key = `${fact?.kind ?? ""}::${fact?.subject ?? ""}`;
    const latest = latestWorldFactByKey.get(key);
    const duplicate = Boolean(
      (latest && latest.change === fact?.change)
      || (current.worldFacts ?? []).some((item) => item.chapter === chapter && item.kind === fact?.kind && item.subject === fact?.subject && item.change === fact?.change),
    );
    if (duplicate) dedupedCount += 1;
    else if (fact && typeof fact === "object") latestWorldFactByKey.set(key, { chapter, ...fact });
    return !duplicate;
  });
  normalized.timelineEvents = normalized.timelineEvents.filter((event) => {
    const candidate = { chapter, time: String(event?.time ?? `第${chapter}章`), event: String(event?.event ?? "").trim(), ...(event?.location ? { location: String(event.location).trim() } : {}) };
    const duplicate = (current.timeline ?? []).some((item) => item.chapter === candidate.chapter && item.time === candidate.time && item.event === candidate.event && (item.location ?? undefined) === candidate.location);
    if (duplicate) dedupedCount += 1;
    return !duplicate;
  });
  normalized.changes = normalized.changes.filter((change) => {
    const duplicate = (current.continuity ?? []).some((item) => item.chapter === chapter && (item.changes ?? []).includes(change));
    if (duplicate) dedupedCount += 1;
    return !duplicate;
  });
  return { ledger: mergeLedger(current, chapter, normalized), dedupedCount };
}

export function evaluateCriticBloat(criticBytes, delta = {}, dedupedCount = 0) {
  const safeDelta = delta && typeof delta === "object" ? delta : {};
  let submittedEntries = 0;
  for (const update of Array.isArray(safeDelta.characterUpdates) ? safeDelta.characterUpdates : []) {
    if (!update || typeof update !== "object") continue;
    let arrayItems = 0;
    for (const key of ["knowledge", "items", "abilities", "relationships"]) {
      if (Array.isArray(update[key])) arrayItems += update[key].length;
    }
    const hasScalar = Boolean(update.name || update.role || update.goal || update.state);
    submittedEntries += arrayItems + (hasScalar || arrayItems === 0 ? 1 : 0);
  }
  for (const key of ["worldRules", "threads", "timelineEvents", "worldFacts", "changes"]) {
    if (Array.isArray(safeDelta[key])) submittedEntries += safeDelta[key].length;
  }
  const deduped = Number(dedupedCount ?? 0);
  const bytes = Number(criticBytes ?? 0);
  const ratio = submittedEntries > 0 ? deduped / submittedEntries : 0;
  if (bytes > 4096 || deduped >= 3 || ratio >= 0.25) {
    return {
      code: "CRITIC_BLOAT",
      bytes,
      dedupedCount: deduped,
      message: "Critic JSON 包含过多重复或静态字段，请只提交本章净变化。",
    };
  }
  return null;
}

export async function setCooccurrenceRule(novelDir, rule) {
  const { state, layout } = await loadState(novelDir);
  validateCooccurrenceRule(rule);
  state.customStyleRules ??= {};
  state.customStyleRules.cooccurrenceRules ??= [];
  const rules = state.customStyleRules.cooccurrenceRules;
  const index = rules.findIndex((item) => item.id === rule.id);
  if (index >= 0) rules[index] = rule;
  else rules.push(rule);
  await saveState(novelDir, state, layout);
  return { ok: true, rule, replaced: index >= 0, statePath: layout.stateRel };
}

export async function removeCooccurrenceRule(novelDir, id) {
  const { state, layout } = await loadState(novelDir);
  const rules = state.customStyleRules?.cooccurrenceRules ?? [];
  const next = rules.filter((rule) => rule.id !== id);
  if (next.length === rules.length) throw new CliError("STYLE_RULE_NOT_FOUND", `未找到共现规则 ${id}。`);
  state.customStyleRules.cooccurrenceRules = next;
  await saveState(novelDir, state, layout);
  return { ok: true, removed: id, remaining: next.length, statePath: layout.stateRel };
}

function validateCooccurrenceRule(rule) {
  try { validateRuleShape(rule); } catch (error) { throw new CliError("CUSTOM_STYLE_RULES_INVALID", error.message); }
}

export function validateLedgerObject(ledger) {
  const errors = [];
  if (!ledger || typeof ledger !== "object" || Array.isArray(ledger)) return ["账本必须是 YAML 对象"];
  if (ledger.version !== 1) errors.push("ledger.yaml 的 version 必须为 1");
  for (const key of Object.keys(ledger)) {
    if (!LEDGER_KEYS.has(key)) errors.push(`ledger.yaml 包含未定义顶层字段：${key}`);
  }
  const arrayFields = ["decisions", "characters", "worldRules", "openThreads", "worldFacts", "timeline", "continuity"];
  for (const f of arrayFields) {
    if (ledger[f] !== undefined && !Array.isArray(ledger[f])) errors.push(`ledger.yaml 的 ${f} 必须是数组`);
  }
  for (const [i, ch] of (ledger.characters ?? []).entries()) {
    if (!ch || typeof ch !== "object") { errors.push(`characters[${i}] 必须是对象`); continue; }
    for (const req of ["id", "name", "role", "goal", "state"]) {
      if (typeof ch[req] !== "string" || !ch[req].trim()) errors.push(`characters[${i}].${req} 必须是非空字符串`);
    }
    for (const strArr of ["knowledge", "items", "abilities"]) {
      if (ch[strArr] !== undefined && (!Array.isArray(ch[strArr]) || ch[strArr].some((x) => typeof x !== "string"))) {
        errors.push(`characters[${i}].${strArr} 必须是字符串数组`);
      }
    }
    if (ch.relationships !== undefined && (!Array.isArray(ch.relationships) || ch.relationships.some((x) => typeof x !== "string"))) {
      errors.push(`characters[${i}].relationships 必须是字符串数组（格式："对方ID: 当前关系——依据"），不能写成对象`);
    }
  }
  for (const [i, r] of (ledger.worldRules ?? []).entries()) {
    if (typeof r?.id !== "string" || typeof r?.rule !== "string") errors.push(`worldRules[${i}] 缺少 id 或 rule`);
    if (r?.exceptions !== undefined && (!Array.isArray(r.exceptions) || r.exceptions.some((x) => typeof x !== "string"))) {
      errors.push(`worldRules[${i}].exceptions 必须是字符串数组`);
    }
  }
  for (const [i, t] of (ledger.openThreads ?? []).entries()) {
    if (!THREAD_KINDS.has(t?.kind)) errors.push(`openThreads[${i}].kind 无效：${t?.kind}`);
    if (!THREAD_STATUSES.has(t?.status)) errors.push(`openThreads[${i}].status 无效：${t?.status}`);
    if (!Number.isInteger(t?.introducedChapter) || t.introducedChapter < 0) errors.push(`openThreads[${i}].introducedChapter 必须是非负整数`);
    if (!Number.isInteger(t?.lastAdvancedChapter) || t.lastAdvancedChapter < 0) errors.push(`openThreads[${i}].lastAdvancedChapter 必须是非负整数`);
    for (const f of ["dueFrom", "dueTo"]) {
      if (t?.[f] !== undefined && (!Number.isInteger(t[f]) || t[f] < 1)) errors.push(`openThreads[${i}].${f} 必须是正整数`);
    }
    if (Number.isInteger(t?.dueFrom) && Number.isInteger(t?.dueTo) && t.dueFrom > t.dueTo) {
      errors.push(`openThreads[${i}].dueFrom 不能大于 dueTo`);
    }
  }
  for (const [i, wf] of (ledger.worldFacts ?? []).entries()) {
    if (!wf || typeof wf !== "object") { errors.push(`worldFacts[${i}] 必须是对象`); continue; }
    if (!WORLD_FACT_KINDS.has(String(wf.kind ?? ""))) errors.push(`worldFacts[${i}].kind 无效：${wf.kind}`);
    if (typeof wf.subject !== "string" || !wf.subject.trim()) errors.push(`worldFacts[${i}].subject 必须是非空字符串`);
    if (typeof wf.change !== "string" || !wf.change.trim()) errors.push(`worldFacts[${i}].change 必须是非空字符串`);
    if (!Number.isInteger(wf.chapter) || wf.chapter < 1) errors.push(`worldFacts[${i}].chapter 必须是正整数`);
  }
  for (const [i, ev] of (ledger.timeline ?? []).entries()) {
    if (!Number.isInteger(ev?.chapter) || ev.chapter < 0) errors.push(`timeline[${i}].chapter 必须是非负整数`);
    if (typeof ev?.event !== "string" || !ev.event.trim()) errors.push(`timeline[${i}].event 必须是非空字符串`);
  }
  return errors;
}

export async function listNovelDiskFiles(novelDir, layout) {
  const results = [];
  async function walk(relBase) {
    const abs = path.join(novelDir, relBase);
    let entries;
    try { entries = await readdir(abs, { withFileTypes: true }); }
    catch (err) { if (err?.code === "ENOENT") return; throw err; }
    for (const entry of entries) {
      const rel = `${relBase}/${entry.name}`.replaceAll("\\", "/");
      if (rel === layout.stateRel) continue;
      if (rel === ".ani-novel/autorun" || rel.startsWith(".ani-novel/autorun/")) continue;
      if (rel === layout.versionsRootRel || rel.startsWith(`${layout.versionsRootRel}/`)) continue;
      if (rel === layout.marketRadarDir || rel === layout.marketReportsDir || rel === layout.preferencesRel || rel === layout.memeRadarDir) continue;
      if (entry.isDirectory()) await walk(rel);
      else if (entry.isFile() && /\.(?:md|ya?ml|txt|json)$/i.test(entry.name)) results.push(rel);
    }
  }
  for (const root of layout.scanRoots) await walk(root);
  return results.sort();
}

export async function loadState(novelDir) {
  const obsidianRaw = await readOptional(path.join(novelDir, ".ani-novel/novel-state.yaml"));
  if (obsidianRaw !== null) {
    const state = parseYaml(obsidianRaw);
    if (!state || typeof state !== "object") throw new CliError("STATE_INVALID", ".ani-novel/novel-state.yaml 解析失败。");
    state.files ??= {};
    state.layout ??= "obsidian";
    state.scope ??= "long";
    return { state, layout: getLayout(state.layout) };
  }
  const stdRaw = await readOptional(path.join(novelDir, "novel-state.yaml"));
  if (stdRaw !== null) {
    const state = parseYaml(stdRaw);
    if (!state || typeof state !== "object") throw new CliError("STATE_INVALID", "novel-state.yaml 解析失败。");
    state.files ??= {};
    state.layout ??= "standard";
    state.scope ??= "long";
    return { state, layout: getLayout(state.layout) };
  }
  throw new CliError("NOVEL_NOT_FOUND", `未找到 novel-state.yaml（已检查 .ani-novel/novel-state.yaml 与根目录），请先运行 init。`);
}

export async function saveState(novelDir, state, layout, writer = atomicWrite) {
  state.updatedAt = new Date().toISOString();
  await writer(path.join(novelDir, layout.stateRel), stringifyYaml(state));
}

export function upsertSyncBlock(existing, defaultHeader, syncedBody) {
  const block = `${SYNC_START}\n${syncedBody.trimEnd()}\n${SYNC_END}`;
  if (existing === null) return `${defaultHeader.trimEnd()}\n\n${block}\n`;
  const startIdx = existing.indexOf(SYNC_START);
  const endIdx = existing.indexOf(SYNC_END);
  if (startIdx >= 0 && endIdx > startIdx) {
    return `${existing.slice(0, startIdx)}${block}${existing.slice(endIdx + SYNC_END.length)}`;
  }
  return `${existing.trimEnd()}\n\n${block}\n`;
}

export async function advanceVolume(novelDir, targetVolume = undefined) {
  const { state, layout } = await loadState(novelDir);
  const nextVol = targetVolume !== undefined ? Number(targetVolume) : (state.currentVolume + 1);
  if (!Number.isInteger(nextVol) || nextVol < 1 || nextVol === state.currentVolume) {
    throw new CliError("INVALID_VOLUME", `目标卷号无效（必须为大于等于 1 且不同于当前卷 ${state.currentVolume} 的整数）：${targetVolume}`);
  }
  state.currentVolume = nextVol;
  delete state.confirmedPlan;
  await saveState(novelDir, state, layout);
  return {
    ok: true,
    layout: layout.name,
    currentVolume: state.currentVolume,
    nextChapter: state.nextChapter,
    volumePlanRel: layout.volumePlanRel(nextVol),
    volumeCurveRel: layout.volumeCurveRel(nextVol),
    planConfirmed: false,
  };
}

export async function setNovelPhase(novelDir, phase) {
  if (!["discovery", "writing", "completed"].includes(phase)) {
    throw new CliError("INVALID_PHASE", `phase 仅支持 discovery / writing / completed（收到：${phase}）`);
  }
  const { state, layout } = await loadState(novelDir);
  if (phase === "writing") {
    const required = state.scope === "short"
      ? [layout.blueprintRel, layout.ledgerRel]
      : [layout.blueprintRel, layout.ledgerRel, layout.bookCurveRel];
    const missing = [];
    for (const rel of required) {
      if (await readOptional(path.join(novelDir, rel)) === null) missing.push(rel);
    }
    if (missing.length) {
      throw new CliError("BLUEPRINT_INCOMPLETE", `缺少进入 writing 阶段的必要文件：${missing.join("、")}`, { missing });
    }
  }
  const previousPhase = state.phase;
  state.phase = phase;
  await saveState(novelDir, state, layout);
  return { ok: true, layout: layout.name, previousPhase, phase: state.phase };
}

export async function setStyleSample(novelDir, { text = undefined, clear = false } = {}) {
  const { state, layout } = await loadState(novelDir);
  if (clear) {
    delete state.styleSample;
    await saveState(novelDir, state, layout);
    return { ok: true, cleared: true, styleSample: null, chars: 0, maxChars: 1600, statePath: layout.stateRel };
  }
  const clean = String(text ?? "").replace(/\r\n?/g, "\n").trim();
  if (!clean) throw new CliError("STYLE_SAMPLE_EMPTY", "文风母本不能为空；如需移除请用 --clear。", undefined, 2);
  const len = Array.from(clean).length;
  if (len > 1600) throw new CliError("STYLE_SAMPLE_TOO_LONG", `文风母本 ${len} 字，超过上限 1600 字，请只保留最具代表性的片段。`, { chars: len, maxChars: 1600 }, 2);
  state.styleSample = clean;
  await saveState(novelDir, state, layout);
  return { ok: true, cleared: false, styleSample: clean, chars: len, maxChars: 1600, statePath: layout.stateRel };
}

export async function recordPreference(novelDir, { kind, value, scope = "novel", excerpt = undefined }) {
  if (!["choice", "like", "dislike"].includes(kind)) {
    throw new CliError("INVALID_PREFERENCE", `kind 仅支持 choice / like / dislike（收到：${kind}）`);
  }
  if (!["novel", "global"].includes(scope)) {
    throw new CliError("INVALID_PREFERENCE", `scope 仅支持 novel / global（收到：${scope}）`);
  }
  const cleanValue = String(value ?? "").trim();
  if (!cleanValue || cleanValue.length > 500) {
    throw new CliError("INVALID_PREFERENCE", "value 必须为 1–500 字符的非空字符串。");
  }
  const { layout } = await loadState(novelDir);
  const prefPath = path.join(novelDir, layout.preferencesRel);
  const existingRaw = await readOptional(prefPath);
  const existing = existingRaw ? parseYaml(existingRaw) : null;
  const priorSignals = Array.isArray(existing?.signals) ? existing.signals : [];
  const signal = {
    id: randomUUID(),
    kind,
    scope,
    value: cleanValue,
    ...(excerpt && String(excerpt).trim() ? { excerpt: String(excerpt).trim().slice(0, 1000) } : {}),
    createdAt: new Date().toISOString(),
  };
  const signals = [...priorSignals, signal].slice(-200);
  await atomicWrite(prefPath, stringifyYaml({ signals }));
  return { ok: true, preferencesPath: prefPath, totalSignals: signals.length, recorded: signal };
}

export async function listPreferences(novelDir, { limit = 20, scope = "all" } = {}) {
  if (!["all", "novel", "global"].includes(scope)) {
    throw new CliError("INVALID_PREFERENCE", `scope 仅支持 all / novel / global（收到：${scope}）`);
  }
  const { layout } = await loadState(novelDir);
  const prefPath = path.join(novelDir, layout.preferencesRel);
  const existingRaw = await readOptional(prefPath);
  const existing = existingRaw ? parseYaml(existingRaw) : null;
  const all = Array.isArray(existing?.signals) ? existing.signals : [];
  const filtered = scope === "all" ? all : all.filter((s) => (s?.scope ?? "novel") === scope);
  const n = Math.max(1, Math.min(200, Number(limit) || 20));
  return {
    ok: true,
    preferencesPath: prefPath,
    totalCount: all.length,
    signals: filtered.slice(-n),
  };
}

function chapterProseChars(markdown) {
  const body = stripFrontmatter(markdown).replace(/^#{1,6}\s+[^\r\n]*\r?\n?/, "").trim();
  return body.replace(/\s+/g, "").length;
}

export async function computeBookStats(novelDir, ctx = null) {
  const { state, layout } = ctx ?? await loadState(novelDir);
  const diskFiles = await listNovelDiskFiles(novelDir, layout);
  const count = Math.max(0, (state.nextChapter ?? 1) - 1);
  const chapters = [];
  const chapterContents = [];
  for (let c = 1; c <= count; c += 1) {
    const rel = layout.findChapterRel(diskFiles, c);
    if (!rel) continue;
    const raw = await readOptional(path.join(novelDir, rel));
    if (raw === null) continue;
    const { frontmatter, body } = parseFrontmatter(raw);
    const heading = body.match(/^#{1,6}\s+(.+)$/m)?.[1]?.trim() ?? path.basename(rel, ".md");
    const chars = chapterProseChars(raw);
    const style = analyzeProseStyle(raw);
    const lengthStatus = chars < CHAPTER_LENGTH.hardMin ? "too_short" : chars < CHAPTER_LENGTH.targetMin ? "below_target" : chars > CHAPTER_LENGTH.hardMax ? "too_long" : "ok";
    chapters.push({
      chapter: c,
      path: rel,
      title: heading,
      chars,
      lengthStatus,
      dashHits: style.dashHits,
      dialogueChars: style.dialogueChars,
      dialogueRatio: style.dialogueRatio,
      styleWarningCount: style.warnings.length,
      ...(typeof frontmatter?.summary === "string" && frontmatter.summary.trim() ? { summary: frontmatter.summary.trim() } : {}),
    });
    chapterContents.push({ chapter: c, text: stripFrontmatter(raw) });
  }
  const totalChars = chapters.reduce((sum, ch) => sum + ch.chars, 0);
  const avgChars = chapters.length ? Math.round(totalChars / chapters.length) : 0;
  const dashTotal = chapters.reduce((sum, ch) => sum + ch.dashHits, 0);
  const dialogueCharsTotal = chapters.reduce((sum, ch) => sum + ch.dialogueChars, 0);
  const overallDialogueRatio = totalChars > 0 ? Number((dialogueCharsTotal / totalChars).toFixed(3)) : 0;
  const belowMinChapters = chapters.filter((ch) => ch.chars < CHAPTER_LENGTH.hardMin).map((ch) => ch.chapter);
  const belowTargetChapters = chapters.filter((ch) => ch.lengthStatus === "below_target").map((ch) => ch.chapter);
  const overMaxChapters = chapters.filter((ch) => ch.chars > CHAPTER_LENGTH.hardMax).map((ch) => ch.chapter);
  let shortest = null;
  let longest = null;
  for (const ch of chapters) {
    if (!shortest || ch.chars < shortest.chars) shortest = { chapter: ch.chapter, chars: ch.chars };
    if (!longest || ch.chars > longest.chars) longest = { chapter: ch.chapter, chars: ch.chars };
  }

  const ledgerRaw = await readOptional(path.join(novelDir, layout.ledgerRel));
  const ledger = ledgerRaw ? parseYaml(ledgerRaw) : {};
  const openThreads = Array.isArray(ledger?.openThreads) ? ledger.openThreads : [];
  const openCount = openThreads.filter((t) => t.status === "open").length;
  const advancedCount = openThreads.filter((t) => t.status === "advanced").length;
  const resolvedCount = openThreads.filter((t) => t.status === "resolved").length;
  const resolutionRate = openThreads.length ? Number((resolvedCount / openThreads.length).toFixed(4)) : 0;

  const characterAppearances = (ledger?.characters ?? []).map((c) => ({
    id: c.id,
    name: c.name,
    chapters: chapterContents
      .filter((ch) => c.name && ch.text.includes(c.name))
      .map((ch) => ch.chapter),
  }));

  const actRaw = await readOptional(path.join(novelDir, layout.actualCurveRel(state.currentVolume)));
  const tgtRaw = await readOptional(path.join(novelDir, layout.volumeCurveRel(state.currentVolume)));
  const actCurve = actRaw ? parseYaml(actRaw) : null;
  const tgtCurve = tgtRaw ? parseYaml(tgtRaw) : null;
  const tensionDiagnostics = actCurve?.points ? diagnoseTension(actCurve.points, tgtCurve?.points ?? []) : [];

  return {
    ok: true,
    layout: layout.name,
    title: state.title,
    phase: state.phase,
    genre: state.genre ?? null,
    currentVolume: state.currentVolume,
    nextChapter: state.nextChapter,
    chapterCount: chapters.length,
    totalChars,
    avgChars,
    shortest,
    longest,
    chapters,
    aggregate: {
      dashTotal,
      bookDashLimit: DASH_LIMIT.book,
      dialogueCharsTotal,
      overallDialogueRatio,
      belowMinChapters,
      belowTargetChapters,
      overMaxChapters,
      chapterLengthRule: { min: CHAPTER_LENGTH.targetMin, max: CHAPTER_LENGTH.targetMax, hardMin: CHAPTER_LENGTH.hardMin, hardMax: CHAPTER_LENGTH.hardMax },
    },
    dashTotal,
    overallDialogueRatio,
    belowMinChapters,
    belowTargetChapters,
    overMaxChapters,
    characterAppearances,
    threads: {
      open: openCount,
      advanced: advancedCount,
      resolved: resolvedCount,
      total: openThreads.length,
      resolutionRate,
    },
    tensionDiagnostics,
  };
}

export async function assembleChapterContext(novelDir, options = {}) {
  const { state, layout } = await loadState(novelDir);
  const chapter = options.chapter !== undefined ? Number(options.chapter) : state.nextChapter;
  if (!Number.isInteger(chapter) || chapter < 1) {
    throw new CliError("INVALID_ARGS", `章节号必须为正整数：${options.chapter}`);
  }
  const role = options.role ? String(options.role) : "writer";
  if (role !== "writer" && role !== "critic") {
    throw new CliError("INVALID_ARGS", `role 仅支持 writer 或 critic（收到：${role}）`);
  }
  const brief = options.brief ? String(options.brief).trim() : null;
  const baseBudget = options.full === true ? CONTEXT_BUDGET_FULL : CONTEXT_BUDGET_DEFAULTS;
  const budgetCfg = { ...baseBudget, ...(options.budget ?? {}) };
  if (options.budgetChars !== undefined) budgetCfg.maxChars = Number(options.budgetChars);
  if (!Number.isFinite(budgetCfg.maxChars) || budgetCfg.maxChars < 2000) {
    throw new CliError("INVALID_ARGS", "context budget maxChars 须为不小于 2000 的数字");
  }
  const trimmed = [];
  const dropped = [];
  const diskFiles = await listNovelDiskFiles(novelDir, layout);

  // Layer 3: chapterCard
  const vpRel = layout.volumePlanRel(state.currentVolume);
  const vpRaw = await readOptional(path.join(novelDir, vpRel));
  const bpRaw = await readOptional(path.join(novelDir, layout.blueprintRel));
  const worldRaw = layout.worldRel ? await readOptional(path.join(novelDir, layout.worldRel)) : null;
  const planSource = vpRaw ?? (state.scope === "short" ? bpRaw : null);
  let chapterCard = planSource ? extractChapterCardSection(planSource, chapter) : null;
  if (!chapterCard && state.scope === "short" && bpRaw) chapterCard = extractChapterCardSection(bpRaw, chapter);

  // Layer 4: tensionWindow (N-1 .. N+1)
  const vcRaw = await readOptional(path.join(novelDir, layout.volumeCurveRel(state.currentVolume)));
  const vc = vcRaw ? parseYaml(vcRaw) : null;
  const tensionWindow = Array.isArray(vc?.points)
    ? vc.points.filter((p) => p.chapter >= chapter - 1 && p.chapter <= chapter + 1).sort((a, b) => a.chapter - b.chapter)
    : [];

  // Layer 5: globalDesign（长设定按预算保留首尾锚点）
  const bpTrim = truncateMiddleText(bpRaw ?? "", budgetCfg.maxBlueprintChars, "总纲/蓝图");
  if (bpTrim.truncated) {
    trimmed.push({ section: "globalDesign.blueprint", originalChars: bpTrim.originalChars, keptChars: bpTrim.text.length });
  }
  const worldTrim = truncateMiddleText(worldRaw ?? "", budgetCfg.maxWorldChars, "世界观");
  if (worldTrim.truncated) {
    trimmed.push({ section: "globalDesign.world", originalChars: worldTrim.originalChars, keptChars: worldTrim.text.length });
  }
  const globalDesign = {
    blueprintRel: layout.blueprintRel,
    blueprint: bpRaw !== null ? bpTrim.text : null,
    ...(bpTrim.truncated ? { blueprintTruncated: true, blueprintOriginalChars: bpTrim.originalChars } : {}),
    ...(layout.worldRel ? {
      worldRel: layout.worldRel,
      world: worldRaw !== null ? worldTrim.text : null,
      ...(worldTrim.truncated ? { worldTruncated: true, worldOriginalChars: worldTrim.originalChars } : {}),
    } : {}),
  };

  // Prior chapter summaries and previous chapter tail (only chapters < N).
  const priorEntries = [];
  let previousChapter = null;
  for (let k = 1; k < chapter; k += 1) {
    const rel = layout.findChapterRel(diskFiles, k);
    if (!rel) continue;
    const raw = await readOptional(path.join(novelDir, rel));
    if (raw === null) continue;
    const parsed = parseFrontmatter(raw);
    const fm = parsed.frontmatter ?? {};
    const summary = String(fm.summary ?? "").trim().slice(0, 160);
    const heading = (parsed.body.match(/^#{1,6}\s+([^\r\n]+)/)?.[1] ?? "").trim();
    if (summary) priorEntries.push({ chapter: k, title: heading || `第${k}章`, summary });
    if (k === chapter - 1) {
      const clean = stripFrontmatter(raw);
      const shouldTruncate = clean.length > budgetCfg.previousFullIfShortChars && clean.length > budgetCfg.previousTailChars;
      const content = shouldTruncate ? clean.slice(-budgetCfg.previousTailChars) : clean;
      previousChapter = {
        path: rel,
        content,
        summary: summary || null,
        truncated: shouldTruncate,
        originalChars: clean.length,
        ...(shouldTruncate ? { retainedTailChars: content.length } : {}),
      };
      if (shouldTruncate) trimmed.push({ section: "previousChapter", originalChars: clean.length, keptChars: content.length, strategy: "tail" });
    }
  }

  // Rolling memory: earliest anchors + recent summaries, capped by chars.
  const chosenIdx = [];
  const earliestCount = Math.min(Number(budgetCfg.rollingMemoryEarliest) || 0, priorEntries.length);
  for (let i = 0; i < earliestCount; i += 1) chosenIdx.push(i);
  for (let i = Math.max(earliestCount, priorEntries.length - (Number(budgetCfg.rollingMemoryRecent) || 0)); i < priorEntries.length; i += 1) {
    if (!chosenIdx.includes(i)) chosenIdx.push(i);
  }
  chosenIdx.sort((a, b) => a - b);
  const lineFor = (e) => `第${e.chapter}章${e.title && e.title !== `第${e.chapter}章` ? `《${e.title}》` : ""}：${e.summary}`;
  const renderMemory = (idx) => {
    const lines = [];
    for (let j = 0; j < idx.length; j += 1) {
      if (j > 0 && idx[j] > idx[j - 1] + 1) lines.push("……（中段章节摘要已归档，仅保留开篇锚点与近期进展）……");
      lines.push(lineFor(priorEntries[idx[j]]));
    }
    return lines.join("\n");
  };
  let memoryIdx = [...chosenIdx];
  let rollingText = renderMemory(memoryIdx);
  while (rollingText.length > budgetCfg.rollingMemoryChars && memoryIdx.length > earliestCount) {
    // Drop the oldest recent summary first; keep the earliest anchors.
    memoryIdx.splice(earliestCount, 1);
    rollingText = renderMemory(memoryIdx);
  }
  if (rollingText.length > budgetCfg.rollingMemoryChars) {
    rollingText = rollingText.slice(-budgetCfg.rollingMemoryChars);
    trimmed.push({ section: "rollingMemory", originalChars: renderMemory(memoryIdx).length, keptChars: rollingText.length, strategy: "tail" });
  }
  const rollingMemory = {
    entries: memoryIdx.map((i) => priorEntries[i]),
    totalSummarizedChapters: priorEntries.length,
    omittedCount: priorEntries.length - memoryIdx.length,
    text: rollingText,
  };
  if (rollingMemory.omittedCount > 0) dropped.push({ section: "rollingMemory", omittedSummaries: rollingMemory.omittedCount });

  // Next 1-2 chapter cards as read-only roadmap (direction only, no scene spoilers beyond the card).
  const roadmapItems = [];
  if (planSource) {
    for (let k = chapter + 1; k <= chapter + budgetCfg.nextRoadmapChapters; k += 1) {
      const section = extractChapterCardSection(planSource, k);
      if (!section) continue;
      const compact = section.replace(/^#{1,6}[^\r\n]*\r?\n?/, "").replace(/\s+/g, " ").trim().slice(0, budgetCfg.nextRoadmapEachChars);
      if (compact) roadmapItems.push({ chapter: k, summary: compact });
    }
  }
  const nextRoadmap = {
    chapters: roadmapItems,
    text: roadmapItems.map((r) => `第${r.chapter}章路标：${r.summary}`).join("\n"),
  };

  // Layer 7: ledger + selected unresolved threads (urgent/overdue first).
  const ledgerRaw = await readOptional(path.join(novelDir, layout.ledgerRel));
  const parsedLedger = ledgerRaw ? parseYaml(ledgerRaw) : {};
  const allThreads = (parsedLedger?.openThreads ?? []).filter((t) => t.status !== "resolved");
  const rankedThreads = allThreads
    .map((t, i) => ({ t, i, urgency: threadUrgency(t, chapter) }))
    .sort((a, b) => a.urgency.rank - b.urgency.rank
      || ((Number.isFinite(Number(a.t.dueTo)) ? Number(a.t.dueTo) : Number.MAX_SAFE_INTEGER) - (Number.isFinite(Number(b.t.dueTo)) ? Number(b.t.dueTo) : Number.MAX_SAFE_INTEGER))
      || ((Number(a.t.introducedChapter) || 0) - (Number(b.t.introducedChapter) || 0))
      || (a.i - b.i));
  const threadCap = options.finalChapter === true ? budgetCfg.maxThreadsFinale : budgetCfg.maxThreads;
  const unresolvedThreads = rankedThreads.slice(0, threadCap).map((x) => ({ ...x.t, urgency: x.urgency.label }));
  if (rankedThreads.length > unresolvedThreads.length) {
    dropped.push({ section: "ledger.unresolvedThreads", total: rankedThreads.length, kept: unresolvedThreads.length, strategy: "urgency" });
  }
  const tailItems = (arr, limit = budgetCfg.ledgerTailItems) => (Array.isArray(arr) ? arr.slice(-limit) : arr);
  const allWorldFacts = Array.isArray(parsedLedger.worldFacts)
    ? parsedLedger.worldFacts.filter((wf) => Number(wf?.chapter) > 0 && Number(wf.chapter) < chapter)
    : [];
  const worldFacts = allWorldFacts.slice(-budgetCfg.ledgerTailItems);
  if (Array.isArray(parsedLedger.timeline) && parsedLedger.timeline.length > budgetCfg.ledgerTailItems) {
    trimmed.push({ section: "ledger.timeline", originalItems: parsedLedger.timeline.length, keptItems: budgetCfg.ledgerTailItems, strategy: "tail" });
  }
  if (Array.isArray(parsedLedger.continuity) && parsedLedger.continuity.length > budgetCfg.ledgerTailItems) {
    trimmed.push({ section: "ledger.continuity", originalItems: parsedLedger.continuity.length, keptItems: budgetCfg.ledgerTailItems, strategy: "tail" });
  }
  if (allWorldFacts.length > budgetCfg.ledgerTailItems) {
    trimmed.push({ section: "ledger.worldFacts", originalItems: allWorldFacts.length, keptItems: budgetCfg.ledgerTailItems, strategy: "tail" });
  }

  // Layer 6: characters — always all if small; otherwise rank by chapter references + core tags.
  const charFiles = [];
  const charPrefix = `${layout.charactersDir}/`;
  for (const rel of diskFiles.filter((p) => p.startsWith(charPrefix) && p.endsWith(".md"))) {
    const content = await readOptional(path.join(novelDir, rel));
    if (content === null) continue;
    const id = extractCharacterId(rel, content, layout) ?? path.basename(rel, ".md");
    const name = extractCharacterDisplayName({ id, content });
    charFiles.push({ id, name, path: rel, content });
  }
  const charPrimaryRef = `${brief ?? ""}\n${chapterCard ?? ""}`;
  const refParts = [
    brief ?? "",
    chapterCard ?? "",
    previousChapter?.content ?? "",
    nextRoadmap.text,
    unresolvedThreads.map((t) => `${t.text ?? ""} ${t.title ?? ""}`).join("\n"),
  ];
  const refText = refParts.join("\n");
  const ledgerRefText = [
    brief ?? "",
    chapterCard ?? "",
    previousChapter?.content ?? "",
  ].join("\n");
  const totalCharSize = charFiles.reduce((sum, c) => sum + c.content.length, 0);
  let characters = charFiles;
  let characterMode = "all";
  if (totalCharSize > budgetCfg.maxCharacterChars || charFiles.length > budgetCfg.maxCharacters) {
    characterMode = "relevant";
    const rankedChars = charFiles.map((c, i) => {
      const fm = parseFrontmatter(c.content).frontmatter ?? {};
      const tags = Array.isArray(fm.tags) ? fm.tags : String(fm.tags ?? "").split(/[,，\s]+/);
      const roleText = `${tags.join(" ")} ${fm.role ?? ""} ${fm.角色 ?? ""}`;
      const aliases = [
        ...(Array.isArray(fm.aliases) ? fm.aliases : String(fm.aliases ?? fm["别名"] ?? "").split(/[,，、\s]+/)),
      ].map((x) => String(x ?? "").trim()).filter(Boolean);
      const keys = [...new Set([c.name, c.id, ...aliases].filter(Boolean))];
      const primaryHits = keys.reduce((sum, k) => sum + countOccurrences(charPrimaryRef, k), 0);
      const secondaryHits = keys.reduce((sum, k) => sum + countOccurrences(previousChapter?.content ?? "", k), 0);
      const isCore = /主角|女主|男主|核心/.test(roleText);
      return { c, i, hits: primaryHits + secondaryHits, isCore, score: primaryHits * 40 + secondaryHits * 10 + (isCore ? 15 : 0) - i * 0.001 };
    }).sort((a, b) => b.score - a.score);
    const selected = [];
    let used = 0;
    for (const row of rankedChars) {
      if (selected.length >= budgetCfg.maxCharacters) break;
      if (selected.length > 0 && used + row.c.content.length > budgetCfg.maxCharacterChars) continue;
      selected.push(row);
      used += row.c.content.length;
    }
    characters = selected.sort((a, b) => a.i - b.i).map((x) => x.c);
  }
  if (characters.length < charFiles.length) {
    dropped.push({ section: "characters", total: charFiles.length, kept: characters.length, strategy: "relevance" });
  }

  // Trim ledger.characters to relevant entries + recent array tails (full ledger stays intact on disk).
  const rawLedgerChars = Array.isArray(parsedLedger.characters) ? parsedLedger.characters : [];
  const selectedCharIds = new Set(characters.map((c) => c.id));
  const selectedCharNames = new Set(characters.map((c) => c.name));
  const ledgerCharsKept = [];
  for (const entry of rawLedgerChars) {
    if (!entry || typeof entry !== "object") continue;
    const id = String(entry.id ?? "");
    const name = String(entry.name ?? "");
    const roleLabel = String(entry.role ?? "");
    const isCore = id === "hero" || /主角|女主|男主|核心/.test(roleLabel);
    const isReferenced = (id && selectedCharIds.has(id))
      || (name && (selectedCharNames.has(name) || ledgerRefText.includes(name)))
      || (id && ledgerRefText.includes(id));
    if (!isCore && !isReferenced) continue;
    // When full character card is already included in this context, omit duplicate static role/goal text.
    const clone = options.full !== true && ((id && selectedCharIds.has(id)) || (name && selectedCharNames.has(name)))
      ? {
        id: entry.id,
        name: entry.name,
        ...(entry.state !== undefined ? { state: entry.state } : {}),
        ...(Array.isArray(entry.knowledge) ? { knowledge: entry.knowledge } : {}),
        ...(Array.isArray(entry.items) ? { items: entry.items } : {}),
        ...(Array.isArray(entry.abilities) ? { abilities: entry.abilities } : {}),
        ...(Array.isArray(entry.relationships) ? { relationships: entry.relationships } : {}),
      }
      : { ...entry };
    const trimField = (field, limit) => {
      if (!Array.isArray(clone[field]) || clone[field].length <= limit) return;
      trimmed.push({
        section: `ledger.characters.${id || name || "unknown"}.${field}`,
        originalItems: clone[field].length,
        keptItems: limit,
        strategy: "tail",
      });
      clone[field] = clone[field].slice(-limit);
    };
    trimField("knowledge", budgetCfg.ledgerCharKnowledgeTail);
    trimField("items", budgetCfg.ledgerCharItemsTail);
    trimField("abilities", budgetCfg.ledgerCharAbilitiesTail);
    trimField("relationships", budgetCfg.ledgerCharRelationshipsTail);
    ledgerCharsKept.push(clone);
  }
  if (rawLedgerChars.length > ledgerCharsKept.length) {
    dropped.push({ section: "ledger.characters", total: rawLedgerChars.length, kept: ledgerCharsKept.length, strategy: "relevance" });
  }

  // Omit duplicate raw openThreads (which includes resolved threads); consumers read unresolvedThreads.
  const { openThreads: _omitOpenThreads, ...ledgerRest } = parsedLedger;
  const ledger = {
    ...ledgerRest,
    ...(Array.isArray(parsedLedger.characters) ? { characters: ledgerCharsKept } : {}),
    unresolvedThreads,
    ...(allWorldFacts.length || Array.isArray(parsedLedger.worldFacts) ? { worldFacts } : {}),
    ...(Array.isArray(parsedLedger.timeline) ? { timeline: tailItems(parsedLedger.timeline) } : {}),
    ...(Array.isArray(parsedLedger.continuity) ? { continuity: tailItems(parsedLedger.continuity) } : {}),
  };

  // Layer 9: activeAdaptations + recentPreferences
  const adaptPrefix = `${layout.adaptationsDir}/`;
  const activeAdaptations = [];
  const skippedAdaptations = [];
  for (const rel of diskFiles.filter((p) => p.startsWith(adaptPrefix) && p.endsWith(".yaml"))) {
    const raw = await readOptional(path.join(novelDir, rel));
    if (!raw) continue;
    let ad;
    try { ad = parseYaml(raw); } catch { continue; }
    if (ad?.status !== "approved") continue;
    const from = ad?.scope?.fromChapter;
    const to = ad?.scope?.toChapter;
    if (!Number.isInteger(from) || !Number.isInteger(to) || chapter < from || chapter > to) continue;

    let stale = false;
    if (ad?.authorityFiles && typeof ad.authorityFiles === "object") {
      for (const [ap, expectedSha] of Object.entries(ad.authorityFiles)) {
        const curRaw = await readOptional(path.join(novelDir, ap));
        if (curRaw === null || contentHash(curRaw) !== expectedSha) {
          stale = true;
          break;
        }
      }
    }
    if (stale) {
      skippedAdaptations.push({ path: rel, id: ad.id ?? path.basename(rel, ".yaml"), reason: "stale" });
      continue;
    }
    if (role === "writer") {
      activeAdaptations.push({
        id: ad.id,
        path: rel,
        summary: ad.summary,
        constraints: Array.isArray(ad?.constraints?.writing) ? ad.constraints.writing : [],
      });
    } else {
      activeAdaptations.push({
        id: ad.id,
        path: rel,
        summary: ad.summary,
        constraints: Array.isArray(ad?.constraints?.review) ? ad.constraints.review : [],
        doNotCopy: (ad.selectedInsights ?? []).map((i) => ({ id: i.id, title: i.title, doNotCopy: i.doNotCopy })),
      });
    }
  }

  const prefResult = await listPreferences(novelDir, { limit: budgetCfg.maxPreferences });
  const recentPreferences = prefResult.signals;
  const styleSample = typeof state.styleSample === "string" && state.styleSample.trim() ? state.styleSample.trim().slice(0, 1600) : null;
  const ruleCards = getEnabledRuleCards(state);
  const staticDigest = contentHash(JSON.stringify({
    title: state.title ?? null,
    scope: state.scope ?? null,
    genre: state.genre ?? null,
    blueprint: bpRaw,
    world: worldRaw,
    decisions: parsedLedger.decisions ?? [],
    worldRules: parsedLedger.worldRules ?? [],
    customStyleRules: state.customStyleRules ?? null,
    preferences: recentPreferences,
    styleSample,
    ruleCards,
  }));

  const layers = {
    task: {
      role,
      chapter,
      volume: state.currentVolume,
      title: state.title,
      layout: layout.name,
      scope: state.scope,
      nextChapter: state.nextChapter,
      genre: state.genre ?? null,
    },
    brief,
    chapterCard,
    tensionWindow,
    nextRoadmap,
    globalDesign,
    characters,
    ledger,
    rollingMemory,
    previousChapter,
    styleSample,
    ruleCards,
    activeAdaptations,
    recentPreferences,
  };
  const deltaRequested = options.delta === true && options.full !== true;
  const deltaFallbackReason = deltaRequested && !options.deltaBaselineDigest ? "NO_BASELINE" : deltaRequested && options.deltaBaselineDigest !== staticDigest ? "STATIC_CHANGED" : null;
  if (deltaRequested && !deltaFallbackReason) {
    layers.globalDesign = { staticLayersOmitted: true, staticDigest };
    layers.ledger = { ...layers.ledger, decisions: [], worldRules: [] };
    layers.styleSample = null;
    layers.ruleCards = [];
    layers.recentPreferences = [];
  }
  // Chapter-local, dynamic and optional even in a delta. Never pass source titles to the writer.
  if (role === "writer" && options.includeMemeHint !== false && chapter === state.nextChapter && state.phase !== "completed") {
    try {
      const selected = await readMemeSelection(novelDir, layout, state, chapter);
      if (selected) layers.memeHint = selected.adaptation;
    } catch (err) {
      dropped.push({ section: "memeHint", reason: err.code ?? "READ_FAILED" });
    }
  }
  const totalChars = JSON.stringify(layers).length;
  const overBudget = totalChars > budgetCfg.maxChars;
  const budget = {
    maxChars: budgetCfg.maxChars,
    totalChars,
    overBudget,
    trimmed,
    dropped,
    sections: {
      rollingMemoryChars: rollingText.length,
      previousChapterChars: previousChapter?.content?.length ?? 0,
      charactersChars: characters.reduce((sum, c) => sum + c.content.length, 0),
      charactersMode: characterMode,
      charactersSelected: characters.length,
      charactersTotal: charFiles.length,
      unresolvedThreadsTotal: allThreads.length,
      unresolvedThreadsSelected: unresolvedThreads.length,
      ledgerCharactersTotal: rawLedgerChars.length,
      ledgerCharactersSelected: ledgerCharsKept.length,
      worldFactsTotal: allWorldFacts.length,
      worldFactsSelected: worldFacts.length,
      nextRoadmapChapters: roadmapItems.length,
      globalDesignChars: JSON.stringify(globalDesign).length,
      ledgerChars: JSON.stringify(ledger).length,
      styleSampleChars: styleSample ? Array.from(styleSample).length : 0,
      ruleCardsCount: ruleCards.length,
      memeHintChars: layers.memeHint?.length ?? 0,
    },
  };
  return { ok: true, role, chapter, layers, skippedAdaptations, totalChars, budget, staticDigest, ...(deltaRequested ? { staticLayersOmitted: !deltaFallbackReason, ...(deltaFallbackReason ? { deltaFallbackReason } : {}) } : {}) };
}

export async function renderObsidianDashboard(novelDir, state, layout, existing = null) {
  const stats = await computeBookStats(novelDir, { state, layout });
  const diskFiles = await listNovelDiskFiles(novelDir, layout);
  const charPrefix = `${layout.charactersDir}/`;
  const charLinks = diskFiles
    .filter((p) => p.startsWith(charPrefix) && p.endsWith(".md"))
    .map((p) => `- [[${path.basename(p, ".md")}]]`);

  const parentDir = path.dirname(novelDir);
  let parentHasObsidian = false;
  if (parentDir !== novelDir) {
    try { parentHasObsidian = (await stat(path.join(parentDir, ".obsidian"))).isDirectory(); }
    catch { parentHasObsidian = false; }
  }
  const marketCandidateDirs = [
    ...(parentHasObsidian ? [
      path.join(parentDir, "00_市场雷达"),
      path.join(parentDir, "市场雷达"),
      path.join(parentDir, "market-radar"),
    ] : []),
    path.join(novelDir, layout.marketReportsDir),
    path.join(novelDir, "市场雷达"),
    path.join(novelDir, "04_资料与审查/market-radar"),
  ];
  let hasMarketSnap = false;
  let hasMarketSum = false;
  for (const dir of marketCandidateDirs) {
    if (!hasMarketSnap && await readOptional(path.join(dir, "最新榜单快照.md")) !== null) hasMarketSnap = true;
    if (!hasMarketSum && await readOptional(path.join(dir, "最新题材分析.md")) !== null) hasMarketSum = true;
  }

  const navItems = ["[[世界观]]", "[[总纲]]", "[[人物状态]]", "[[时间线]]", "[[伏笔]]"];
  if (hasMarketSnap) navItems.push("[[最新榜单快照]]");
  if (hasMarketSum) navItems.push("[[最新题材分析]]");

  const chapterLines = stats.chapters.length
    ? stats.chapters.map((ch) => `- [[${path.basename(ch.path, ".md")}]] · ${ch.chars} 字${ch.summary ? ` — ${ch.summary}` : ""}`)
    : ["- _暂无已提交章节_"];

  const ledgerRaw = await readOptional(path.join(novelDir, layout.ledgerRel));
  const ledger = ledgerRaw ? parseYaml(ledgerRaw) : {};
  const unresolved = (ledger?.openThreads ?? []).filter((t) => t.status !== "resolved");
  const threadLines = unresolved.length
    ? unresolved.map((t) => `- \`${t.id}\` [${t.kind}/${t.status}] ${t.text}`)
    : ["- 无未回收伏笔"];

  const diagLines = stats.tensionDiagnostics.length
    ? stats.tensionDiagnostics.map((d) => `- \`${d.type}\`（第 ${d.fromChapter}–${d.toChapter} 章）：${d.message}`)
    : ["- 暂无张力异常"];

  const header = `---\ntags: [总览]\n---\n\n# 《${state.title}》作品总览`;
  const body = [
    "## 进度与统计",
    "",
    `- **阶段**：\`${state.phase}\` · **当前卷**：第 ${state.currentVolume} 卷 · **下一章**：第 ${state.nextChapter} 章`,
    `- **已提交章节**：${stats.chapterCount} 章 · **总字数**：${stats.totalChars} 字 · **章均**：${stats.avgChars} 字`,
    `- **伏笔状态**：未回收 ${stats.threads.open} / 推进中 ${stats.threads.advanced} / 已回收 ${stats.threads.resolved}（回收率 ${Math.round(stats.threads.resolutionRate * 100)}%）`,
    "",
    "## 核心导航",
    "",
    navItems.join(" · "),
    "",
    "## 角色档案索引",
    "",
    ...(charLinks.length ? charLinks : ["- _暂无角色卡_"]),
    "",
    "## 已提交章节",
    "",
    ...chapterLines,
    "",
    "## 未回收伏笔",
    "",
    ...threadLines,
    "",
    "## 最新张力异常提示",
    "",
    ...diagLines,
  ].join("\n");

  return upsertSyncBlock(existing, header, body);
}

export async function syncObsidianLedgers(novelDir, state, layout, writer = atomicWrite) {
  if (!layout.ledgerMd) return { syncedFiles: [], dashboardFile: null };
  const ledgerRaw = await readOptional(path.join(novelDir, layout.ledgerRel));
  if (ledgerRaw === null) return { syncedFiles: [], dashboardFile: null };
  const ledger = parseYaml(ledgerRaw);
  const diskFiles = await listNovelDiskFiles(novelDir, layout);

  const nameById = new Map((ledger.characters ?? []).map((c) => [c.id, c.name]));
  const linkChapter = (chNum) => {
    if (!chNum || chNum <= 0) return "开篇前";
    const found = layout.findChapterRel(diskFiles, chNum);
    return found ? `[[${path.basename(found, ".md")}]]` : `第${chNum}章`;
  };
  const linkRel = (entry) => {
    const m = String(entry).match(/^([a-z0-9-]+)\s*[:：]\s*(.+)$/i);
    if (m && nameById.has(m[1])) return `[[${nameById.get(m[1])}]]（${m[1]}）：${m[2]}`;
    return String(entry);
  };

  // 1. 03_台账/人物状态.md
  const charSections = (ledger.characters ?? []).map((c) => {
    const lines = [
      `## [[${c.name}]]（\`${c.id}\` · ${c.role}）`,
      `- **当前目标**：${c.goal}`,
      `- **当前状态**：${c.state}`,
      `- **已知信息**：${(c.knowledge ?? []).length ? c.knowledge.join("；") : "无"}`,
      `- **当前关系**：${(c.relationships ?? []).length ? c.relationships.map(linkRel).join("；") : "无"}`,
    ];
    if (Array.isArray(c.items) && c.items.length) lines.push(`- **持有物品**：${c.items.join("、")}`);
    if (Array.isArray(c.abilities) && c.abilities.length) lines.push(`- **能力状态**：${c.abilities.join("、")}`);
    return lines.join("\n");
  });
  const charBody = charSections.length ? charSections.join("\n\n") : "_暂无已登记角色状态。_";

  // 2. 03_台账/时间线.md
  const timelineRows = (ledger.timeline ?? []).length
    ? ledger.timeline.map((ev) => `- ${linkChapter(ev.chapter)} · **${ev.time ?? `第${ev.chapter}章`}**${ev.location ? ` @ ${ev.location}` : ""}：${ev.event}`)
    : (ledger.continuity ?? []).flatMap((c) => (c.changes ?? []).map((chg) => `- ${linkChapter(c.chapter)}：${chg}`));
  const timelineBody = timelineRows.length ? timelineRows.join("\n") : "_暂无已提交章节时间线。_";

  // 3. 03_台账/伏笔.md
  const statusGroups = [
    { key: "open", label: "未回收（Open）" },
    { key: "advanced", label: "推进中（Advanced）" },
    { key: "resolved", label: "已回收（Resolved）" },
  ];
  const threadSections = statusGroups.map((g) => {
    const items = (ledger.openThreads ?? []).filter((t) => t.status === g.key);
    const rows = items.length
      ? items.map((t) => `- \`${t.id}\` [${t.kind}] ${t.text}（埋设：${linkChapter(t.introducedChapter)}，最近推进：${linkChapter(t.lastAdvancedChapter)}）`)
      : ["- 无"];
    return `## ${g.label}\n\n${rows.join("\n")}`;
  });
  const threadBody = threadSections.join("\n\n");

  const targets = [
    { rel: layout.ledgerMd.characters, header: "---\ntags: [台账, 人物状态]\n---\n\n# 人物状态台账", body: charBody },
    { rel: layout.ledgerMd.timeline, header: "---\ntags: [台账, 时间线]\n---\n\n# 时间线台账", body: timelineBody },
    { rel: layout.ledgerMd.threads, header: "---\ntags: [台账, 伏笔]\n---\n\n# 伏笔与线索台账", body: threadBody },
  ];
  const written = [];
  const now = new Date().toISOString();
  for (const t of targets) {
    const abs = path.join(novelDir, t.rel);
    const existing = await readOptional(abs);
    const nextContent = upsertSyncBlock(existing, t.header, t.body);
    await writer(abs, nextContent);
    const prior = state.files[t.rel];
    const hash = contentHash(nextContent);
    state.files[t.rel] = {
      sha256: hash,
      version: (prior?.version ?? 0) + (prior?.sha256 === hash ? 0 : 1),
      source: prior?.source === "author" ? "author" : "agent",
      protected: Boolean(prior?.protected),
      updatedAt: now,
    };
    written.push(t.rel);
  }

  // 4. Vault root dashboard (00_作品总览.md) — intentionally NOT tracked in state.files or syncedFiles
  const dashAbs = path.join(novelDir, DASHBOARD_REL);
  const dashExisting = await readOptional(dashAbs);
  const dashContent = await renderObsidianDashboard(novelDir, state, layout, dashExisting);
  await writer(dashAbs, dashContent);

  return { syncedFiles: written, dashboardFile: DASHBOARD_REL };
}
