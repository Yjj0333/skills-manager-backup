// Reference deconstruction (ReDoS-safe split, 70-dim radar, evidence verify)
// and anti-plagiarism adaptation proposal lifecycle.

import { randomUUID } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import {
  CliError,
  atomicWrite,
  contentHash,
  normalizedProse,
  readOptional,
} from "./common.mjs";
import { loadState, saveState } from "./novel-store.mjs";
import { parseYaml, stringifyYaml } from "./simple-yaml.mjs";

export const PRESET_SECTIONS = {
  quick: ["overview", "plot_structure", "character_system", "style_technique"],
  standard: ["overview", "plot_structure", "character_system", "worldbuilding", "themes", "style_technique", "market_highlights"],
  complete: ["overview", "plot_structure", "timeline", "character_system", "worldbuilding", "themes", "style_technique", "market_highlights"],
};

export const DIMENSION_SYSTEMS = [
  { id: "character", label: "人物体系", from: 1, to: 12 },
  { id: "geography", label: "地理空间体系", from: 13, to: 22 },
  { id: "narrative", label: "时间叙事体系", from: 23, to: 37 },
  { id: "power", label: "器物战力体系", from: 38, to: 47 },
  { id: "worldview", label: "世界观底层体系", from: 48, to: 58 },
  { id: "expression", label: "精神表意体系", from: 59, to: 66 },
  { id: "form", label: "创作形式体系", from: 67, to: 70 },
];
export const VALID_DIMENSION_IDS = new Set(Array.from({ length: 70 }, (_, i) => String(i + 1).padStart(2, "0")));

const CN_CHAPTER_NUM = "0-9０-９零〇一二两三四五六七八九十百千万壹贰叁肆伍陆柒捌玖拾佰仟";
export const VOLUME_PREFIX_RE = new RegExp(`^(?:第\\s*[${CN_CHAPTER_NUM}]{1,16}\\s*[卷部]|[卷部]\\s*[${CN_CHAPTER_NUM}]{1,16})(?:\\s*[:：.、_—-]\\s*)?`, "i");
export const DEFAULT_CHAPTER_PATTERNS = [
  `^(?:正文\\s*)?[【\\[（(]?\\s*(?:(?:第\\s*)?[${CN_CHAPTER_NUM}]{1,16}\\s*[章节回话]|(?:chapter|chap\\.?|ch\\.?)\\s*[0-9ivxlcdm]+)(?:\\s*[:：.、_—-]\\s*)?`,
  `^(?:序章|楔子|引子|尾声|后记|番外(?:[0-9０-９零〇一二两三四五六七八九十百千万]+)?)(?:\\s*[:：.、_—-]|\\s|$)`,
];

export function assertSafeChapterPattern(rawPattern) {
  const pattern = String(rawPattern ?? "").trim();
  if (!pattern.startsWith("^")) {
    throw new CliError("INVALID_CHAPTER_PATTERN", "自定义章节正则必须以 ^ 开头只匹配行首。");
  }
  if (pattern.length > 240) {
    throw new CliError("UNSAFE_CHAPTER_PATTERN", "自定义章节正则过长（上限 240 字符）。");
  }
  if (/\(\?(?:=|!|<=|<!)/.test(pattern)) {
    throw new CliError("UNSAFE_CHAPTER_PATTERN", "自定义章节正则禁止使用环视断言（lookaround），请改为纯行首匹配。");
  }
  if (/\\[1-9]|\\k</.test(pattern)) {
    throw new CliError("UNSAFE_CHAPTER_PATTERN", "自定义章节正则禁止使用反向引用（backreference），以防 ReDoS。");
  }
  if (/\((?:[^()\\]|\\.)*[+*}](?:[^()\\]|\\.)*\)\s*[+*{]/.test(pattern)) {
    throw new CliError("UNSAFE_CHAPTER_PATTERN", "自定义章节正则检测到嵌套量词，存在 ReDoS 风险，请简化表达式。");
  }
  if (/(?:(?:\+\+)|(?:\*\*)|(?:\+\*)|(?:\*\+))/.test(pattern)) {
    throw new CliError("UNSAFE_CHAPTER_PATTERN", "自定义章节正则检测到连续重复量词，存在 ReDoS 风险。");
  }
  try {
    return new RegExp(pattern, "iu");
  } catch {
    throw new CliError("INVALID_CHAPTER_PATTERN", "自定义章节正则语法无效。");
  }
}

export function decodeReferenceBuffer(bytes) {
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

export function conciseHeading(value) {
  const clean = value.trim().replace(/^[【\[（(]\s*/, "").replace(/\s*[】\]）)]$/, "");
  const sentenceEnd = clean.search(/[。！？!?]/);
  const title = sentenceEnd >= 0 ? clean.slice(0, sentenceEnd) : clean;
  return title.length > 80 ? `${title.slice(0, 80).trimEnd()}…` : title;
}

export function fixedRanges(content, target = 8_000) {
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

export async function splitReferenceFile(sourcePath, outDir, options = {}) {
  const preset = String(options.preset ?? "standard");
  if (!PRESET_SECTIONS[preset]) throw new CliError("INVALID_PRESET", "preset 仅支持 quick / standard / complete");
  const targetChars = options.targetChars ? Number(options.targetChars) : 8_000;
  const maxBatchChars = options.maxBatchChars ? Number(options.maxBatchChars) : 18_000;

  let regexes;
  if (options.pattern) {
    regexes = [assertSafeChapterPattern(options.pattern)];
  } else {
    regexes = DEFAULT_CHAPTER_PATTERNS.map((p) => new RegExp(p, "iu"));
  }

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

  const fromChapter = options.from ? Number(options.from) : 1;
  const toChapter = options.to ? Number(options.to) : chapters.length;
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

export async function computeRadarScore(inputPath, outPath = null) {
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

  if (outPath) {
    await atomicWrite(path.resolve(String(outPath)), stringifyYaml(radar));
  }
  return { ok: true, radar };
}

export async function verifyEvidenceFile(target, inputPath) {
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

async function computeAdaptationAuthorityFiles(novelDir, state, layout) {
  // Exclude ledger.yaml because it changes on every committed chapter by design.
  const candidates = [
    layout.blueprintRel,
    ...(layout.worldRel ? [layout.worldRel] : []),
    layout.bookCurveRel,
    layout.volumePlanRel(state.currentVolume),
  ];
  const authorityFiles = {};
  for (const rel of candidates) {
    const raw = await readOptional(path.join(novelDir, rel));
    if (raw !== null) authorityFiles[rel] = contentHash(raw);
  }
  return authorityFiles;
}

export async function validateAdaptationObject(ad, novelDir, state, relLabel = "adaptation.yaml") {
  const errors = [];
  const warnings = [];
  if (!ad || typeof ad !== "object") {
    return { errors: [`${relLabel}：机制迁移提案必须是对象`], warnings };
  }

  // Hard anti-plagiarism check: NO evidence field allowed in ANY status
  if (Array.isArray(ad.selectedInsights)) {
    ad.selectedInsights.forEach((ins, i) => {
      if (ins && typeof ins === "object" && Object.prototype.hasOwnProperty.call(ins, "evidence")) {
        errors.push(`ADAPTATION_EVIDENCE_LEAK: ${relLabel} selectedInsights[${i}] 含原文 evidence 字段，反抄袭门禁禁止保留参考书原文证据。`);
      }
    });
  }

  if (ad?.status === "approved" || ad?.status === "proposed") {
    const from = ad?.scope?.fromChapter;
    const to = ad?.scope?.toChapter;
    if (!Number.isInteger(from) || !Number.isInteger(to) || to < from || to > from + 19) {
      errors.push(`${relLabel}：scope 章节范围无效（单份最多覆盖 20 章）`);
    }
    if (ad?.status === "proposed" && Number.isInteger(from) && from < state.nextChapter) {
      warnings.push(`${relLabel}：未批准的提案起始章(${from})早于当前 nextChapter(${state.nextChapter})`);
    }
    if (ad?.authorityFiles && typeof ad.authorityFiles === "object") {
      for (const [ap, expectedSha] of Object.entries(ad.authorityFiles)) {
        const actualRaw = await readOptional(path.join(novelDir, ap));
        if (actualRaw === null || contentHash(actualRaw) !== expectedSha) {
          warnings.push(`${relLabel}：权威规划文件 ${ap} 已变更，提案已过期（stale）`);
        }
      }
    }
  }
  return { errors, warnings };
}

export async function createAdaptationProposal(novelDir, input, options = {}) {
  const { state, layout } = await loadState(novelDir);
  if (!input || typeof input !== "object") {
    throw new CliError("INVALID_INPUT", "机制迁移提案输入必须是 JSON/YAML 对象。");
  }
  const rawInsights = Array.isArray(input.selectedInsights) ? input.selectedInsights : [];
  if (rawInsights.length < 1 || rawInsights.length > 3) {
    throw new CliError("ADAPTATION_INSIGHTS_INVALID", "selectedInsights 数量必须为 1–3 条。");
  }
  const seenIds = new Set();
  const strippedInsights = [];
  for (const [i, item] of rawInsights.entries()) {
    const id = String(item?.id ?? "").trim();
    if (!id) throw new CliError("ADAPTATION_INSIGHTS_INVALID", `selectedInsights[${i}].id 必须非空。`);
    if (seenIds.has(id)) throw new CliError("ADAPTATION_INSIGHTS_INVALID", `洞察 ID 重复：${id}`);
    seenIds.add(id);
    // Strip evidence explicitly for anti-plagiarism isolation
    const { evidence: _removed, ...rest } = item;
    strippedInsights.push({
      id,
      title: String(rest.title ?? id).trim(),
      mechanism: String(rest.mechanism ?? "").trim(),
      fitFor: String(rest.fitFor ?? "").trim(),
      doNotCopy: String(rest.doNotCopy ?? "").trim(),
      adaptationHint: String(rest.adaptationHint ?? "").trim(),
    });
  }

  const fromChapter = options.from !== undefined ? Number(options.from) : state.nextChapter;
  const toChapter = options.to !== undefined ? Number(options.to) : (fromChapter + 2);
  if (!Number.isInteger(fromChapter) || !Number.isInteger(toChapter) || fromChapter < state.nextChapter || toChapter < fromChapter || toChapter - fromChapter > 19) {
    throw new CliError("ADAPTATION_SCOPE_INVALID", `scope 范围无效：需满足 from >= ${state.nextChapter}、to >= from 且跨度不超过 20 章（收到 ${fromChapter}–${toChapter}）。`);
  }

  const summary = String(input.summary ?? "").trim();
  if (!summary) throw new CliError("INVALID_INPUT", "提案必须包含非空 summary。");

  const normList = (arr, name) => {
    if (arr === undefined) return [];
    if (!Array.isArray(arr) || arr.length > 12 || arr.some((x) => typeof x !== "string" || !x.trim())) {
      throw new CliError("INVALID_INPUT", `constraints.${name} 必须是不超过 12 条的非空字符串数组。`);
    }
    return arr.map((x) => x.trim());
  };
  const constraints = {
    planning: normList(input.constraints?.planning, "planning"),
    writing: normList(input.constraints?.writing, "writing"),
    review: normList(input.constraints?.review, "review"),
  };

  const authorityFiles = await computeAdaptationAuthorityFiles(novelDir, state, layout);
  const id = randomUUID();
  const now = new Date().toISOString();
  const proposal = {
    schemaVersion: 1,
    id,
    status: "proposed",
    scope: { fromChapter, toChapter },
    selectedInsightIds: strippedInsights.map((i) => i.id),
    selectedInsights: strippedInsights,
    summary,
    constraints,
    authorityFiles,
    ...(input.referenceId ? { referenceId: String(input.referenceId) } : {}),
    ...(input.analysisId ? { analysisId: String(input.analysisId) } : {}),
    ...(input.analysisSha256 ? { analysisSha256: String(input.analysisSha256) } : {}),
    createdAt: now,
    updatedAt: now,
  };

  const rel = `${layout.adaptationsDir}/${id}.yaml`;
  const text = stringifyYaml(proposal);
  await atomicWrite(path.join(novelDir, rel), text);
  state.files[rel] = {
    sha256: contentHash(text),
    version: 1,
    source: "agent",
    protected: false,
    updatedAt: now,
  };
  await saveState(novelDir, state, layout);
  return { ok: true, id, path: rel, proposal };
}

export async function transitionAdaptationStatus(novelDir, id, action) {
  const cleanId = String(id ?? "").trim();
  if (!/^[a-z0-9-]+$/i.test(cleanId)) {
    throw new CliError("INVALID_ARGS", `非法的提案 ID：${cleanId}`);
  }
  if (action !== "approve" && action !== "reject") {
    throw new CliError("INVALID_ARGS", `action 仅支持 approve 或 reject（收到：${action}）`);
  }
  const { state, layout } = await loadState(novelDir);
  const rel = `${layout.adaptationsDir}/${cleanId}.yaml`;
  const abs = path.join(novelDir, rel);
  const raw = await readOptional(abs);
  if (raw === null) {
    throw new CliError("FILE_NOT_FOUND", `未找到机制迁移提案：${rel}`);
  }
  const ad = parseYaml(raw);
  if (ad?.status !== "proposed") {
    throw new CliError("ADAPTATION_NOT_PROPOSED", `只能审批 status=proposed 的提案（当前为 "${ad?.status}"）。`);
  }

  const now = new Date().toISOString();
  if (action === "approve") {
    const staleFiles = [];
    if (ad.authorityFiles && typeof ad.authorityFiles === "object") {
      for (const [ap, expectedSha] of Object.entries(ad.authorityFiles)) {
        const curRaw = await readOptional(path.join(novelDir, ap));
        if (curRaw === null || contentHash(curRaw) !== expectedSha) staleFiles.push(ap);
      }
    }
    if (staleFiles.length) {
      ad.status = "stale";
      ad.staleReasons = ["authority"];
      ad.updatedAt = now;
      const staleText = stringifyYaml(ad);
      await atomicWrite(abs, staleText);
      const prior = state.files[rel];
      state.files[rel] = {
        sha256: contentHash(staleText),
        version: (prior?.version ?? 0) + 1,
        source: prior?.source ?? "agent",
        protected: Boolean(prior?.protected),
        updatedAt: now,
      };
      await saveState(novelDir, state, layout);
      throw new CliError("ADAPTATION_STALE", `权威规划文件已变化（${staleFiles.join("、")}），提案已标记为 stale，请重新生成。`, { staleFiles });
    }
    ad.status = "approved";
    ad.approvedAt = now;
  } else {
    ad.status = "rejected";
    ad.rejectedAt = now;
  }
  ad.updatedAt = now;
  const nextText = stringifyYaml(ad);
  await atomicWrite(abs, nextText);
  const prior = state.files[rel];
  state.files[rel] = {
    sha256: contentHash(nextText),
    version: (prior?.version ?? 0) + 1,
    source: prior?.source ?? "agent",
    protected: Boolean(prior?.protected),
    updatedAt: now,
  };
  await saveState(novelDir, state, layout);
  return { ok: true, id: cleanId, path: rel, status: ad.status, proposal: ad };
}
