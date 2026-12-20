#!/usr/bin/env node
// Zero-dependency deterministic CLI distilled from ani-book-agent and fused with
// novel-writer & Obsidian vault workflows. Requires Node.js 20+ (no external packages).

import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseYaml, stringifyYaml } from "./lib/simple-yaml.mjs";

const EMOTION_KINDS = new Set([
  "anticipation", "curiosity", "pressure", "fear",
  "exhilaration", "grief", "warmth", "relief",
]);
const STORY_FUNCTIONS = new Set([
  "hook", "setup", "escalation", "turn", "reveal",
  "payoff", "breather", "climax", "aftermath",
]);
const REWARD_FUNCTIONS = new Set(["turn", "reveal", "payoff"]);
const THREAD_KINDS = new Set(["promise", "mystery", "conflict"]);
const THREAD_STATUSES = new Set(["open", "advanced", "resolved"]);
const LEDGER_KEYS = new Set(["version", "decisions", "characters", "worldRules", "openThreads", "timeline", "continuity"]);
const MISSING_APPEARANCE = /^(?:暂无|未知|待补充|待确认|待作者确认|未设定)$/;
const KEBAB_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SYNC_START = "<!-- ani-sync:start -->";
const SYNC_END = "<!-- ani-sync:end -->";

const AI_CLICHES = [
  "嘴角勾起一抹弧度",
  "嘴角勾起",
  "眼中闪过一丝",
  "眸中闪过一丝",
  "空气仿佛凝固",
  "心中涌起一股",
  "深吸一口气",
  "嘴角微扬",
  "仿佛",
  "似乎",
  "不禁",
  "缓缓",
  "微微",
  "不由得",
];

const PRESET_SECTIONS = {
  quick: ["overview", "plot_structure", "character_system", "style_technique"],
  standard: ["overview", "plot_structure", "character_system", "worldbuilding", "themes", "style_technique", "market_highlights"],
  complete: ["overview", "plot_structure", "timeline", "character_system", "worldbuilding", "themes", "style_technique", "market_highlights"],
};

const DIMENSION_SYSTEMS = [
  { id: "character", label: "人物体系", from: 1, to: 12 },
  { id: "geography", label: "地理空间体系", from: 13, to: 22 },
  { id: "narrative", label: "时间叙事体系", from: 23, to: 37 },
  { id: "power", label: "器物战力体系", from: 38, to: 47 },
  { id: "worldview", label: "世界观底层体系", from: 48, to: 58 },
  { id: "expression", label: "精神表意体系", from: 59, to: 66 },
  { id: "form", label: "创作形式体系", from: 67, to: 70 },
];
const VALID_DIMENSION_IDS = new Set(Array.from({ length: 70 }, (_, i) => String(i + 1).padStart(2, "0")));

const CN_CHAPTER_NUM = "0-9０-９零〇一二两三四五六七八九十百千万壹贰叁肆伍陆柒捌玖拾佰仟";
const VOLUME_PREFIX_RE = new RegExp(`^(?:第\\s*[${CN_CHAPTER_NUM}]{1,16}\\s*[卷部]|[卷部]\\s*[${CN_CHAPTER_NUM}]{1,16})(?:\\s*[:：.、_—-]\\s*)?`, "i");
const DEFAULT_CHAPTER_PATTERNS = [
  `^(?:正文\\s*)?[【\\[（(]?\\s*(?:(?:第\\s*)?[${CN_CHAPTER_NUM}]{1,16}\\s*[章节回话]|(?:chapter|chap\\.?|ch\\.?)\\s*[0-9ivxlcdm]+)(?:\\s*[:：.、_—-]\\s*)?`,
  `^(?:序章|楔子|引子|尾声|后记|番外(?:[0-9０-９零〇一二两三四五六七八九十百千万]+)?)(?:\\s*[:：.、_—-]|\\s|$)`,
];

class CliError extends Error {
  constructor(code, message, details = undefined, exitCode = 1) {
    super(message);
    this.code = code;
    this.details = details;
    this.exitCode = exitCode;
  }
}

export function contentHash(value) {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

export function normalizedProse(value) {
  return String(value ?? "").toLocaleLowerCase("zh-CN").replace(/[^\p{L}\p{N}]+/gu, "");
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([k, v]) => [k, canonical(v)]),
    );
  }
  return value;
}

function sanitizeFileSegment(value, fallback = "untitled") {
  return String(value ?? "").replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").trim().slice(0, 80) || fallback;
}

function pad3(n) {
  return String(n).padStart(3, "0");
}

export function parseFrontmatter(markdown) {
  const raw = String(markdown ?? "");
  const match = raw.match(/^\uFEFF?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!match) return { frontmatter: null, body: raw, hasFrontmatter: false };
  let fm = {};
  try { fm = parseYaml(match[1]) ?? {}; }
  catch { fm = {}; }
  return { frontmatter: fm, body: raw.slice(match[0].length), hasFrontmatter: true };
}

export function stripFrontmatter(markdown) {
  return parseFrontmatter(markdown).body.trim();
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

function normalizeRelPath(value, layout) {
  if (/^(?:[a-z]:[\\/]|[\\/]{1,2})/i.test(value)) throw new CliError("INVALID_NOVEL_PATH", `路径非法：${value}`);
  const norm = value.replaceAll("\\", "/");
  const parts = norm.split("/");
  if (parts.length < 2 || !layout.allowedRoots.has(parts[0]) || parts.some((p) => !p || p === "." || p === "..")) {
    throw new CliError("INVALID_NOVEL_PATH", `路径超出作品目录边界：${value}`);
  }
  return norm;
}

function isAuthorityPlanPath(rel, volume, layout) {
  return [
    layout.blueprintRel,
    ...(layout.worldRel ? [layout.worldRel] : []),
    layout.bookCurveRel,
    layout.volumePlanRel(volume),
    layout.volumeCurveRel(volume),
  ].includes(rel);
}

async function atomicWrite(filePath, content) {
  await mkdir(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${randomUUID()}.tmp`;
  try {
    await writeFile(tmp, content, { encoding: "utf8", flag: "wx" });
    await rename(tmp, filePath);
  } finally {
    await unlink(tmp).catch(() => undefined);
  }
}

async function readOptional(filePath) {
  try { return await readFile(filePath, "utf8"); }
  catch (err) { if (err?.code === "ENOENT") return null; throw err; }
}

export function hasDefinedCharacterAppearance(content) {
  return String(content ?? "").split(/\r?\n/).some((line) => {
    const field = line.trim().replace(/^(?:[-*]\s+|#{1,6}\s+)/, "");
    const match = /^外貌与辨识特征\s*[：:]\s*(.+)$/.exec(field);
    const value = match?.[1]?.trim() ?? "";
    return value.length >= 4 && !MISSING_APPEARANCE.test(value);
  });
}

function extractCharacterId(rel, content, layout) {
  if (layout.name === "standard") return path.basename(rel, ".md");
  const { frontmatter, body } = parseFrontmatter(content);
  if (typeof frontmatter?.id === "string" && frontmatter.id.trim()) return frontmatter.id.trim();
  const idMatch = body.match(/角色\s*ID\s*[：:]\s*([a-z0-9-]+)/i);
  if (idMatch) return idMatch[1].trim();
  return null;
}

function extractCharacterDisplayName(profile) {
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

export function chapterOverlapRatio(previous, candidate) {
  const left = normalizedProse(stripFrontmatter(previous));
  const right = normalizedProse(stripFrontmatter(candidate));
  if (left.length < 200 || right.length < 200) return 0;
  let common = 0;
  const limit = Math.min(left.length, right.length);
  while (common < limit && left[common] === right[common]) common += 1;
  return common / left.length;
}

export function shingleContainmentRatio(previous, candidate, k = 12) {
  const left = normalizedProse(stripFrontmatter(previous));
  const right = normalizedProse(stripFrontmatter(candidate));
  if (left.length < k || right.length < k) return 0;
  const prevSet = new Set();
  for (let i = 0; i <= left.length - k; i += 1) prevSet.add(left.slice(i, i + k));
  let hits = 0;
  const total = right.length - k + 1;
  for (let i = 0; i <= right.length - k; i += 1) {
    if (prevSet.has(right.slice(i, i + k))) hits += 1;
  }
  return total > 0 ? hits / total : 0;
}

export function analyzeProseStyle(text, maxSimilesPer1k = 3) {
  const body = stripFrontmatter(text).replace(/^#{1,6}\s+[^\r\n]*\r?\n?/, "").trim();
  const compact = body.replace(/\s+/g, "");
  const charCount = compact.length;

  // Avoid double-counting overlapping substrings (e.g. "嘴角勾起一抹弧度" vs "嘴角勾起" or "空气仿佛凝固" vs "仿佛")
  const clicheCounts = {};
  const clicheSnippets = [];
  let masked = body;
  for (const phrase of AI_CLICHES) {
    const re = new RegExp(phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g");
    let count = 0;
    masked = masked.replace(re, (match, offset) => {
      count += 1;
      if (clicheSnippets.length < 15) {
        const start = Math.max(0, offset - 10);
        const end = Math.min(body.length, offset + match.length + 12);
        clicheSnippets.push({ phrase, excerpt: body.slice(start, end).replace(/\s+/g, " ") });
      }
      return "□".repeat(match.length);
    });
    if (count > 0) clicheCounts[phrase] = count;
  }
  const clicheHits = Object.values(clicheCounts).reduce((a, b) => a + b, 0);

  const notButMatches = [...body.matchAll(/不是[^。！？\n]{1,30}而是/g)].map((m) => m[0]);
  const simileMatches = [...body.matchAll(/(?:仿佛|宛如|犹如|好似|如同|像[^，。！？\n]{1,12}(?:一样|一般|似的))/g)].map((m) => m[0]);
  const simileCount = simileMatches.length;
  const similesPer1kChars = charCount > 0 ? Number(((simileCount / charCount) * 1000).toFixed(2)) : 0;

  const warnings = [];
  if (clicheHits > 0) warnings.push(`检测到 ${clicheHits} 处高频 AI 套话（${Object.entries(clicheCounts).map(([k, v]) => `${k}×${v}`).join("、")}），建议改用具体动作与白描。`);
  if (notButMatches.length > 0) warnings.push(`检测到 ${notButMatches.length} 处“不是……而是……”句式，建议直接陈述事实。`);
  if (similesPer1kChars > maxSimilesPer1k) warnings.push(`比喻密度约 ${similesPer1kChars}/千字（共 ${simileCount} 处），超过建议上限 ${maxSimilesPer1k}/千字。`);

  const lengthHint = charCount < 1500 ? "short" : charCount <= 3500 ? "in_range" : "long";
  return {
    ok: true,
    passed: warnings.length === 0,
    charCount,
    lengthHint,
    clicheHits,
    clicheCounts,
    notButHits: notButMatches.length,
    simileCount,
    similesPer1kChars,
    maxSimilesPer1k,
    warnings,
    samples: {
      cliches: clicheSnippets,
      notBut: notButMatches.slice(0, 10),
      similes: simileMatches.slice(0, 10),
    },
  };
}

export function diagnoseTension(actualPoints, targetPoints = []) {
  const actual = [...(actualPoints ?? [])].sort((a, b) => a.chapter - b.chapter);
  const diagnostics = [];
  const add = (type, slice, message) => {
    const first = slice[0];
    const last = slice.at(-1);
    if (first && last && !diagnostics.some((d) => d.type === type && d.fromChapter === first.chapter && d.toChapter === last.chapter)) {
      diagnostics.push({ type, fromChapter: first.chapter, toChapter: last.chapter, message });
    }
  };
  for (let i = 0; i <= actual.length - 4; i += 1) {
    const slice = actual.slice(i, i + 4);
    const values = slice.map((p) => p.tension);
    if (Math.max(...values) - Math.min(...values) <= 10 && !slice.some((p) => REWARD_FUNCTIONS.has(p.function) || p.function === "breather")) {
      add("flat", slice, "连续 4 章张力变化过小，且没有结构性转折、回报或明确喘息。");
    }
    if (slice.every((p) => p.tension >= 80) && !slice.some((p) => p.function === "breather" || p.function === "aftermath")) {
      add("sustained_pressure", slice, "连续 4 章保持高压却没有释放节点，读者可能疲劳。");
    }
  }
  for (let i = 0; i <= actual.length - 5; i += 1) {
    const slice = actual.slice(i, i + 5);
    if (!slice.some((p) => REWARD_FUNCTIONS.has(p.function))) {
      add("late_payoff", slice, "连续 5 章没有转折、揭示或兑现，回报可能过晚。");
    }
  }
  actual.forEach((point, i) => {
    const planned = targetPoints.find((t) => t.chapter === point.chapter);
    if (point.function === "climax") {
      const earlier = actual.slice(Math.max(0, i - 4), i);
      const priorPeak = Math.max(0, ...earlier.map((p) => p.tension));
      if (point.tension < 85 && point.tension < priorPeak + 10) {
        add("weak_climax", [point], `第 ${point.chapter} 章被指定为高潮，但强度没有明显高于此前常规节点。`);
      }
    }
    if (planned && Math.abs(point.tension - planned.tension) >= 25) {
      add("deviation", [point], `第 ${point.chapter} 章实际张力与目标偏差达到 25。`);
    }
    const previous = actual[i - 1];
    const previousPlan = previous && targetPoints.find((t) => t.chapter === previous.chapter);
    if (
      planned && previous && previousPlan &&
      Math.abs(point.tension - planned.tension) >= 15 &&
      Math.abs(previous.tension - previousPlan.tension) >= 15
    ) {
      add("deviation", [previous, point], "连续两章实际张力与目标偏差达到 15。");
    }
  });
  return diagnostics;
}

export function markAuthorEdits(beforeCurve, afterCurve) {
  const old = new Map((beforeCurve.points ?? []).map((p) => [p.id, p]));
  const points = (afterCurve.points ?? []).map((point) => {
    const prior = old.get(point.id);
    if (prior && JSON.stringify(canonical(prior)) === JSON.stringify(canonical(point))) return point;
    const explicitUnlock = Boolean(
      prior?.locked &&
      !point.locked &&
      JSON.stringify(canonical({ ...prior, source: "author", locked: false })) === JSON.stringify(canonical({ ...point, source: "author", locked: false })),
    );
    return { ...point, source: "author", locked: !explicitUnlock };
  });
  return { ...afterCurve, points };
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
    if (current) {
      Object.assign(current, { kind: thread.kind, text: thread.text, status: thread.status, lastAdvancedChapter: chapter });
    } else {
      next.openThreads.push({
        id: thread.id,
        kind: thread.kind,
        text: thread.text,
        status: thread.status,
        introducedChapter: chapter,
        lastAdvancedChapter: chapter,
      });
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

function validateLedgerObject(ledger) {
  const errors = [];
  if (!ledger || typeof ledger !== "object" || Array.isArray(ledger)) return ["账本必须是 YAML 对象"];
  if (ledger.version !== 1) errors.push("ledger.yaml 的 version 必须为 1");
  for (const key of Object.keys(ledger)) {
    if (!LEDGER_KEYS.has(key)) errors.push(`ledger.yaml 包含未定义顶层字段：${key}`);
  }
  const arrayFields = ["decisions", "characters", "worldRules", "openThreads", "timeline", "continuity"];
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
  }
  for (const [i, ev] of (ledger.timeline ?? []).entries()) {
    if (!Number.isInteger(ev?.chapter) || ev.chapter < 0) errors.push(`timeline[${i}].chapter 必须是非负整数`);
    if (typeof ev?.event !== "string" || !ev.event.trim()) errors.push(`timeline[${i}].event 必须是非空字符串`);
  }
  return errors;
}

function validateTensionPoint(point, label, kind) {
  const errors = [];
  if (!point || typeof point !== "object") return [`${label} 必须是对象`];
  if (typeof point.id !== "string" || !point.id.trim()) errors.push(`${label}.id 必须非空`);
  if (!Number.isInteger(point.tension) || point.tension < 0 || point.tension > 100) errors.push(`${label}.tension 必须是 0–100 整数`);
  if (!EMOTION_KINDS.has(point.emotion?.kind)) errors.push(`${label}.emotion.kind 无效：${point.emotion?.kind}`);
  if (!Number.isInteger(point.emotion?.intensity) || point.emotion.intensity < 1 || point.emotion.intensity > 5) errors.push(`${label}.emotion.intensity 必须是 1–5 整数`);
  if (!STORY_FUNCTIONS.has(point.function)) errors.push(`${label}.function 无效：${point.function}`);
  if (kind !== "actual") {
    if (typeof point.label !== "string" || !point.label.trim()) errors.push(`${label}.label 必须非空`);
    if (typeof point.rationale !== "string" || !point.rationale.trim()) errors.push(`${label}.rationale 必须非空`);
    if (!["ai", "author"].includes(point.source)) errors.push(`${label}.source 必须是 ai 或 author`);
    if (typeof point.locked !== "boolean") errors.push(`${label}.locked 必须是布尔值`);
  }
  if (kind === "book" && (!Number.isInteger(point.progress) || point.progress < 0 || point.progress > 100)) {
    errors.push(`${label}.progress 必须是 0–100 整数`);
  }
  if ((kind === "volume" || kind === "actual") && (!Number.isInteger(point.chapter) || point.chapter < 1)) {
    errors.push(`${label}.chapter 必须是正整数`);
  }
  return errors;
}

function validateTargetCurve(curve, expectedKind, expectedVolume = undefined) {
  const errors = [];
  if (!curve || typeof curve !== "object") return ["曲线资产必须是 YAML 对象"];
  if (curve.schemaVersion !== 1) errors.push("schemaVersion 必须为 1");
  if (curve.kind !== expectedKind) errors.push(`kind 必须为 ${expectedKind}`);
  if (!Array.isArray(curve.points)) return [...errors, "points 必须是数组"];

  const seenIds = new Set();
  curve.points.forEach((p, idx) => {
    errors.push(...validateTensionPoint(p, `points[${idx}]`, expectedKind));
    if (seenIds.has(p?.id)) errors.push(`节点 id 重复：${p?.id}`);
    seenIds.add(p?.id);
  });

  if (expectedKind === "book") {
    if (curve.points.length < 2 || curve.points.length > 60) errors.push("全书曲线节点数必须在 2–60 之间");
    if (curve.points[0]?.progress !== 0) errors.push("全书曲线必须从 progress=0 开始");
    if (curve.points.at(-1)?.progress !== 100) errors.push("全书曲线必须在 progress=100 结束");
    for (let i = 1; i < curve.points.length; i += 1) {
      if (curve.points[i].progress <= curve.points[i - 1].progress) errors.push(`points[${i}].progress 必须严格递增`);
    }
  } else if (expectedKind === "volume") {
    if (expectedVolume !== undefined && curve.volume !== expectedVolume) errors.push(`曲线卷号(${curve.volume})与路径卷号(${expectedVolume})不匹配`);
    const from = curve.chapterRange?.from;
    const to = curve.chapterRange?.to;
    if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to < from) {
      errors.push("chapterRange.from/to 无效");
    } else {
      const expectedCount = to - from + 1;
      if (curve.points.length !== expectedCount || curve.points.some((p, i) => p.chapter !== from + i)) {
        errors.push(`分卷曲线必须按顺序完整覆盖第 ${from}-${to} 章，且不可重复`);
      }
    }
  }
  return errors;
}

async function listNovelDiskFiles(novelDir, layout) {
  const results = [];
  async function walk(relBase) {
    const abs = path.join(novelDir, relBase);
    let entries;
    try { entries = await readdir(abs, { withFileTypes: true }); }
    catch (err) { if (err?.code === "ENOENT") return; throw err; }
    for (const entry of entries) {
      const rel = `${relBase}/${entry.name}`.replaceAll("\\", "/");
      if (rel === layout.stateRel) continue;
      if (entry.isDirectory()) await walk(rel);
      else if (entry.isFile() && /\.(?:md|ya?ml|txt|json)$/i.test(entry.name)) results.push(rel);
    }
  }
  for (const root of layout.scanRoots) await walk(root);
  return results.sort();
}

async function loadState(novelDir) {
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

async function saveState(novelDir, state, layout) {
  state.updatedAt = new Date().toISOString();
  await atomicWrite(path.join(novelDir, layout.stateRel), stringifyYaml(state));
}

function upsertSyncBlock(existing, defaultHeader, syncedBody) {
  const block = `${SYNC_START}\n${syncedBody.trimEnd()}\n${SYNC_END}`;
  if (existing === null) return `${defaultHeader.trimEnd()}\n\n${block}\n`;
  const startIdx = existing.indexOf(SYNC_START);
  const endIdx = existing.indexOf(SYNC_END);
  if (startIdx >= 0 && endIdx > startIdx) {
    return `${existing.slice(0, startIdx)}${block}${existing.slice(endIdx + SYNC_END.length)}`;
  }
  return `${existing.trimEnd()}\n\n${block}\n`;
}

async function syncObsidianLedgers(novelDir, state, layout) {
  if (!layout.ledgerMd) return [];
  const ledgerRaw = await readOptional(path.join(novelDir, layout.ledgerRel));
  if (ledgerRaw === null) return [];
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
    await atomicWrite(abs, nextContent);
    const prior = state.files[t.rel];
    state.files[t.rel] = {
      sha256: contentHash(nextContent),
      version: (prior?.version ?? 0) + (prior?.sha256 === contentHash(nextContent) ? 0 : 1),
      source: prior?.source === "author" ? "author" : "agent",
      protected: Boolean(prior?.protected),
      updatedAt: now,
    };
    written.push(t.rel);
  }
  return written;
}

function parseFlags(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token.startsWith("--")) {
      const key = token.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith("--")) {
        if (key in flags) flags[key] = Array.isArray(flags[key]) ? [...flags[key], next] : [flags[key], next];
        else flags[key] = next;
        i += 1;
      } else {
        flags[key] = true;
      }
    } else {
      positional.push(token);
    }
  }
  return { positional, flags };
}

async function cmdInit(positional, flags) {
  const novelDir = path.resolve(positional[0] ?? "");
  if (!positional[0]) throw new CliError("INVALID_ARGS", "用法: init <novel-dir> --title <书名> [--layout obsidian|standard] [--scope long|short] [--mode milestone|autonomous_opening]");
  const title = String(flags.title ?? "未命名作品").trim() || "未命名作品";
  const layoutName = String(flags.layout ?? "obsidian");
  if (!["obsidian", "standard"].includes(layoutName)) throw new CliError("INVALID_LAYOUT", "layout 仅支持 obsidian 或 standard");
  const scope = String(flags.scope ?? "long");
  if (!["long", "short"].includes(scope)) throw new CliError("INVALID_SCOPE", "scope 仅支持 long 或 short");
  const mode = String(flags.mode ?? "milestone");
  if (!["milestone", "autonomous_opening"].includes(mode)) throw new CliError("INVALID_MODE", "mode 仅支持 milestone 或 autonomous_opening");

  const layout = getLayout(layoutName);
  if (await readOptional(path.join(novelDir, ".ani-novel/novel-state.yaml")) !== null || await readOptional(path.join(novelDir, "novel-state.yaml")) !== null) {
    throw new CliError("NOVEL_EXISTS", "该目录已存在 novel-state.yaml。");
  }

  for (const d of layout.initDirs) await mkdir(path.join(novelDir, d), { recursive: true });

  const now = new Date().toISOString();
  const ideas = "# 灵感记录\n\n";
  await atomicWrite(path.join(novelDir, layout.ideasRel), ideas);

  const state = {
    schemaVersion: 2,
    novelId: randomUUID(),
    title,
    layout: layoutName,
    scope,
    phase: "discovery",
    currentVolume: 1,
    nextChapter: 1,
    approvalMode: mode,
    files: {
      [layout.ideasRel]: {
        sha256: contentHash(ideas),
        version: 1,
        source: "author",
        protected: true,
        updatedAt: now,
      },
    },
    updatedAt: now,
  };
  await saveState(novelDir, state, layout);
  return { ok: true, novelDir, layout: layoutName, scope, state };
}

async function cmdStatus(positional) {
  const novelDir = path.resolve(positional[0] ?? "");
  if (!positional[0]) throw new CliError("INVALID_ARGS", "用法: status <novel-dir>");
  const { state, layout } = await loadState(novelDir);
  const diskFiles = await listNovelDiskFiles(novelDir, layout);
  const externalEdits = [];
  const missingTracked = [];
  const untracked = [];
  const currentHashes = {};

  for (const rel of diskFiles) {
    const content = await readFile(path.join(novelDir, rel), "utf8");
    const sha = contentHash(content);
    currentHashes[rel] = sha;
    const record = state.files[rel];
    if (!record) untracked.push(rel);
    else if (record.sha256 !== sha) externalEdits.push({ path: rel, recordedSha256: record.sha256, diskSha256: sha, protected: Boolean(record.protected) });
  }
  for (const rel of Object.keys(state.files)) {
    if (!(rel in currentHashes)) missingTracked.push(rel);
  }

  const staleReasons = [];
  const volPlan = layout.volumePlanRel(state.currentVolume);
  const volCurve = layout.volumeCurveRel(state.currentVolume);
  if (state.confirmedPlan) {
    if (state.confirmedPlan.volume !== state.currentVolume) staleReasons.push("已确认规划卷号与当前卷不一致");
    if (state.confirmedPlan.planSha256 !== currentHashes[volPlan]) staleReasons.push("卷计划已变化，需重新确认");
    if (state.confirmedPlan.curveSha256 !== currentHashes[volCurve]) staleReasons.push("分卷张力曲线已变化，需重新确认");
  }
  if (currentHashes[layout.bookCurveRel]) {
    const bc = parseYaml(await readFile(path.join(novelDir, layout.bookCurveRel), "utf8"));
    if (currentHashes[layout.blueprintRel] && bc?.basis?.blueprintSha256 !== currentHashes[layout.blueprintRel]) {
      staleReasons.push("作品总纲/蓝图已变化，全书张力曲线待校准");
    }
  }
  if (currentHashes[volCurve]) {
    const vc = parseYaml(await readFile(path.join(novelDir, volCurve), "utf8"));
    if (currentHashes[layout.blueprintRel] && vc?.basis?.blueprintSha256 !== currentHashes[layout.blueprintRel]) staleReasons.push("作品总纲/蓝图已变化，分卷曲线待校准");
    if (currentHashes[layout.bookCurveRel] && vc?.basis?.bookCurveSha256 !== currentHashes[layout.bookCurveRel]) staleReasons.push("全书张力曲线已变化，分卷曲线待校准");
    if (currentHashes[volPlan] && vc?.basis?.volumePlanSha256 !== currentHashes[volPlan]) staleReasons.push("卷计划已变化，分卷曲线待校准");
  }

  const allowedOperations = state.phase === "discovery"
    ? ["propose_blueprint", "review_project"]
    : state.phase === "completed"
      ? ["revise_files", "review_project", "export"]
      : ["write_chapters", "revise_files", "review_project", "export", "complete"];

  return {
    ok: true,
    novel: {
      novelId: state.novelId,
      title: state.title,
      layout: layout.name,
      scope: state.scope,
      phase: state.phase,
      currentVolume: state.currentVolume,
      nextChapter: state.nextChapter,
      approvalMode: state.approvalMode,
      planConfirmed: Boolean(state.confirmedPlan) && !staleReasons.some((r) => r.includes("重新确认")),
    },
    allowedOperations,
    trackedCount: Object.keys(state.files).length,
    externalEdits,
    untracked,
    missingTracked,
    staleReasons,
  };
}

async function cmdSyncHashes(positional, flags) {
  const novelDir = path.resolve(positional[0] ?? "");
  if (!positional[0]) throw new CliError("INVALID_ARGS", "用法: sync-hashes <novel-dir> [--author <rel-path>] [--prev <file>] [--align-basis] [--confirm-plan]");
  const { state, layout } = await loadState(novelDir);
  const now = new Date().toISOString();
  const authorPaths = new Set(
    (Array.isArray(flags.author) ? flags.author : flags.author ? [flags.author] : []).map((p) => normalizeRelPath(p, layout)),
  );

  if (flags.prev && authorPaths.size === 1) {
    const [rel] = [...authorPaths];
    if (layout.isTargetCurvePath(rel)) {
      const before = parseYaml(await readFile(path.resolve(String(flags.prev)), "utf8"));
      const after = parseYaml(await readFile(path.join(novelDir, rel), "utf8"));
      const marked = markAuthorEdits(before, after);
      await atomicWrite(path.join(novelDir, rel), stringifyYaml(marked));
    }
  }

  const diskFiles = await listNovelDiskFiles(novelDir, layout);
  const diskHash = async (rel) => contentHash(await readFile(path.join(novelDir, rel), "utf8"));

  if (flags["align-basis"]) {
    const bpHash = diskFiles.includes(layout.blueprintRel) ? await diskHash(layout.blueprintRel) : undefined;
    if (bpHash && diskFiles.includes(layout.bookCurveRel)) {
      const bc = parseYaml(await readFile(path.join(novelDir, layout.bookCurveRel), "utf8"));
      if (bc && typeof bc === "object") {
        bc.basis = { ...(bc.basis ?? {}), blueprintSha256: bpHash, generatedAt: bc.basis?.generatedAt ?? now };
        await atomicWrite(path.join(novelDir, layout.bookCurveRel), stringifyYaml(bc));
      }
    }
    const bcHash = diskFiles.includes(layout.bookCurveRel) ? await diskHash(layout.bookCurveRel) : undefined;
    const vpRel = layout.volumePlanRel(state.currentVolume);
    const vcRel = layout.volumeCurveRel(state.currentVolume);
    if (bpHash && bcHash && diskFiles.includes(vpRel) && diskFiles.includes(vcRel)) {
      const vpHash = await diskHash(vpRel);
      const vc = parseYaml(await readFile(path.join(novelDir, vcRel), "utf8"));
      if (vc && typeof vc === "object") {
        vc.basis = { ...(vc.basis ?? {}), blueprintSha256: bpHash, bookCurveSha256: bcHash, volumePlanSha256: vpHash, generatedAt: vc.basis?.generatedAt ?? now };
        await atomicWrite(path.join(novelDir, vcRel), stringifyYaml(vc));
      }
    }
  }

  const updatedPaths = [];
  for (const rel of diskFiles) {
    const sha = await diskHash(rel);
    const prior = state.files[rel];
    const isExplicitAuthor = authorPaths.has(rel);
    if (!prior) {
      state.files[rel] = { sha256: sha, version: 1, source: isExplicitAuthor ? "author" : "agent", protected: isExplicitAuthor, updatedAt: now };
      updatedPaths.push(rel);
    } else if (prior.sha256 !== sha || isExplicitAuthor) {
      state.files[rel] = {
        sha256: sha,
        version: prior.sha256 !== sha ? prior.version + 1 : prior.version,
        source: (isExplicitAuthor || prior.source === "author") ? "author" : "agent",
        protected: Boolean(prior.protected || isExplicitAuthor),
        updatedAt: now,
      };
      if (prior.sha256 !== sha && isAuthorityPlanPath(rel, state.currentVolume, layout)) delete state.confirmedPlan;
      updatedPaths.push(rel);
    }
  }

  const openingRequired = state.scope === "short"
    ? [layout.blueprintRel, layout.ledgerRel]
    : [layout.blueprintRel, layout.ledgerRel, layout.bookCurveRel];
  if (state.phase === "discovery" && openingRequired.every((p) => state.files[p])) {
    state.phase = "writing";
  }

  if (flags["confirm-plan"]) {
    const vpRel = layout.volumePlanRel(state.currentVolume);
    const vcRel = layout.volumeCurveRel(state.currentVolume);
    const vpRaw = await readOptional(path.join(novelDir, vpRel));
    const vcRaw = await readOptional(path.join(novelDir, vcRel));
    if (!vpRaw || !vcRaw) throw new CliError("PRODUCTION_PLAN_INCOMPLETE", "缺少当前卷计划或分卷张力曲线，无法确认。");
    const vc = parseYaml(vcRaw);
    const curveErrors = validateTargetCurve(vc, "volume", state.currentVolume);
    if (curveErrors.length) throw new CliError("TENSION_CURVE_INVALID", "分卷曲线校验未通过。", { errors: curveErrors });
    const bpSha = state.files[layout.blueprintRel]?.sha256;
    const bcSha = state.files[layout.bookCurveRel]?.sha256;
    const vpSha = contentHash(vpRaw);
    if (vc.basis?.blueprintSha256 !== bpSha || vc.basis?.bookCurveSha256 !== bcSha || vc.basis?.volumePlanSha256 !== vpSha) {
      throw new CliError("PRODUCTION_PLAN_STALE", "卷计划或曲线的依据哈希与当前权威文件不一致，请先校准（可带 --align-basis）再确认。");
    }
    const covered = new Set(chapterPlanNumbers(vpRaw));
    if (!covered.has(state.nextChapter) || !vc.points.some((p) => p.chapter === state.nextChapter)) {
      throw new CliError("PRODUCTION_PLAN_INCOMPLETE", `当前卷计划或曲线未覆盖下一章（第 ${state.nextChapter} 章）。`);
    }
    state.confirmedPlan = { volume: state.currentVolume, planSha256: vpSha, curveSha256: contentHash(vcRaw) };
  }

  await saveState(novelDir, state, layout);
  return { ok: true, layout: layout.name, phase: state.phase, updatedPaths, confirmedPlan: state.confirmedPlan ?? null };
}

async function cmdSyncObsidian(positional) {
  const novelDir = path.resolve(positional[0] ?? "");
  if (!positional[0]) throw new CliError("INVALID_ARGS", "用法: sync-obsidian <novel-dir>");
  const { state, layout } = await loadState(novelDir);
  if (layout.name !== "obsidian") {
    throw new CliError("NOT_OBSIDIAN_LAYOUT", "sync-obsidian 仅适用于 layout: obsidian 的作品库。");
  }
  const syncedFiles = await syncObsidianLedgers(novelDir, state, layout);
  await saveState(novelDir, state, layout);
  return { ok: true, syncedFiles };
}

async function cmdValidate(positional) {
  const novelDir = path.resolve(positional[0] ?? "");
  if (!positional[0]) throw new CliError("INVALID_ARGS", "用法: validate <novel-dir>");
  const { state, layout } = await loadState(novelDir);
  const errors = [];
  const warnings = [];
  const diskFiles = await listNovelDiskFiles(novelDir, layout);

  const ledgerRaw = await readOptional(path.join(novelDir, layout.ledgerRel));
  if (ledgerRaw !== null) {
    try { errors.push(...validateLedgerObject(parseYaml(ledgerRaw))); }
    catch (err) { errors.push(`${layout.ledgerRel} YAML 解析失败：${err.message}`); }
  }

  const charPrefix = `${layout.charactersDir}/`;
  const seenCharIds = new Set();
  for (const rel of diskFiles.filter((p) => p.startsWith(charPrefix) && p.endsWith(".md"))) {
    const content = await readFile(path.join(novelDir, rel), "utf8");
    const id = extractCharacterId(rel, content, layout);
    if (layout.name === "standard") {
      if (!KEBAB_ID.test(id)) errors.push(`${rel}：角色文件名 ID 必须是小写英文/数字短横线`);
    } else {
      if (id && !KEBAB_ID.test(id)) errors.push(`${rel}：frontmatter 角色 id(${id}) 必须是小写英文/数字短横线`);
      if (!id) warnings.push(`${rel}：建议在 frontmatter 中添加稳定的 id 字段以便与 ledger.yaml 绑定`);
      const { frontmatter } = parseFrontmatter(content);
      if (frontmatter && Array.isArray(frontmatter.tags) && !frontmatter.tags.includes("人物")) {
        warnings.push(`${rel}：Obsidian 人物卡 frontmatter.tags 建议包含“人物”`);
      }
    }
    if (id) {
      if (seenCharIds.has(id)) errors.push(`${rel}：角色 id 重复（${id}）`);
      seenCharIds.add(id);
    }
    if (content.length < 80 || content.length > 12_000) errors.push(`${rel}：角色档案长度应在 80–12,000 字符之间（当前 ${content.length}）`);
    if (!hasDefinedCharacterAppearance(content)) errors.push(`${rel}：缺少具象非空的“外貌与辨识特征”字段，不能使用暂无/未知/待确认占位`);
  }

  const bpRaw = await readOptional(path.join(novelDir, layout.blueprintRel));
  const bpSha = bpRaw !== null ? contentHash(bpRaw) : undefined;
  const bcRaw = await readOptional(path.join(novelDir, layout.bookCurveRel));
  let bcSha;
  if (bcRaw !== null) {
    bcSha = contentHash(bcRaw);
    try {
      const bc = parseYaml(bcRaw);
      errors.push(...validateTargetCurve(bc, "book").map((e) => `${layout.bookCurveRel}: ${e}`));
      if (bpSha && bc?.basis?.blueprintSha256 && bc.basis.blueprintSha256 !== bpSha) {
        warnings.push(`${layout.bookCurveRel} 的 blueprintSha256 与当前 ${layout.blueprintRel} 不一致（待校准）`);
      }
    } catch (err) { errors.push(`${layout.bookCurveRel} YAML 解析失败：${err.message}`); }
  }

  for (const rel of diskFiles.filter((p) => layout.volumeCurveRegex.test(p))) {
    const vol = Number(rel.match(layout.volumeCurveRegex)[1]);
    const vpRel = layout.volumePlanRel(vol);
    const vpRaw = await readOptional(path.join(novelDir, vpRel));
    try {
      const vc = parseYaml(await readFile(path.join(novelDir, rel), "utf8"));
      errors.push(...validateTargetCurve(vc, "volume", vol).map((e) => `${rel}: ${e}`));
      if (vpRaw !== null) {
        const covered = new Set(chapterPlanNumbers(vpRaw));
        const from = vc?.chapterRange?.from;
        const to = vc?.chapterRange?.to;
        if (Number.isInteger(from) && Number.isInteger(to)) {
          for (let c = from; c <= to; c += 1) {
            if (!covered.has(c)) errors.push(`${vpRel} 缺少第 ${c} 章章节卡（需使用 '## 第 ${c} 章' 标题）`);
          }
        }
        if (vc?.basis?.volumePlanSha256 && vc.basis.volumePlanSha256 !== contentHash(vpRaw)) {
          warnings.push(`${rel} 的 volumePlanSha256 与 ${vpRel} 不一致`);
        }
      } else {
        errors.push(`存在 ${rel} 但缺少对应卷计划 ${vpRel}`);
      }
      if (bpSha && vc?.basis?.blueprintSha256 && vc.basis.blueprintSha256 !== bpSha) warnings.push(`${rel} 的 blueprintSha256 已过期`);
      if (bcSha && vc?.basis?.bookCurveSha256 && vc.basis.bookCurveSha256 !== bcSha) warnings.push(`${rel} 的 bookCurveSha256 已过期`);
    } catch (err) { errors.push(`${rel} YAML 解析失败：${err.message}`); }
  }

  const adaptPrefix = `${layout.adaptationsDir}/`;
  for (const rel of diskFiles.filter((p) => p.startsWith(adaptPrefix) && p.endsWith(".yaml"))) {
    try {
      const ad = parseYaml(await readFile(path.join(novelDir, rel), "utf8"));
      if (ad?.status === "approved" || ad?.status === "proposed") {
        const from = ad?.scope?.fromChapter;
        const to = ad?.scope?.toChapter;
        if (!Number.isInteger(from) || !Number.isInteger(to) || to < from || to > from + 19) {
          errors.push(`${rel}：scope 章节范围无效（单份最多覆盖 20 章）`);
        }
        if (ad?.status === "proposed" && from < state.nextChapter) {
          warnings.push(`${rel}：未批准的提案起始章(${from})早于当前 nextChapter(${state.nextChapter})`);
        }
        if (ad?.authorityFiles && typeof ad.authorityFiles === "object") {
          for (const [ap, expectedSha] of Object.entries(ad.authorityFiles)) {
            const actualRaw = await readOptional(path.join(novelDir, ap));
            if (actualRaw === null || contentHash(actualRaw) !== expectedSha) {
              warnings.push(`${rel}：权威规划文件 ${ap} 已变更，提案已过期（stale）`);
            }
          }
        }
      }
    } catch (err) { errors.push(`${rel} YAML 解析失败：${err.message}`); }
  }

  if (errors.length) {
    throw new CliError("VALIDATION_FAILED", `作品校验发现 ${errors.length} 项错误。`, { errors, warnings });
  }
  return { ok: true, layout: layout.name, errors: [], warnings };
}

async function cmdCheckOverlap(positional, flags) {
  if (positional.length < 2) throw new CliError("INVALID_ARGS", "用法: check-overlap <prev-chapter-path> <candidate-chapter-path> [--threshold 0.6]");
  const threshold = flags.threshold !== undefined ? Number(flags.threshold) : 0.6;
  const prev = await readFile(path.resolve(positional[0]), "utf8");
  const candidate = await readFile(path.resolve(positional[1]), "utf8");
  const prefixOverlap = Number(chapterOverlapRatio(prev, candidate).toFixed(4));
  const shingleOverlap = Number(shingleContainmentRatio(prev, candidate, 12).toFixed(4));
  const blocked = prefixOverlap >= threshold;
  const result = {
    ok: !blocked,
    prefixOverlap,
    shingleOverlap,
    threshold,
    blocked,
    ...(blocked ? { code: "CHAPTER_OVERLAP_EXCEEDED", message: `候选章开头与上一章存在 ${Math.round(prefixOverlap * 100)}% 实质重叠（阈值 ${Math.round(threshold * 100)}%），禁止 accepted。` } : {}),
  };
  if (blocked) throw new CliError(result.code, result.message, result, 2);
  return result;
}

async function cmdCheckStyle(positional, flags) {
  if (!positional[0]) throw new CliError("INVALID_ARGS", "用法: check-style <text-file> [--max-similes-per-1k 3]");
  const maxSimiles = flags["max-similes-per-1k"] !== undefined ? Number(flags["max-similes-per-1k"]) : 3;
  const text = await readFile(path.resolve(positional[0]), "utf8");
  return analyzeProseStyle(text, maxSimiles);
}

async function cmdCommitChapter(positional, flags) {
  const novelDir = path.resolve(positional[0] ?? "");
  const chapter = Number(flags.chapter);
  const textPath = flags.text ? path.resolve(String(flags.text)) : "";
  const criticPath = flags.critic ? path.resolve(String(flags.critic)) : "";
  const chapterTitle = typeof flags.title === "string" && flags.title.trim() ? flags.title.trim() : undefined;
  if (!positional[0] || !Number.isInteger(chapter) || chapter < 1 || !textPath || !criticPath) {
    throw new CliError("INVALID_ARGS", "用法: commit-chapter <novel-dir> --chapter <N> --text <draft-path> --critic <critic-json> [--title <章名>] [--force-unconfirmed]");
  }

  const { state, layout } = await loadState(novelDir);
  if (state.phase !== "writing") throw new CliError("BLUEPRINT_INCOMPLETE", "作品尚未进入 writing 阶段。");
  if (chapter !== state.nextChapter) throw new CliError("CHAPTER_SEQUENCE", `只能串行提交当前下一章：期望第 ${state.nextChapter} 章，收到第 ${chapter} 章。`);
  if (state.approvalMode === "autonomous_opening" && chapter > 3) {
    throw new CliError("AUTONOMOUS_OPENING_COMPLETE", "全自动开书仅授权完成第 1–3 章。");
  }

  const diskFiles = await listNovelDiskFiles(novelDir, layout);
  const existingCh = layout.findChapterRel(diskFiles, chapter);
  if (existingCh) throw new CliError("FILE_EXISTS", `${existingCh} 已存在，章节生产不能覆盖已有稳定正文。`);

  const chRel = layout.chapterRel(chapter, chapterTitle);
  const draft = (await readFile(textPath, "utf8")).trim();
  const cleanProse = stripFrontmatter(draft);
  if (!cleanProse) throw new CliError("CHAPTER_EMPTY", "章节正文不能为空。");

  const criticRaw = await readFile(criticPath, "utf8");
  const review = criticPath.endsWith(".yaml") || criticPath.endsWith(".yml") ? parseYaml(criticRaw) : JSON.parse(criticRaw);
  if (review?.verdict !== "accepted") {
    throw new CliError("CHAPTER_NOT_ACCEPTED", `Critic 裁决为 "${review?.verdict}"，只有 accepted 的章节才能提交。`);
  }

  // Verify volume plan & curve (required for long-form; optional for short fiction if absent)
  const vpRel = layout.volumePlanRel(state.currentVolume);
  const vcRel = layout.volumeCurveRel(state.currentVolume);
  const vpRaw = await readOptional(path.join(novelDir, vpRel));
  const vcRaw = await readOptional(path.join(novelDir, vcRel));
  const hasVolumePlan = Boolean(vpRaw && vcRaw);
  if (state.scope !== "short" && !hasVolumePlan) {
    throw new CliError("PRODUCTION_PLAN_INCOMPLETE", `缺少当前卷计划(${vpRel})或分卷张力曲线(${vcRel})。`);
  }
  const vc = vcRaw ? parseYaml(vcRaw) : null;
  if (hasVolumePlan && (!chapterPlanNumbers(vpRaw).includes(chapter) || !vc?.points?.some((p) => p.chapter === chapter))) {
    throw new CliError("PRODUCTION_PLAN_INCOMPLETE", `第 ${chapter} 章缺少章节卡或目标张力节点。`);
  }

  const warningList = [];
  if (state.scope !== "short" && state.approvalMode !== "autonomous_opening") {
    const confirmed = state.confirmedPlan;
    const validConfirm = Boolean(
      confirmed &&
      confirmed.volume === state.currentVolume &&
      confirmed.planSha256 === contentHash(vpRaw) &&
      confirmed.curveSha256 === contentHash(vcRaw),
    );
    if (!validConfirm) {
      if (flags["force-unconfirmed"]) warningList.push("已跳过 confirmedPlan 门禁（--force-unconfirmed）");
      else throw new CliError("PLAN_CONFIRMATION_REQUIRED", "当前卷计划与张力曲线尚未确认或确认后已变动，请先经作者确认并运行 sync-hashes --confirm-plan。");
    }
  }

  // Previous chapter existence + overlap guard
  if (chapter > 1) {
    const prevRel = layout.findChapterRel(diskFiles, chapter - 1);
    const prevRaw = prevRel ? await readOptional(path.join(novelDir, prevRel)) : null;
    if (prevRaw === null) throw new CliError("CHAPTER_SEQUENCE", `上一章（第 ${chapter - 1} 章）缺失，禁止跳章提交。`);
    const overlap = chapterOverlapRatio(prevRaw, draft);
    if (overlap >= 0.6) {
      throw new CliError("CHAPTER_OVERLAP_EXCEEDED", `第 ${chapter} 章开头与上一章存在 ${Math.round(overlap * 100)}% 实质重叠，禁止提交。`, { overlap }, 2);
    }
  }

  // Validate new character profiles BEFORE writing anything
  const newProfiles = Array.isArray(review.newCharacterProfiles) ? review.newCharacterProfiles : [];
  if (newProfiles.length > 5) throw new CliError("CHARACTER_PROFILE_INVALID", "单章新增角色档案不得超过 5 份。");
  for (const profile of newProfiles) {
    if (!KEBAB_ID.test(profile?.id ?? "")) throw new CliError("CHARACTER_PROFILE_INVALID", `新角色 ID 非法：${profile?.id}`);
    if (typeof profile?.content !== "string" || profile.content.length < 80 || !hasDefinedCharacterAppearance(profile.content)) {
      throw new CliError("CHARACTER_PROFILE_INVALID", `新角色 ${profile?.id} 档案必须 >=80 字且包含具象非空的“外貌与辨识特征”。`);
    }
  }

  // Validate actualTension (optional only if short scope omitted it; otherwise required)
  const obs = review.actualTension;
  let finalObservation = null;
  let evidenceVerified = false;
  if (obs || state.scope !== "short") {
    const obsErrors = validateTensionPoint({ ...obs, id: `chapter-${pad3(chapter)}`, chapter }, "actualTension", "actual");
    if (obsErrors.length || !Array.isArray(obs?.evidence) || obs.evidence.length < 1 || typeof obs.confidence !== "number" || obs.confidence < 0 || obs.confidence > 1) {
      throw new CliError("ACTUAL_TENSION_INVALID", "Critic 的 actualTension 结构无效。", { errors: obsErrors });
    }
    const normDraft = normalizedProse(cleanProse);
    const verifiedEvidence = obs.evidence.filter((q) => typeof q === "string" && q.trim() && normDraft.includes(normalizedProse(q)));
    evidenceVerified = verifiedEvidence.length > 0;
    finalObservation = evidenceVerified
      ? { tension: obs.tension, emotion: obs.emotion, function: obs.function, evidence: verifiedEvidence.slice(0, 5), confidence: obs.confidence }
      : { tension: obs.tension, emotion: obs.emotion, function: obs.function, evidence: ["正文证据未能精确定位；该观察仅供走势参考。"], confidence: Math.min(obs.confidence, 0.35) };
  }

  // Merge ledger
  const ledgerRaw = await readOptional(path.join(novelDir, layout.ledgerRel));
  if (ledgerRaw === null) throw new CliError("FILE_NOT_FOUND", `缺少 ${layout.ledgerRel}。`);
  const ledger = parseYaml(ledgerRaw);
  const nextLedger = mergeLedger(ledger, chapter, review.continuityDelta ?? {});
  const ledgerErrors = validateLedgerObject(nextLedger);
  if (ledgerErrors.length) throw new CliError("LEDGER_INVALID", "合并后的账本未通过结构校验。", { errors: ledgerErrors });

  const now = new Date().toISOString();
  const ledgerText = stringifyYaml(nextLedger);
  await atomicWrite(path.join(novelDir, chRel), `${draft}\n`);
  await atomicWrite(path.join(novelDir, layout.ledgerRel), ledgerText);

  // Update actual tension curve if present
  let diagnostics = [];
  const actRel = layout.actualCurveRel(state.currentVolume);
  let actualText = null;
  if (finalObservation) {
    const prevActualRaw = await readOptional(path.join(novelDir, actRel));
    const prevActual = prevActualRaw ? parseYaml(prevActualRaw) : null;
    const actualPoints = [
      ...(prevActual?.points ?? []).filter((p) => p.chapter !== chapter),
      { id: `chapter-${pad3(chapter)}`, chapter, ...finalObservation },
    ].sort((a, b) => a.chapter - b.chapter);
    diagnostics = diagnoseTension(actualPoints, vc?.points ?? []);
    const nextActual = {
      schemaVersion: 1,
      kind: "actual",
      volume: state.currentVolume,
      basis: {
        targetCurveSha256: vcRaw ? contentHash(vcRaw) : "0".repeat(64),
        volumePlanSha256: vpRaw ? contentHash(vpRaw) : "0".repeat(64),
        chapterHashes: { ...(prevActual?.basis?.chapterHashes ?? {}), [String(chapter)]: contentHash(draft) },
        generatedAt: now,
      },
      points: actualPoints,
      diagnostics,
    };
    actualText = stringifyYaml(nextActual);
    await atomicWrite(path.join(novelDir, actRel), actualText);
  }

  // Existing character IDs (prevent duplicate creation in Obsidian layout)
  const existingCharIds = new Set();
  for (const rel of diskFiles.filter((p) => p.startsWith(`${layout.charactersDir}/`) && p.endsWith(".md"))) {
    const cRaw = await readOptional(path.join(novelDir, rel));
    const cid = cRaw ? extractCharacterId(rel, cRaw, layout) : null;
    if (cid) existingCharIds.add(cid);
  }

  const createdCharacters = [];
  for (const profile of newProfiles) {
    if (existingCharIds.has(profile.id)) continue;
    let rel;
    let content = profile.content;
    if (layout.name === "obsidian") {
      const displayName = sanitizeFileSegment(extractCharacterDisplayName(profile), profile.id);
      rel = `${layout.charactersDir}/${displayName}.md`;
      if (!parseFrontmatter(content).hasFrontmatter) {
        content = `---\nid: ${profile.id}\ntags: [人物]\n状态: 新登场\n---\n\n${content}`;
      }
    } else {
      rel = `${layout.charactersDir}/${profile.id}.md`;
    }
    if (await readOptional(path.join(novelDir, rel)) === null) {
      await atomicWrite(path.join(novelDir, rel), content);
      state.files[rel] = { sha256: contentHash(content), version: 1, source: "agent", protected: false, updatedAt: now };
      createdCharacters.push(rel);
      existingCharIds.add(profile.id);
    }
  }

  const bump = (rel, content) => {
    const prior = state.files[rel];
    state.files[rel] = { sha256: contentHash(content), version: (prior?.version ?? 0) + 1, source: prior?.source === "author" ? "author" : "agent", protected: Boolean(prior?.protected), updatedAt: now };
  };
  bump(chRel, `${draft}\n`);
  bump(layout.ledgerRel, ledgerText);
  if (actualText) bump(actRel, actualText);
  state.nextChapter = chapter + 1;
  if (state.approvalMode === "autonomous_opening" && chapter >= 3) {
    state.approvalMode = "milestone";
  }

  const syncedObsidianFiles = layout.name === "obsidian" ? await syncObsidianLedgers(novelDir, state, layout) : [];
  await saveState(novelDir, state, layout);

  return {
    ok: true,
    layout: layout.name,
    chapterPath: chRel,
    nextChapter: state.nextChapter,
    approvalMode: state.approvalMode,
    createdCharacters,
    syncedObsidianFiles,
    evidenceVerified,
    actualConfidence: finalObservation?.confidence ?? null,
    tensionDiagnostics: diagnostics,
    warnings: warningList,
  };
}

async function cmdDiagnoseTension(positional, flags) {
  if (!positional[0]) throw new CliError("INVALID_ARGS", "用法: diagnose-tension <actual-curve-yaml> [--target <volume-curve-yaml>]");
  const actual = parseYaml(await readFile(path.resolve(positional[0]), "utf8"));
  const target = flags.target ? parseYaml(await readFile(path.resolve(String(flags.target)), "utf8")) : null;
  const diagnostics = diagnoseTension(actual?.points ?? [], target?.points ?? []);
  return { ok: true, count: diagnostics.length, diagnostics };
}

async function cmdVerifyEvidence(positional, flags) {
  const target = positional[0] ? path.resolve(positional[0]) : "";
  const inputPath = flags.input ? path.resolve(String(flags.input)) : "";
  if (!target || !inputPath) throw new CliError("INVALID_ARGS", "用法: verify-evidence <novel-dir-or-source-file> --input <json-or-yaml>");
  const raw = await readFile(inputPath, "utf8");
  const payload = inputPath.endsWith(".yaml") || inputPath.endsWith(".yml") ? parseYaml(raw) : JSON.parse(raw);

  if (Array.isArray(payload?.findings)) {
    const cache = new Map();
    const loadNorm = async (rel) => {
      if (!cache.has(rel)) {
        const content = await readOptional(path.join(target, rel));
        cache.set(rel, content !== null ? normalizedProse(content) : null);
      }
      return cache.get(rel);
    };
    const verifiedFindings = [];
    for (const finding of payload.findings) {
      const keptEv = [];
      for (const item of finding.evidence ?? []) {
        const norm = await loadNorm(item.path);
        if (norm && item.excerpt && norm.includes(normalizedProse(item.excerpt))) keptEv.push(item);
      }
      if (keptEv.length > 0) verifiedFindings.push({ ...finding, evidence: keptEv });
    }
    const dropped = payload.findings.length - verifiedFindings.length;
    return { ok: true, mode: "review", keptCount: verifiedFindings.length, droppedCount: dropped, findings: verifiedFindings };
  }

  if (Array.isArray(payload?.evidence) && Array.isArray(payload?.chapters)) {
    const source = await readFile(target, "utf8");
    const verified = [];
    let dropped = 0;
    for (const item of payload.evidence) {
      const ch = payload.chapters.find((c) => (c.id ?? c.chapterId) === item.chapterId);
      const local = ch && typeof item.excerpt === "string" && item.excerpt.length > 0
        ? source.slice(ch.start, ch.end).indexOf(item.excerpt)
        : -1;
      if (local >= 0) {
        verified.push({ chapterId: item.chapterId, excerpt: item.excerpt, start: ch.start + local, end: ch.start + local + item.excerpt.length });
      } else {
        dropped += 1;
      }
    }
    return { ok: true, mode: "deconstruction", keptCount: verified.length, droppedCount: dropped, evidence: verified };
  }

  throw new CliError("INVALID_INPUT", "input JSON 必须包含 findings 数组（项目审查模式）或 chapters+evidence 数组（拆书模式）。");
}

function decodeReferenceBuffer(bytes) {
  const MAX_BYTES = 20 * 1024 * 1024;
  if (!bytes.length || bytes.length > MAX_BYTES) {
    throw new CliError("REFERENCE_SIZE_INVALID", "参考书必须是 1 字节到 20MiB 的文本文件。");
  }
  let encoding = "utf-8";
  let content;
  try { content = new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
  catch {
    encoding = "gb18030";
    try { content = new TextDecoder("gb18030", { fatal: true }).decode(bytes); }
    catch { throw new CliError("REFERENCE_ENCODING_INVALID", "无法按 UTF-8 或 GB18030 解码参考书。"); }
  }
  content = content.replace(/^\uFEFF/, "").replaceAll("\r\n", "\n").replaceAll("\r", "\n").replaceAll("\0", "").trimEnd() + "\n";
  if (!content.trim()) throw new CliError("REFERENCE_EMPTY", "参考书没有可分析的文字。");
  return { content, encoding };
}

function conciseHeading(value) {
  const clean = value.trim().replace(/^[【\[（(]\s*/, "").replace(/\s*[】\]）)]$/, "");
  const sentenceEnd = clean.search(/[。！？!?]/);
  const title = sentenceEnd >= 0 ? clean.slice(0, sentenceEnd) : clean;
  return title.length > 80 ? `${title.slice(0, 80).trimEnd()}…` : title;
}

function fixedRanges(content, target = 8_000) {
  const ranges = [];
  let start = 0;
  while (start < content.length) {
    if (content.length - start <= target) { ranges.push({ start, end: content.length }); break; }
    const min = start + Math.floor(target * 0.8);
    const max = Math.min(content.length, start + Math.floor(target * 1.2));
    let end = content.indexOf("\n\n", min);
    if (end < 0 || end > max) end = content.lastIndexOf("\n", max);
    if (end <= start) end = Math.min(content.length, start + target);
    else end += content.startsWith("\n\n", end) ? 2 : 1;
    ranges.push({ start, end });
    start = end;
  }
  return ranges;
}

async function cmdSplitReference(positional, flags) {
  const sourcePath = positional[0] ? path.resolve(positional[0]) : "";
  const outDir = flags.out ? path.resolve(String(flags.out)) : "";
  if (!sourcePath || !outDir) {
    throw new CliError("INVALID_ARGS", "用法: split-reference <source-file> --out <out-dir> [--pattern <re>] [--target-chars 8000] [--max-batch-chars 18000] [--preset quick|standard|complete] [--from N] [--to M]");
  }
  const preset = String(flags.preset ?? "standard");
  if (!PRESET_SECTIONS[preset]) throw new CliError("INVALID_PRESET", "preset 仅支持 quick / standard / complete");
  const targetChars = flags["target-chars"] ? Number(flags["target-chars"]) : 8_000;
  const maxBatchChars = flags["max-batch-chars"] ? Number(flags["max-batch-chars"]) : 18_000;

  let patterns = DEFAULT_CHAPTER_PATTERNS;
  if (flags.pattern) {
    const rawPattern = String(flags.pattern).trim();
    if (!rawPattern.startsWith("^")) throw new CliError("INVALID_CHAPTER_PATTERN", "自定义章节正则必须以 ^ 开头只匹配行首。");
    try { new RegExp(rawPattern, "iu"); }
    catch { throw new CliError("INVALID_CHAPTER_PATTERN", "自定义章节正则语法无效。"); }
    patterns = [rawPattern];
  }
  const regexes = patterns.map((p) => new RegExp(p, "iu"));

  const bytes = await readFile(sourcePath);
  const { content, encoding } = decodeReferenceBuffer(bytes);
  const sourceHash = contentHash(content);

  const lines = content.split(/(?<=\n)/);
  const boundaries = [];
  let offset = 0;
  let volume;
  let pendingVolumeStart;
  for (const line of lines) {
    const text = line.replace(/\n$/, "").trim();
    const mdMatch = text.match(/^#{1,6}\s+(.+)$/)?.[1]?.trim();
    const candidate = mdMatch ?? text;
    const isVol = VOLUME_PREFIX_RE.test(candidate);
    const isCh = regexes.some((re) => re.test(candidate)) || Boolean(mdMatch && !isVol);
    if (isVol) {
      volume = conciseHeading(candidate);
      pendingVolumeStart = offset;
    } else if (isCh) {
      boundaries.push({ start: pendingVolumeStart ?? offset, title: conciseHeading(candidate), ...(volume ? { volume } : {}) });
      pendingVolumeStart = undefined;
    }
    offset += line.length;
  }

  const chapters = [];
  let method = "fixed";
  if (boundaries.length >= 3) {
    method = "headings";
    const front = content.slice(0, boundaries[0].start).trim();
    if (boundaries[0].start > 0 && /[\p{L}\p{N}]/u.test(front)) {
      chapters.push({ id: "chapter-0001", index: 0, title: "前言", start: 0, end: boundaries[0].start, kind: "frontmatter" });
    }
    boundaries.forEach((b, i) => {
      chapters.push({
        id: `chapter-${String(chapters.length + 1).padStart(4, "0")}`,
        index: chapters.length,
        title: b.title,
        start: b.start,
        end: boundaries[i + 1]?.start ?? content.length,
        ...(b.volume ? { volume: b.volume } : {}),
        kind: "chapter",
      });
    });
  } else {
    fixedRanges(content, targetChars).forEach((r, i) => {
      chapters.push({ id: `chapter-${String(i + 1).padStart(4, "0")}`, index: i, title: `片段 ${i + 1}`, start: r.start, end: r.end, kind: "chapter" });
    });
  }

  const fromChapter = flags.from ? Number(flags.from) : 1;
  const toChapter = flags.to ? Number(flags.to) : chapters.length;
  if (!Number.isInteger(fromChapter) || !Number.isInteger(toChapter) || fromChapter < 1 || toChapter < fromChapter || toChapter > chapters.length) {
    throw new CliError("REFERENCE_RANGE_INVALID", `拆书范围无效：共 ${chapters.length} 章，请求 ${fromChapter}–${toChapter}。`);
  }
  const scoped = chapters.slice(fromChapter - 1, toChapter);

  const subRanges = scoped.flatMap((ch) => {
    const items = [];
    for (let start = ch.start; start < ch.end;) {
      let end = Math.min(ch.end, start + maxBatchChars);
      if (end < ch.end) {
        const min = start + Math.floor(maxBatchChars * 0.6);
        const para = content.lastIndexOf("\n\n", end);
        const line = content.lastIndexOf("\n", end);
        const boundary = para >= min ? para + 2 : line >= min ? line + 1 : end;
        end = Math.min(ch.end, boundary);
      }
      items.push({ chapterId: ch.id, title: ch.title, start, end });
      start = end;
    }
    return items;
  });

  const batches = [];
  let cur = [];
  let curSize = 0;
  for (const r of subRanges) {
    const len = r.end - r.start;
    if (cur.length && curSize + len > maxBatchChars) {
      batches.push({ batchId: `batch-${String(batches.length + 1).padStart(4, "0")}`, chars: curSize, ranges: cur });
      cur = [];
      curSize = 0;
    }
    cur.push(r);
    curSize += len;
  }
  if (cur.length) batches.push({ batchId: `batch-${String(batches.length + 1).padStart(4, "0")}`, chars: curSize, ranges: cur });

  const chars = scoped.reduce((sum, ch) => sum + ch.end - ch.start, 0);
  const callsBase = Math.max(1, Math.ceil(chars / maxBatchChars));
  const sectionCount = PRESET_SECTIONS[preset].length;
  const segments = Math.ceil(scoped.length / 25);
  const inputMin = Math.ceil(chars * 0.8 + callsBase * 500 + chars * 0.1);
  const inputMax = Math.ceil(chars * 1.3 + callsBase * 900 + chars * 0.35 + sectionCount * 4_000);
  const outputMin = Math.ceil(scoped.length * 220 + callsBase * 250 + sectionCount * 700);
  const outputMax = Math.ceil(scoped.length * 650 + callsBase * 600 + sectionCount * 2_000);
  const estimate = {
    calls: callsBase + segments + Math.ceil(segments / 4) + sectionCount,
    inputMin,
    inputMax,
    outputMin,
    outputMax,
    recommendedBudget: Math.max(100_000, Math.min(50_000_000, Math.ceil((inputMax + outputMax) * 1.2))),
  };

  const now = new Date().toISOString();
  const manifestDraft = { version: 1, sourceHash, encoding, method, targetChars, totalChars: content.length, chapters, generatedAt: now };
  const manifest = { ...manifestDraft, sha256: contentHash(stringifyYaml(manifestDraft)) };

  await mkdir(outDir, { recursive: true });
  await atomicWrite(path.join(outDir, "original.txt"), content);
  await atomicWrite(path.join(outDir, "chapters.yaml"), stringifyYaml(manifest));
  await atomicWrite(path.join(outDir, "batches.yaml"), stringifyYaml({ version: 1, preset, sectionKeys: PRESET_SECTIONS[preset], chapterRange: { fromChapter, toChapter }, maxBatchChars, batches, estimate }));

  return {
    ok: true,
    outDir,
    encoding,
    method,
    totalChars: content.length,
    totalChapters: chapters.length,
    scopedChapters: scoped.length,
    batchCount: batches.length,
    preset,
    sectionKeys: PRESET_SECTIONS[preset],
    estimate,
    manifestSha256: manifest.sha256,
  };
}

function dimensionSystemId(dimensionId) {
  const num = Number(dimensionId);
  return DIMENSION_SYSTEMS.find((s) => num >= s.from && num <= s.to)?.id;
}

async function cmdRadarScore(positional, flags) {
  const inputPath = positional[0] ? path.resolve(positional[0]) : "";
  if (!inputPath) throw new CliError("INVALID_ARGS", "用法: radar-score <observations-json> [--out <radar-yaml>]");
  const raw = await readFile(inputPath, "utf8");
  const parsed = inputPath.endsWith(".yaml") || inputPath.endsWith(".yml") ? parseYaml(raw) : JSON.parse(raw);
  const observations = Array.isArray(parsed) ? parsed : parsed?.observations;
  if (!Array.isArray(observations)) throw new CliError("INVALID_INPUT", "输入必须为观察数组或含 observations 字段的对象。");

  const dedup = new Map();
  for (const [i, item] of observations.entries()) {
    const dimId = String(item?.dimensionId ?? "").padStart(2, "0");
    if (!VALID_DIMENSION_IDS.has(dimId)) throw new CliError("INVALID_DIMENSION", `observations[${i}].dimensionId 无效：${item?.dimensionId}`);
    if (typeof item.score !== "number" || item.score < 0 || item.score > 5) throw new CliError("INVALID_SCORE", `observations[${i}].score 必须在 0–5 之间`);
    if (typeof item.confidence !== "number" || item.confidence < 0 || item.confidence > 1) throw new CliError("INVALID_CONFIDENCE", `observations[${i}].confidence 必须在 0–1 之间`);
    if (!Array.isArray(item.evidence) || item.evidence.length < 1) throw new CliError("EVIDENCE_REQUIRED", `observations[${i}]（维度 ${dimId}）必须附至少一条证据，禁止无证据猜测或补零`);
    const normalized = { ...item, dimensionId: dimId };
    const prior = dedup.get(dimId);
    if (!prior || normalized.confidence > prior.confidence) dedup.set(dimId, normalized);
  }

  const values = [...dedup.values()].sort((a, b) => a.dimensionId.localeCompare(b.dimensionId));
  const systems = DIMENSION_SYSTEMS.map((sys) => {
    const observed = values.filter((v) => dimensionSystemId(v.dimensionId) === sys.id);
    const weight = observed.reduce((sum, v) => sum + v.confidence, 0);
    const score = weight > 0 ? Math.round((observed.reduce((sum, v) => sum + v.score * v.confidence, 0) / weight / 5) * 100) : null;
    const totalDimensions = sys.to - sys.from + 1;
    return {
      systemId: sys.id,
      label: sys.label,
      score,
      coverage: Number((observed.length / totalDimensions).toFixed(4)),
      observedDimensions: observed.length,
      totalDimensions,
    };
  });

  const insightScores = new Map();
  for (const v of values) {
    if (v.insightId) {
      insightScores.set(v.insightId, Math.max(insightScores.get(v.insightId) ?? 0, v.confidence));
    }
  }
  const explicitIds = Array.isArray(parsed?.recommendedInsightIds) ? parsed.recommendedInsightIds : [];
  const recommendedInsightIds = [...new Set([
    ...[...insightScores.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id),
    ...explicitIds,
  ])].slice(0, 3);

  const radar = {
    schemaVersion: 1,
    systems,
    observations: values,
    recommendedInsightIds,
    generatedAt: new Date().toISOString(),
  };

  if (flags.out) {
    await atomicWrite(path.resolve(String(flags.out)), stringifyYaml(radar));
  }
  return { ok: true, radar };
}

async function cmdExportTxt(positional, flags) {
  const novelDir = path.resolve(positional[0] ?? "");
  if (!positional[0]) throw new CliError("INVALID_ARGS", "用法: export-txt <novel-dir> [--out <path>]");
  const { state, layout } = await loadState(novelDir);
  const count = state.nextChapter - 1;
  if (count < 1) throw new CliError("NO_CHAPTERS", "还没有可导出的稳定章节。");

  const diskFiles = await listNovelDiskFiles(novelDir, layout);
  const texts = [];
  for (let c = 1; c <= count; c += 1) {
    const rel = layout.findChapterRel(diskFiles, c);
    const raw = rel ? await readOptional(path.join(novelDir, rel)) : null;
    if (raw === null) throw new CliError("CHAPTER_MISSING", `缺少第 ${c} 章稳定正文，无法导出完整 TXT。`);
    texts.push(stripFrontmatter(raw));
  }
  const merged = `${texts.join("\n\n")}\n`;
  const safeName = sanitizeFileSegment(state.title, "novel");
  const outPath = flags.out ? path.resolve(String(flags.out)) : path.join(novelDir, layout.exportsDir, `${safeName}.txt`);
  await atomicWrite(outPath, merged);
  return { ok: true, layout: layout.name, exportPath: outPath, chapterCount: count, chars: merged.length };
}

async function main() {
  const [, , cmd, ...rest] = process.argv;
  const { positional, flags } = parseFlags(rest);
  let output;
  switch (cmd) {
    case "init": output = await cmdInit(positional, flags); break;
    case "status": output = await cmdStatus(positional); break;
    case "sync-hashes": output = await cmdSyncHashes(positional, flags); break;
    case "sync-obsidian": output = await cmdSyncObsidian(positional); break;
    case "validate": output = await cmdValidate(positional); break;
    case "check-overlap": output = await cmdCheckOverlap(positional, flags); break;
    case "check-style": output = await cmdCheckStyle(positional, flags); break;
    case "commit-chapter": output = await cmdCommitChapter(positional, flags); break;
    case "diagnose-tension": output = await cmdDiagnoseTension(positional, flags); break;
    case "verify-evidence": output = await cmdVerifyEvidence(positional, flags); break;
    case "split-reference": output = await cmdSplitReference(positional, flags); break;
    case "radar-score": output = await cmdRadarScore(positional, flags); break;
    case "export-txt": output = await cmdExportTxt(positional, flags); break;
    default:
      throw new CliError("UNKNOWN_COMMAND", `未知命令：${cmd ?? "(空)"}。可用命令：init, status, sync-hashes, sync-obsidian, validate, check-overlap, check-style, commit-chapter, diagnose-tension, verify-evidence, split-reference, radar-score, export-txt`);
  }
  process.stdout.write(`${JSON.stringify(output, null, 2)}\n`);
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  main().catch((err) => {
    const code = err instanceof CliError ? err.code : "CLI_ERROR";
    const exitCode = err instanceof CliError ? err.exitCode : 1;
    const payload = { ok: false, code, message: err?.message ?? String(err), ...(err?.details ? { details: err.details } : {}) };
    process.stderr.write(`${JSON.stringify(payload, null, 2)}\n`);
    process.exit(exitCode);
  });
}
