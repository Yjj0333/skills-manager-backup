#!/usr/bin/env node
// Zero-dependency deterministic CLI distilled from ani-book-agent domain rules.
// Requires Node.js 20+ (no external packages).

import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, rename, stat, unlink, writeFile } from "node:fs/promises";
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
const LEDGER_KEYS = new Set(["version", "decisions", "characters", "worldRules", "openThreads", "continuity"]);
const MISSING_APPEARANCE = /^(?:暂无|未知|待补充|待确认|待作者确认|未设定)$/;
const KEBAB_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SHA256_RE = /^[a-f0-9]{64}$/;
const ALLOWED_ROOTS = new Set(["book", "volumes", "chapters", "workspace", "exports"]);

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

function normalizeRelPath(value) {
  if (/^(?:[a-z]:[\\/]|[\\/]{1,2})/i.test(value)) throw new CliError("INVALID_NOVEL_PATH", `路径非法：${value}`);
  const norm = value.replaceAll("\\", "/");
  const parts = norm.split("/");
  if (parts.length < 2 || !ALLOWED_ROOTS.has(parts[0]) || parts.some((p) => !p || p === "." || p === "..")) {
    throw new CliError("INVALID_NOVEL_PATH", `路径超出作品目录边界：${value}`);
  }
  return norm;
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

function volumePlanRel(volume) { return `volumes/volume-${String(volume).padStart(3, "0")}.md`; }
function volumeCurveRel(volume) { return `volumes/volume-${String(volume).padStart(3, "0")}-tension.yaml`; }
function actualCurveRel(volume) { return `workspace/analysis/volume-${String(volume).padStart(3, "0")}-tension-actual.yaml`; }
function chapterRel(chapter) { return `chapters/chapter-${String(chapter).padStart(3, "0")}.md`; }
function isTargetCurvePath(rel) { return rel === "book/tension-curve.yaml" || /^volumes\/volume-\d{3}-tension\.yaml$/.test(rel); }
function isAuthorityPlanPath(rel, volume) {
  return ["book/blueprint.md", "book/tension-curve.yaml", volumePlanRel(volume), volumeCurveRel(volume)].includes(rel);
}

export function hasDefinedCharacterAppearance(content) {
  return String(content ?? "").split(/\r?\n/).some((line) => {
    const field = line.trim().replace(/^(?:[-*]\s+|#{1,6}\s+)/, "");
    const match = /^外貌与辨识特征\s*[：:]\s*(.+)$/.exec(field);
    const value = match?.[1]?.trim() ?? "";
    return value.length >= 4 && !MISSING_APPEARANCE.test(value);
  });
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
  const left = normalizedProse(previous);
  const right = normalizedProse(candidate);
  if (left.length < 200 || right.length < 200) return 0;
  let common = 0;
  const limit = Math.min(left.length, right.length);
  while (common < limit && left[common] === right[common]) common += 1;
  return common / left.length;
}

export function shingleContainmentRatio(previous, candidate, k = 12) {
  const left = normalizedProse(previous);
  const right = normalizedProse(candidate);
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
    if (current) {
      if (update.name) current.name = update.name;
      if (update.role) current.role = update.role;
      if (update.goal) current.goal = update.goal;
      if (update.state) current.state = update.state;
      current.knowledge = unique([...(current.knowledge ?? []), ...kn]);
      if (rels.length) current.relationships = unique(rels);
    } else {
      next.characters.push({
        id: update.id,
        name: update.name ?? update.id,
        role: update.role ?? "待补充",
        goal: update.goal ?? "待补充",
        state: update.state ?? "未知",
        knowledge: unique(kn),
        relationships: unique(rels),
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

  next.continuity.push({ chapter, changes: unique(delta.changes ?? []) });
  return next;
}

function validateLedgerObject(ledger) {
  const errors = [];
  if (!ledger || typeof ledger !== "object" || Array.isArray(ledger)) return ["账本必须是 YAML 对象"];
  if (ledger.version !== 1) errors.push("book/ledger.yaml 的 version 必须为 1");
  for (const key of Object.keys(ledger)) {
    if (!LEDGER_KEYS.has(key)) errors.push(`book/ledger.yaml 包含未定义顶层字段：${key}`);
  }
  const arrayFields = ["decisions", "characters", "worldRules", "openThreads", "continuity"];
  for (const f of arrayFields) {
    if (ledger[f] !== undefined && !Array.isArray(ledger[f])) errors.push(`book/ledger.yaml 的 ${f} 必须是数组`);
  }
  for (const [i, ch] of (ledger.characters ?? []).entries()) {
    if (!ch || typeof ch !== "object") { errors.push(`characters[${i}] 必须是对象`); continue; }
    for (const req of ["id", "name", "role", "goal", "state"]) {
      if (typeof ch[req] !== "string" || !ch[req].trim()) errors.push(`characters[${i}].${req} 必须是非空字符串`);
    }
    if (ch.knowledge !== undefined && (!Array.isArray(ch.knowledge) || ch.knowledge.some((x) => typeof x !== "string"))) {
      errors.push(`characters[${i}].knowledge 必须是字符串数组`);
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

async function listNovelDiskFiles(novelDir) {
  const results = [];
  async function walk(relBase) {
    const abs = path.join(novelDir, relBase);
    let entries;
    try { entries = await readdir(abs, { withFileTypes: true }); }
    catch (err) { if (err?.code === "ENOENT") return; throw err; }
    for (const entry of entries) {
      const rel = `${relBase}/${entry.name}`.replaceAll("\\", "/");
      if (entry.isDirectory()) await walk(rel);
      else if (entry.isFile() && /\.(?:md|ya?ml|txt|json)$/i.test(entry.name)) results.push(rel);
    }
  }
  for (const root of ["book", "volumes", "chapters", "workspace", "exports"]) await walk(root);
  return results.sort();
}

async function loadState(novelDir) {
  const raw = await readOptional(path.join(novelDir, "novel-state.yaml"));
  if (raw === null) throw new CliError("NOVEL_NOT_FOUND", `未找到 ${path.join(novelDir, "novel-state.yaml")}，请先运行 init。`);
  const state = parseYaml(raw);
  if (!state || typeof state !== "object") throw new CliError("STATE_INVALID", "novel-state.yaml 解析失败。");
  state.files ??= {};
  return state;
}

async function saveState(novelDir, state) {
  state.updatedAt = new Date().toISOString();
  await atomicWrite(path.join(novelDir, "novel-state.yaml"), stringifyYaml(state));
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
  if (!positional[0]) throw new CliError("INVALID_ARGS", "用法: init <novel-dir> --title <书名> [--mode milestone|autonomous_opening]");
  const title = String(flags.title ?? "未命名作品").trim() || "未命名作品";
  const mode = String(flags.mode ?? "milestone");
  if (!["milestone", "autonomous_opening"].includes(mode)) throw new CliError("INVALID_MODE", "mode 仅支持 milestone 或 autonomous_opening");

  const existing = await readOptional(path.join(novelDir, "novel-state.yaml"));
  if (existing !== null) throw new CliError("NOVEL_EXISTS", "该目录已存在 novel-state.yaml。");

  const dirs = [
    "book/characters", "volumes", "chapters",
    "workspace/proposals", "workspace/reviews", "workspace/references/adaptations", "workspace/analysis",
    "exports",
  ];
  for (const d of dirs) await mkdir(path.join(novelDir, d), { recursive: true });

  const now = new Date().toISOString();
  const ideas = "# 灵感记录\n\n";
  await atomicWrite(path.join(novelDir, "workspace/ideas.md"), ideas);

  const state = {
    schemaVersion: 2,
    novelId: randomUUID(),
    title,
    phase: "discovery",
    currentVolume: 1,
    nextChapter: 1,
    approvalMode: mode,
    files: {
      "workspace/ideas.md": {
        sha256: contentHash(ideas),
        version: 1,
        source: "author",
        protected: true,
        updatedAt: now,
      },
    },
    updatedAt: now,
  };
  await saveState(novelDir, state);
  return { ok: true, novelDir, state };
}

async function cmdStatus(positional) {
  const novelDir = path.resolve(positional[0] ?? "");
  if (!positional[0]) throw new CliError("INVALID_ARGS", "用法: status <novel-dir>");
  const state = await loadState(novelDir);
  const diskFiles = await listNovelDiskFiles(novelDir);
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
  const volPlan = volumePlanRel(state.currentVolume);
  const volCurve = volumeCurveRel(state.currentVolume);
  if (state.confirmedPlan) {
    if (state.confirmedPlan.volume !== state.currentVolume) staleReasons.push("已确认规划卷号与当前卷不一致");
    if (state.confirmedPlan.planSha256 !== currentHashes[volPlan]) staleReasons.push("卷计划已变化，需重新确认");
    if (state.confirmedPlan.curveSha256 !== currentHashes[volCurve]) staleReasons.push("分卷张力曲线已变化，需重新确认");
  }
  if (currentHashes["book/tension-curve.yaml"]) {
    const bc = parseYaml(await readFile(path.join(novelDir, "book/tension-curve.yaml"), "utf8"));
    if (currentHashes["book/blueprint.md"] && bc?.basis?.blueprintSha256 !== currentHashes["book/blueprint.md"]) {
      staleReasons.push("作品蓝图已变化，全书张力曲线待校准");
    }
  }
  if (currentHashes[volCurve]) {
    const vc = parseYaml(await readFile(path.join(novelDir, volCurve), "utf8"));
    if (currentHashes["book/blueprint.md"] && vc?.basis?.blueprintSha256 !== currentHashes["book/blueprint.md"]) staleReasons.push("作品蓝图已变化，分卷曲线待校准");
    if (currentHashes["book/tension-curve.yaml"] && vc?.basis?.bookCurveSha256 !== currentHashes["book/tension-curve.yaml"]) staleReasons.push("全书张力曲线已变化，分卷曲线待校准");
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
  const state = await loadState(novelDir);
  const now = new Date().toISOString();
  const authorPaths = new Set(
    (Array.isArray(flags.author) ? flags.author : flags.author ? [flags.author] : []).map(normalizeRelPath),
  );

  // Optionally mark author-edited curve nodes locked when --prev is supplied for a single --author curve path
  if (flags.prev && authorPaths.size === 1) {
    const [rel] = [...authorPaths];
    if (isTargetCurvePath(rel)) {
      const before = parseYaml(await readFile(path.resolve(String(flags.prev)), "utf8"));
      const after = parseYaml(await readFile(path.join(novelDir, rel), "utf8"));
      const marked = markAuthorEdits(before, after);
      await atomicWrite(path.join(novelDir, rel), stringifyYaml(marked));
    }
  }

  const diskFiles = await listNovelDiskFiles(novelDir);
  const diskHash = async (rel) => contentHash(await readFile(path.join(novelDir, rel), "utf8"));

  if (flags["align-basis"]) {
    const bpHash = diskFiles.includes("book/blueprint.md") ? await diskHash("book/blueprint.md") : undefined;
    if (bpHash && diskFiles.includes("book/tension-curve.yaml")) {
      const bc = parseYaml(await readFile(path.join(novelDir, "book/tension-curve.yaml"), "utf8"));
      if (bc && typeof bc === "object") {
        bc.basis = { ...(bc.basis ?? {}), blueprintSha256: bpHash, generatedAt: bc.basis?.generatedAt ?? now };
        await atomicWrite(path.join(novelDir, "book/tension-curve.yaml"), stringifyYaml(bc));
      }
    }
    const bcHash = diskFiles.includes("book/tension-curve.yaml") ? await diskHash("book/tension-curve.yaml") : undefined;
    const vpRel = volumePlanRel(state.currentVolume);
    const vcRel = volumeCurveRel(state.currentVolume);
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
      const externalAuthor = prior.sha256 !== sha && !flags["align-basis"] && isExplicitAuthor;
      state.files[rel] = {
        sha256: sha,
        version: prior.sha256 !== sha ? prior.version + 1 : prior.version,
        source: (isExplicitAuthor || prior.source === "author") ? "author" : "agent",
        protected: Boolean(prior.protected || isExplicitAuthor || externalAuthor),
        updatedAt: now,
      };
      if (prior.sha256 !== sha && isAuthorityPlanPath(rel, state.currentVolume)) delete state.confirmedPlan;
      updatedPaths.push(rel);
    }
  }

  if (state.phase === "discovery" && ["book/blueprint.md", "book/ledger.yaml", "book/tension-curve.yaml"].every((p) => state.files[p])) {
    state.phase = "writing";
  }

  if (flags["confirm-plan"]) {
    const vpRel = volumePlanRel(state.currentVolume);
    const vcRel = volumeCurveRel(state.currentVolume);
    const vpRaw = await readOptional(path.join(novelDir, vpRel));
    const vcRaw = await readOptional(path.join(novelDir, vcRel));
    if (!vpRaw || !vcRaw) throw new CliError("PRODUCTION_PLAN_INCOMPLETE", "缺少当前卷计划或分卷张力曲线，无法确认。");
    const vc = parseYaml(vcRaw);
    const curveErrors = validateTargetCurve(vc, "volume", state.currentVolume);
    if (curveErrors.length) throw new CliError("TENSION_CURVE_INVALID", "分卷曲线校验未通过。", { errors: curveErrors });
    const bpSha = state.files["book/blueprint.md"]?.sha256;
    const bcSha = state.files["book/tension-curve.yaml"]?.sha256;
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

  await saveState(novelDir, state);
  return { ok: true, phase: state.phase, updatedPaths, confirmedPlan: state.confirmedPlan ?? null };
}

async function cmdValidate(positional) {
  const novelDir = path.resolve(positional[0] ?? "");
  if (!positional[0]) throw new CliError("INVALID_ARGS", "用法: validate <novel-dir>");
  const state = await loadState(novelDir);
  const errors = [];
  const warnings = [];
  const diskFiles = await listNovelDiskFiles(novelDir);

  const ledgerRaw = await readOptional(path.join(novelDir, "book/ledger.yaml"));
  if (ledgerRaw !== null) {
    try { errors.push(...validateLedgerObject(parseYaml(ledgerRaw))); }
    catch (err) { errors.push(`book/ledger.yaml YAML 解析失败：${err.message}`); }
  }

  for (const rel of diskFiles.filter((p) => p.startsWith("book/characters/") && p.endsWith(".md"))) {
    const id = path.basename(rel, ".md");
    if (!KEBAB_ID.test(id)) errors.push(`${rel}：角色文件名 ID 必须是小写英文/数字短横线`);
    const content = await readFile(path.join(novelDir, rel), "utf8");
    if (content.length < 80 || content.length > 12_000) errors.push(`${rel}：角色档案长度应在 80–12,000 字符之间（当前 ${content.length}）`);
    if (!hasDefinedCharacterAppearance(content)) errors.push(`${rel}：缺少具象非空的“外貌与辨识特征”字段，不能使用暂无/未知/待确认占位`);
  }

  const bpRaw = await readOptional(path.join(novelDir, "book/blueprint.md"));
  const bpSha = bpRaw !== null ? contentHash(bpRaw) : undefined;
  const bcRaw = await readOptional(path.join(novelDir, "book/tension-curve.yaml"));
  let bcSha;
  if (bcRaw !== null) {
    bcSha = contentHash(bcRaw);
    try {
      const bc = parseYaml(bcRaw);
      errors.push(...validateTargetCurve(bc, "book").map((e) => `book/tension-curve.yaml: ${e}`));
      if (bpSha && bc?.basis?.blueprintSha256 && bc.basis.blueprintSha256 !== bpSha) {
        warnings.push("book/tension-curve.yaml 的 blueprintSha256 与当前 book/blueprint.md 不一致（待校准）");
      }
    } catch (err) { errors.push(`book/tension-curve.yaml YAML 解析失败：${err.message}`); }
  }

  for (const rel of diskFiles.filter((p) => /^volumes\/volume-\d{3}-tension\.yaml$/.test(p))) {
    const vol = Number(rel.match(/volume-(\d{3})-tension\.yaml/)[1]);
    const vpRel = volumePlanRel(vol);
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

  for (const rel of diskFiles.filter((p) => p.startsWith("workspace/references/adaptations/") && p.endsWith(".yaml"))) {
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
  return { ok: true, errors: [], warnings };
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

async function cmdCommitChapter(positional, flags) {
  const novelDir = path.resolve(positional[0] ?? "");
  const chapter = Number(flags.chapter);
  const textPath = flags.text ? path.resolve(String(flags.text)) : "";
  const criticPath = flags.critic ? path.resolve(String(flags.critic)) : "";
  if (!positional[0] || !Number.isInteger(chapter) || chapter < 1 || !textPath || !criticPath) {
    throw new CliError("INVALID_ARGS", "用法: commit-chapter <novel-dir> --chapter <N> --text <draft-path> --critic <critic-json> [--force-unconfirmed]");
  }

  const state = await loadState(novelDir);
  if (state.phase !== "writing") throw new CliError("BLUEPRINT_INCOMPLETE", "作品尚未进入 writing 阶段。");
  if (chapter !== state.nextChapter) throw new CliError("CHAPTER_SEQUENCE", `只能串行提交当前下一章：期望第 ${state.nextChapter} 章，收到第 ${chapter} 章。`);
  if (state.approvalMode === "autonomous_opening" && chapter > 3) {
    throw new CliError("AUTONOMOUS_OPENING_COMPLETE", "全自动开书仅授权完成第 1–3 章。");
  }

  const chRel = chapterRel(chapter);
  if (await readOptional(path.join(novelDir, chRel)) !== null) {
    throw new CliError("FILE_EXISTS", `${chRel} 已存在，章节生产不能覆盖已有稳定正文。`);
  }

  const draft = (await readFile(textPath, "utf8")).trim();
  if (!draft) throw new CliError("CHAPTER_EMPTY", "章节正文不能为空。");

  const criticRaw = await readFile(criticPath, "utf8");
  const review = criticPath.endsWith(".yaml") || criticPath.endsWith(".yml") ? parseYaml(criticRaw) : JSON.parse(criticRaw);
  if (review?.verdict !== "accepted") {
    throw new CliError("CHAPTER_NOT_ACCEPTED", `Critic 裁决为 "${review?.verdict}"，只有 accepted 的章节才能提交。`);
  }

  // Verify volume plan & curve + plan confirmation
  const vpRel = volumePlanRel(state.currentVolume);
  const vcRel = volumeCurveRel(state.currentVolume);
  const vpRaw = await readOptional(path.join(novelDir, vpRel));
  const vcRaw = await readOptional(path.join(novelDir, vcRel));
  if (!vpRaw || !vcRaw) throw new CliError("PRODUCTION_PLAN_INCOMPLETE", "缺少当前卷计划或分卷张力曲线。");
  const vc = parseYaml(vcRaw);
  if (!chapterPlanNumbers(vpRaw).includes(chapter) || !vc?.points?.some((p) => p.chapter === chapter)) {
    throw new CliError("PRODUCTION_PLAN_INCOMPLETE", `第 ${chapter} 章缺少章节卡或目标张力节点。`);
  }
  const warningList = [];
  if (state.approvalMode !== "autonomous_opening") {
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
    const prevRaw = await readOptional(path.join(novelDir, chapterRel(chapter - 1)));
    if (prevRaw === null) throw new CliError("CHAPTER_SEQUENCE", `上一章 ${chapterRel(chapter - 1)} 缺失，禁止跳章提交。`);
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

  // Validate actualTension
  const obs = review.actualTension;
  const obsErrors = validateTensionPoint({ ...obs, id: `chapter-${String(chapter).padStart(3, "0")}`, chapter }, "actualTension", "actual");
  if (obsErrors.length || !Array.isArray(obs?.evidence) || obs.evidence.length < 1 || typeof obs.confidence !== "number" || obs.confidence < 0 || obs.confidence > 1) {
    throw new CliError("ACTUAL_TENSION_INVALID", "Critic 的 actualTension 结构无效。", { errors: obsErrors });
  }

  // Merge ledger
  const ledgerRaw = await readOptional(path.join(novelDir, "book/ledger.yaml"));
  if (ledgerRaw === null) throw new CliError("FILE_NOT_FOUND", "缺少 book/ledger.yaml。");
  const ledger = parseYaml(ledgerRaw);
  const nextLedger = mergeLedger(ledger, chapter, review.continuityDelta ?? {});
  const ledgerErrors = validateLedgerObject(nextLedger);
  if (ledgerErrors.length) throw new CliError("LEDGER_INVALID", "合并后的账本未通过结构校验。", { errors: ledgerErrors });

  // Verify actual tension evidence quotes against normalized prose
  const normDraft = normalizedProse(draft);
  const verifiedEvidence = obs.evidence.filter((q) => typeof q === "string" && q.trim() && normDraft.includes(normalizedProse(q)));
  const finalObservation = verifiedEvidence.length > 0
    ? { tension: obs.tension, emotion: obs.emotion, function: obs.function, evidence: verifiedEvidence.slice(0, 5), confidence: obs.confidence }
    : { tension: obs.tension, emotion: obs.emotion, function: obs.function, evidence: ["正文证据未能精确定位；该观察仅供走势参考。"], confidence: Math.min(obs.confidence, 0.35) };

  const actRel = actualCurveRel(state.currentVolume);
  const prevActualRaw = await readOptional(path.join(novelDir, actRel));
  const prevActual = prevActualRaw ? parseYaml(prevActualRaw) : null;
  const actualPoints = [
    ...(prevActual?.points ?? []).filter((p) => p.chapter !== chapter),
    { id: `chapter-${String(chapter).padStart(3, "0")}`, chapter, ...finalObservation },
  ].sort((a, b) => a.chapter - b.chapter);
  const diagnostics = diagnoseTension(actualPoints, vc.points ?? []);
  const now = new Date().toISOString();
  const nextActual = {
    schemaVersion: 1,
    kind: "actual",
    volume: state.currentVolume,
    basis: {
      targetCurveSha256: contentHash(vcRaw),
      volumePlanSha256: contentHash(vpRaw),
      chapterHashes: { ...(prevActual?.basis?.chapterHashes ?? {}), [String(chapter)]: contentHash(draft) },
      generatedAt: now,
    },
    points: actualPoints,
    diagnostics,
  };

  // Write files
  const ledgerText = stringifyYaml(nextLedger);
  const actualText = stringifyYaml(nextActual);
  await atomicWrite(path.join(novelDir, chRel), `${draft}\n`);
  await atomicWrite(path.join(novelDir, "book/ledger.yaml"), ledgerText);
  await atomicWrite(path.join(novelDir, actRel), actualText);

  const createdCharacters = [];
  for (const profile of newProfiles) {
    const rel = `book/characters/${profile.id}.md`;
    if (await readOptional(path.join(novelDir, rel)) === null) {
      await atomicWrite(path.join(novelDir, rel), profile.content);
      state.files[rel] = { sha256: contentHash(profile.content), version: 1, source: "agent", protected: false, updatedAt: now };
      createdCharacters.push(rel);
    }
  }

  const bump = (rel, content) => {
    const prior = state.files[rel];
    state.files[rel] = { sha256: contentHash(content), version: (prior?.version ?? 0) + 1, source: prior?.source === "author" ? "author" : "agent", protected: Boolean(prior?.protected), updatedAt: now };
  };
  bump(chRel, `${draft}\n`);
  bump("book/ledger.yaml", ledgerText);
  bump(actRel, actualText);
  state.nextChapter = chapter + 1;
  if (state.approvalMode === "autonomous_opening" && chapter >= 3) {
    state.approvalMode = "milestone";
  }
  await saveState(novelDir, state);

  return {
    ok: true,
    chapterPath: chRel,
    nextChapter: state.nextChapter,
    approvalMode: state.approvalMode,
    createdCharacters,
    evidenceVerified: verifiedEvidence.length > 0,
    actualConfidence: finalObservation.confidence,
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

  // Mode 1: project review findings against novelDir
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

  // Mode 2: deconstruction verbatim evidence against source file + chapter ranges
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

  // Build ≤maxBatchChars batches split on paragraph/line boundaries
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
  const state = await loadState(novelDir);
  const count = state.nextChapter - 1;
  if (count < 1) throw new CliError("NO_CHAPTERS", "还没有可导出的稳定章节。");

  const texts = [];
  for (let c = 1; c <= count; c += 1) {
    const raw = await readOptional(path.join(novelDir, chapterRel(c)));
    if (raw === null) throw new CliError("CHAPTER_MISSING", `缺少稳定章节 ${chapterRel(c)}，无法导出完整 TXT。`);
    texts.push(raw.trim());
  }
  const merged = `${texts.join("\n\n")}\n`;
  const safeName = state.title.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").trim().slice(0, 80) || "novel";
  const outPath = flags.out ? path.resolve(String(flags.out)) : path.join(novelDir, "exports", `${safeName}.txt`);
  await atomicWrite(outPath, merged);
  return { ok: true, exportPath: outPath, chapterCount: count, chars: merged.length };
}

async function main() {
  const [, , cmd, ...rest] = process.argv;
  const { positional, flags } = parseFlags(rest);
  let output;
  switch (cmd) {
    case "init": output = await cmdInit(positional, flags); break;
    case "status": output = await cmdStatus(positional); break;
    case "sync-hashes": output = await cmdSyncHashes(positional, flags); break;
    case "validate": output = await cmdValidate(positional); break;
    case "check-overlap": output = await cmdCheckOverlap(positional, flags); break;
    case "commit-chapter": output = await cmdCommitChapter(positional, flags); break;
    case "diagnose-tension": output = await cmdDiagnoseTension(positional, flags); break;
    case "verify-evidence": output = await cmdVerifyEvidence(positional, flags); break;
    case "split-reference": output = await cmdSplitReference(positional, flags); break;
    case "radar-score": output = await cmdRadarScore(positional, flags); break;
    case "export-txt": output = await cmdExportTxt(positional, flags); break;
    default:
      throw new CliError("UNKNOWN_COMMAND", `未知命令：${cmd ?? "(空)"}。可用命令：init, status, sync-hashes, validate, check-overlap, commit-chapter, diagnose-tension, verify-evidence, split-reference, radar-score, export-txt`);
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
