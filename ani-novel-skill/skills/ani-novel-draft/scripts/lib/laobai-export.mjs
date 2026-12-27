// Export an ANI novel directory as a "码字老白 · 写书台" single-book project backup.
// This module is read-only toward the ANI project: it only reads state, ledgers,
// plans, character cards and committed manuscripts, then writes one JSON file.

import path from "node:path";
import {
  CliError,
  atomicWrite,
  contentHash,
  parseFrontmatter,
  readOptional,
  sanitizeFileSegment,
} from "./common.mjs";
import { parseYaml } from "./simple-yaml.mjs";
import {
  chapterPlanNumbers,
  extractChapterCardSection,
  extractCharacterId,
  listNovelDiskFiles,
  loadState,
} from "./novel-store.mjs";

export const LAOBAI_PROJECT_FORMAT = "laobai.writer.project";
export const LAOBAI_WEBSITE_IMPORT_LIMIT_BYTES = 20 * 1024 * 1024;
export const LAOBAI_WEBSITE_CLOUD_HINT_BYTES = 8 * 1024 * 1024;
export const LAOBAI_MODES = Object.freeze(["完本模式", "连载模式", "半连载模式", "短篇模式"]);

const record = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const listOf = (value) => (Array.isArray(value) ? value : []);
const textOf = (value) => (typeof value === "string" ? value.trim() : "");
const inlineClean = (value) => String(value ?? "").replace(/[*_`~]+/g, "").trim();

function stringArray(value) {
  return Array.isArray(value) ? value.map((item) => String(item ?? "").trim()).filter(Boolean) : [];
}

function uniqueStrings(values) {
  return [...new Set(values)];
}

function splitLabels(value) {
  if (Array.isArray(value)) return value.map((item) => String(item ?? "").trim()).filter(Boolean);
  if (typeof value === "string") {
    return value.split(/[、,，;；|/]+/).map((item) => item.trim()).filter(Boolean);
  }
  return [];
}

function cleanBody(raw) {
  if (raw === null || raw === undefined) return "";
  return parseFrontmatter(raw).body.replace(/^\uFEFF/, "").trim();
}

function extractPremise(blueprintBody, state) {
  const explicit = textOf(state.synopsis);
  if (explicit) return explicit;
  const match = blueprintBody.match(/^[ \t]*(?:[-*][ \t]+)?(?:\*\*)?一句话故事(?:[ \t]*[（(][^）)\r\n]+[）)])?(?:\*\*)?[ \t]*[：:][ \t]*([^\r\n]*)/m)
    || blueprintBody.match(/^[ \t]*(?:[-*][ \t]+)?(?:\*\*)?Premise(?:\*\*)?[ \t]*[：:][ \t]*([^\r\n]*)/mi);
  return match ? inlineClean(match[1]) : "";
}

function inferChannel(text) {
  const explicit = String(text ?? "").match(/(?:频道|目标读者|读者定位|受众)[^\r\n：:]{0,12}[：:][^\r\n]{0,40}?(男频|女频)/);
  if (explicit) return explicit[1] === "男频" ? "male" : "female";
  const male = (String(text ?? "").match(/男频/g) || []).length;
  const female = (String(text ?? "").match(/女频/g) || []).length;
  if (male > 0 && female === 0) return "male";
  if (female > 0 && male === 0) return "female";
  return null;
}

function parseChapterMarkdown(raw, num, rel) {
  const { frontmatter, body } = parseFrontmatter(raw);
  let rest = body.replace(/^\uFEFF/, "").replace(/^(?:[ \t]*\r?\n)+/, "");
  let title = "";
  const heading = rest.match(/^#{1,6}[ \t]+([^\r\n]+?)[ \t]*(?:\r?\n|$)/);
  let content = rest;
  if (heading) {
    title = heading[1].replace(/[ \t]+#+[ \t]*$/, "").trim();
    content = rest.slice(heading[0].length);
  }
  content = content.replace(/^\s+/, "").trimEnd();
  if (!title) {
    title = textOf(frontmatter?.title);
    if (!title) {
      const base = path.basename(rel, path.extname(rel));
      const nameMatch = base.match(/^(?:第0*\d+章|chapter-0*\d+)[ _-]*(.*)$/i);
      title = nameMatch?.[1]?.trim() || "";
    }
  }
  if (!title) title = `第${num}章`;
  else if (!/^第\s*[0-9零〇一二两三四五六七八九十百千万]+\s*章/i.test(title) && !/^chapter\s*\d+/i.test(title)) {
    title = `第${num}章 ${title}`;
  }
  return {
    num,
    title,
    beat: "",
    content,
    summary: textOf(frontmatter?.summary),
  };
}

function stripCardHeading(section) {
  const match = section.match(/^#{1,6}[ \t]+[^\r\n]*(?:\r?\n|$)/);
  return (match ? section.slice(match[0].length) : section).trim();
}

function renderLedgerCharacter(ledgerChar) {
  if (!record(ledgerChar)) return "";
  const rows = [];
  const pushText = (label, value) => {
    const text = textOf(value);
    if (text) rows.push(`- ${label}：${text}`);
  };
  const pushList = (label, value) => {
    const items = stringArray(value);
    if (items.length) rows.push(`- ${label}：${items.join("；")}`);
  };
  pushText("当前目标", ledgerChar.goal);
  pushText("当前状态", ledgerChar.state);
  pushList("已证实知情", ledgerChar.knowledge);
  pushList("当前关系", ledgerChar.relationships);
  pushList("当前持有", ledgerChar.items);
  pushList("已证实能力", ledgerChar.abilities);
  return rows.length ? ["【连续性账本·当前状态（截至最新稳定章节）】", ...rows].join("\n") : "";
}

async function collectCharacters(novelDir, layout, diskFiles, ledger, warnings) {
  const ledgerChars = listOf(ledger.characters).filter(record);
  const cardRels = diskFiles
    .filter((rel) => rel.startsWith(`${layout.charactersDir}/`) && rel.endsWith(".md") && !rel.slice(layout.charactersDir.length + 1).includes("/"))
    .sort();
  const rows = [];
  const seenIds = new Set();
  let generatedIndex = 0;

  const nextGeneratedId = () => {
    let id;
    do {
      generatedIndex += 1;
      id = `char-${String(generatedIndex).padStart(3, "0")}`;
    } while (seenIds.has(id) || ledgerChars.some((item) => item.id === id));
    return id;
  };

  for (const rel of cardRels) {
    const raw = await readOptional(path.join(novelDir, rel));
    if (raw === null) continue;
    const { frontmatter, body: rawBody } = parseFrontmatter(raw);
    const id = extractCharacterId(rel, raw, layout) || nextGeneratedId();
    if (seenIds.has(id)) {
      warnings.push(`人物档案 ${rel} 的 id「${id}」重复，已跳过该文件，保留先读到的档案。`);
      continue;
    }
    seenIds.add(id);
    const ledgerChar = ledgerChars.find((item) => item.id === id);
    const body = rawBody.replace(/^\uFEFF/, "").trim();
    const heading = body.match(/^#\s+(.+?)\s*$/m)?.[1];
    const fallbackName = layout.name === "obsidian"
      ? path.basename(rel, ".md")
      : (textOf(ledgerChar?.name) || id);
    const name = inlineClean(heading) || textOf(ledgerChar?.name) || fallbackName || id;
    const tags = splitLabels(frontmatter?.tags);
    const role = textOf(ledgerChar?.role) || tags.find((tag) => tag !== "人物") || "配角";
    const aliases = uniqueStrings([
      ...splitLabels(frontmatter?.aliases),
      ...splitLabels(frontmatter?.["别名"]),
    ]);
    let design = body
      .replace(/^\s*#\s+[^\r\n]+\r?\n?/, "")
      .replace(/^[ \t]*>[ \t]*角色\s*ID[ \t]*[：:][^\r\n]*\r?\n?/mi, "")
      .trim();
    const ledgerBlock = renderLedgerCharacter(ledgerChar);
    const desc = [design, ledgerBlock].filter(Boolean).join("\n\n");
    rows.push({ id, name, role, aliases: aliases.join("、"), desc });
  }

  for (const ledgerChar of ledgerChars) {
    const id = textOf(ledgerChar.id);
    if (!id || seenIds.has(id)) continue;
    seenIds.add(id);
    const ledgerBlock = renderLedgerCharacter(ledgerChar);
    rows.push({
      id,
      name: textOf(ledgerChar.name) || id,
      role: textOf(ledgerChar.role) || "配角",
      aliases: "",
      desc: [ledgerBlock ? "暂无独立人物档案。" : "", ledgerBlock].filter(Boolean).join("\n\n"),
    });
    warnings.push(`人物「${id}」缺少独立 Markdown 档案，已按连续性账本生成人物卡。`);
  }
  return rows;
}

function collectForeshadows(ledger, warnings) {
  const rows = [];
  for (const [index, thread] of listOf(ledger.openThreads).entries()) {
    if (!record(thread)) continue;
    const text = typeof thread.text === "string" ? thread.text : String(thread.text ?? "");
    if (!text.trim()) {
      warnings.push(`openThreads[${index}] 缺少 text，已跳过。`);
      continue;
    }
    const introduced = Number(thread.introducedChapter);
    const row = {
      id: textOf(thread.id) || `thread-${String(index + 1).padStart(3, "0")}`,
      text,
      ch: Number.isInteger(introduced) && introduced >= 0 ? introduced : 0,
      done: thread.status === "resolved",
    };
    if (textOf(thread.kind)) row.kind = textOf(thread.kind);
    if (textOf(thread.status)) row.status = textOf(thread.status);
    for (const key of ["dueFrom", "dueTo"]) {
      const n = Number(thread[key]);
      if (Number.isInteger(n) && n > 0) row[key] = n;
    }
    rows.push(row);
  }
  return rows;
}

function buildStoryMemory(summaryLines, ledger) {
  const sections = [];
  if (summaryLines.length) sections.push(`【章节摘要】\n${summaryLines.join("\n")}`);

  const timelineLines = [];
  for (const event of listOf(ledger.timeline)) {
    if (!record(event) || !textOf(event.event)) continue;
    const chapter = Number(event.chapter);
    const parts = [
      `第${Number.isInteger(chapter) ? chapter : "?"}章`,
      textOf(event.time),
      textOf(event.location),
    ].filter(Boolean);
    timelineLines.push(`${parts.join("｜")}：${textOf(event.event)}`);
  }
  if (timelineLines.length) sections.push(`【时间线】\n${timelineLines.join("\n")}`);

  const factLines = [];
  for (const fact of listOf(ledger.worldFacts)) {
    if (!record(fact) || !textOf(fact.change)) continue;
    const chapter = Number(fact.chapter);
    const prefix = [
      `第${Number.isInteger(chapter) ? chapter : "?"}章`,
      textOf(fact.kind),
      textOf(fact.subject),
    ].filter(Boolean).join("｜");
    factLines.push(`${prefix}：${textOf(fact.change)}`);
  }
  if (factLines.length) sections.push(`【已发生事实变化】\n${factLines.join("\n")}`);

  const continuityLines = [];
  for (const entry of listOf(ledger.continuity)) {
    if (!record(entry)) continue;
    const chapter = Number(entry.chapter);
    for (const change of stringArray(entry.changes)) {
      continuityLines.push(`第${Number.isInteger(chapter) ? chapter : "?"}章：${change}`);
    }
  }
  if (continuityLines.length) sections.push(`【连续性变更】\n${continuityLines.join("\n")}`);
  return sections.join("\n\n");
}

function buildSettings(worldRaw, blueprintRaw, ledger, layout) {
  const sections = [];
  const worldBody = cleanBody(worldRaw);
  const blueprintBody = cleanBody(blueprintRaw);
  if (worldBody) sections.push(`【世界观与核心规则】\n${worldBody}`);
  if (blueprintBody) {
    sections.push(`${layout.name === "obsidian" ? "【总纲与作品蓝图】" : "【作品蓝图与总纲】"}\n${blueprintBody}`);
  }

  const ruleLines = [];
  for (const rule of listOf(ledger.worldRules)) {
    if (!record(rule) || !textOf(rule.rule)) continue;
    const exceptions = stringArray(rule.exceptions);
    ruleLines.push(`- ${textOf(rule.rule)}${exceptions.length ? `（例外：${exceptions.join("；")}）` : ""}`);
  }
  if (ruleLines.length) sections.push(`【世界硬规则（连续性账本）】\n${ruleLines.join("\n")}`);

  const decisionLines = [];
  for (const decision of listOf(ledger.decisions)) {
    if (!record(decision) || !textOf(decision.text)) continue;
    decisionLines.push(`- ${textOf(decision.text)}`);
  }
  if (decisionLines.length) sections.push(`【作者已确认的方向与边界】\n${decisionLines.join("\n")}`);
  return sections.join("\n\n");
}

function parseVolumeIdentity(raw, volNum) {
  const { frontmatter, body } = parseFrontmatter(raw);
  const heading = body.match(/^#\s+(.+?)\s*$/m)?.[1] || "";
  let name = inlineClean(heading);
  name = name.replace(/^第\s*[0-9零〇一二三四五六七八九十百千万两]+\s*卷(?:\s*[：:、.\-—]+\s*|\s+)?/, "").trim();
  if (!name) name = textOf(frontmatter?.title) || `正文卷${volNum}`;
  return { name: name.replace(/\s+/g, " ").slice(0, 40), body };
}

async function collectVolumePlans(novelDir, layout, diskFiles) {
  const re = layout.name === "obsidian"
    ? /^01_大纲\/第(\d+)卷\.md$/
    : /^volumes\/volume-(\d+)\.md$/;
  const entries = diskFiles
    .map((rel) => ({ rel, match: rel.match(re) }))
    .filter((item) => item.match)
    .map((item) => ({ rel: item.rel, volNum: Number(item.match[1]) }))
    .filter((item) => Number.isInteger(item.volNum) && item.volNum > 0)
    .sort((a, b) => a.volNum - b.volNum);
  const plans = [];
  for (const entry of entries) {
    const raw = await readOptional(path.join(novelDir, entry.rel));
    if (raw === null) continue;
    const { name, body } = parseVolumeIdentity(raw, entry.volNum);
    const chapterNums = chapterPlanNumbers(raw);
    const from = chapterNums.length ? Math.min(...chapterNums) : 0;
    const to = chapterNums.length ? Math.max(...chapterNums) : 0;
    const range = from > 0 ? `（第${from}-${to}章）` : "";
    const header = `第${entry.volNum}卷：${name}${range}`;
    const lines = body.replace(/^\uFEFF/, "").trim().split(/\r?\n/);
    const headingIndex = lines.findIndex((line) => /^#\s+/.test(line));
    if (headingIndex >= 0) lines[headingIndex] = header;
    else lines.unshift(header);
    plans.push({
      volNum: entry.volNum,
      name,
      range: { from, to },
      chapterNums,
      raw,
      outlineText: lines.join("\n").trim(),
    });
  }
  return plans;
}

function buildOutline(volumePlans, blueprintBody, warnings, scope) {
  if (volumePlans.length) return volumePlans.map((plan) => plan.outlineText).join("\n\n");
  if (scope !== "short") warnings.push("未找到独立分卷计划文件；outline 暂用总纲/蓝图正文代替。");
  return blueprintBody;
}

/**
 * Validate the generated backup against the published import contract of
 * 码字老白写书台 (`parseBackup` / `validProject`). No website code is modified.
 */
export function validateLaobaiBackup(file) {
  const recordValue = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
  const fail = (reason) => {
    throw new CliError("EXPORT_VALIDATION_FAILED", `生成的工程备份未通过导入合同自检：${reason}`);
  };
  if (!recordValue(file)) fail("顶层必须是对象");
  if (file.format !== LAOBAI_PROJECT_FORMAT) fail("format 不匹配");
  if (file.version !== 1) fail("version 必须为 1");
  if (!Number.isFinite(file.exportedAt)) fail("exportedAt 必须是数字");
  const project = file.project;
  if (!recordValue(project)) fail("project 必须是对象");
  if (typeof project.id !== "string" || !project.id.trim()) fail("project.id 必须是非空字符串");
  if (!["title", "settings", "outline", "benchmarks", "storyMemory"].every((key) => project[key] == null || typeof project[key] === "string")) {
    fail("project 的文本字段类型错误");
  }
  if (!Array.isArray(project.chapters) || !project.chapters.length) fail("project.chapters 必须是非空数组");
  if (!project.chapters.every((chapter) => recordValue(chapter)
    && ["title", "content", "beat"].every((key) => chapter[key] == null || typeof chapter[key] === "string"))) {
    fail("章节结构或 title/content/beat 类型错误");
  }
  if (["memo", "mode", "channel", "ideation", "synopsis", "coverUrl"].some((key) => project[key] != null && typeof project[key] !== "string")) {
    fail("memo/mode/channel/ideation/synopsis/coverUrl 类型错误");
  }
  if (project.customCfg != null && !recordValue(project.customCfg)) fail("customCfg 必须是对象");
  for (const key of ["characters", "foreshadows"]) {
    const rows = project[key];
    if (rows == null) continue;
    if (!Array.isArray(rows) || !rows.every((row) => recordValue(row)
      && ["name", "text", "aliases", "role", "desc"].every((field) => row[field] == null || typeof row[field] === "string"))) {
      fail(`${key} 必须是对象数组，且 name/text/aliases/role/desc 为字符串`);
    }
  }
  const nums = new Set();
  for (const chapter of project.chapters) {
    const num = typeof chapter.num === "string" && /^\d+$/.test(chapter.num) ? Number(chapter.num) : chapter.num;
    if (!Number.isSafeInteger(num) || num <= 0 || nums.has(num)) fail(`章节编号无效或重复：${chapter.num}`);
    chapter.num = num;
    nums.add(num);
  }
  if (!Array.isArray(file.history)) fail("history 必须是数组");
  const historyNums = new Set();
  for (const row of file.history) {
    const num = typeof row?.num === "string" && /^\d+$/.test(row.num) ? Number(row.num) : row?.num;
    if (!recordValue(row) || !nums.has(num) || historyNums.has(num) || !Array.isArray(row.versions) || row.versions.length > 15) {
      fail("history 章节归属或版本列表无效");
    }
    historyNums.add(num);
    if (!row.versions.every((version) => recordValue(version) && typeof version.text === "string"
      && Number.isFinite(version.t) && typeof version.label === "string")) {
      fail("history 版本字段无效");
    }
  }
  return project;
}

export async function exportLaobaiProject(novelDir, options = {}) {
  const dir = path.resolve(novelDir);
  const { state, layout } = await loadState(dir);
  const { flags = {} } = options;
  const channelOption = options.channel ?? flags.channel;
  const modeOption = options.mode ?? flags.mode;
  const outOption = options.out ?? flags.out;
  if (channelOption !== undefined && !["male", "female"].includes(channelOption)) {
    throw new CliError("INVALID_ARGS", "--channel 仅支持 male 或 female");
  }
  if (modeOption !== undefined && !LAOBAI_MODES.includes(modeOption)) {
    throw new CliError("INVALID_ARGS", `--mode 仅支持：${LAOBAI_MODES.join(" / ")}`);
  }
  if (outOption !== undefined && typeof outOption !== "string") {
    throw new CliError("INVALID_ARGS", "--out 需要一个 JSON 文件路径");
  }
  if (typeof outOption === "string" && path.extname(outOption).toLowerCase() !== ".json") {
    throw new CliError("INVALID_ARGS", "--out 必须指向 .json 文件");
  }

  const warnings = [];
  const diskFiles = await listNovelDiskFiles(dir, layout);
  const blueprintRaw = await readOptional(path.join(dir, layout.blueprintRel));
  const worldRaw = layout.worldRel ? await readOptional(path.join(dir, layout.worldRel)) : null;
  const blueprintBody = cleanBody(blueprintRaw);
  const worldBody = cleanBody(worldRaw);

  let channel;
  if (channelOption) channel = channelOption;
  else if (state.channel === "male" || state.channel === "female") channel = state.channel;
  else {
    channel = inferChannel([state.title, blueprintBody, worldBody].filter((v) => typeof v === "string").join("\n"));
    if (channel) warnings.push(`未提供 --channel，已从总纲/蓝图识别频道为 ${channel}。`);
    else {
      channel = "male";
      warnings.push("未提供 --channel，且总纲/蓝图未识别出频道，已默认 male；可在网站内切换或重新导出指定 --channel。");
    }
  }

  let mode;
  if (modeOption) mode = modeOption;
  else if (state.scope === "short") mode = "短篇模式";
  else {
    mode = "完本模式";
    warnings.push("未提供 --mode，长篇已默认 完本模式；如需 连载模式/半连载模式 可重新导出指定 --mode。");
  }

  const ledgerRaw = await readOptional(path.join(dir, layout.ledgerRel));
  let ledger = {};
  if (ledgerRaw === null) warnings.push(`未找到 ${layout.ledgerRel}，人物、伏笔和账本事实将为空。`);
  else {
    let parsed;
    try { parsed = parseYaml(ledgerRaw); }
    catch (err) { throw new CliError("EXPORT_SOURCE_INVALID", `无法解析 ${layout.ledgerRel}：${err?.message ?? String(err)}`); }
    if (parsed == null) ledger = {};
    else if (!record(parsed)) throw new CliError("EXPORT_SOURCE_INVALID", `${layout.ledgerRel} 顶层必须是对象。`);
    else ledger = parsed;
  }

  const nextChapter = Number(state.nextChapter);
  if (!Number.isInteger(nextChapter) || nextChapter < 1) {
    throw new CliError("STATE_INVALID", "novel-state.yaml 的 nextChapter 必须为正整数。");
  }
  const chapterCount = nextChapter - 1;
  if (chapterCount < 1) {
    throw new CliError("NO_CHAPTERS", "还没有已提交的稳定章节；请先完成并提交至少一章，再导出工程备份。");
  }

  const volumePlans = await collectVolumePlans(dir, layout, diskFiles);
  const chapters = [];
  const summaryLines = [];
  for (let num = 1; num <= chapterCount; num += 1) {
    const rel = layout.findChapterRel(diskFiles, num);
    if (!rel) throw new CliError("CHAPTER_MISSING", `缺少第 ${num} 章稳定正文（已检查 ${layout.chaptersDir}），无法导出完整工程备份。`);
    const raw = await readOptional(path.join(dir, rel));
    if (raw === null) throw new CliError("CHAPTER_MISSING", `无法读取第 ${num} 章稳定正文：${rel}`);
    const chapter = parseChapterMarkdown(raw, num, rel);
    let beat = "";
    for (const plan of volumePlans) {
      const section = extractChapterCardSection(plan.raw, num);
      if (section) { beat = stripCardHeading(section); break; }
    }
    if (!beat && blueprintRaw) {
      const section = extractChapterCardSection(blueprintRaw, num);
      if (section) beat = stripCardHeading(section);
    }
    chapter.beat = beat;
    if (chapter.summary) summaryLines.push(`第${num}章：${chapter.summary}`);
    chapters.push(chapter);
  }
  if (!summaryLines.length) warnings.push("已提交章节均未填写 frontmatter.summary；storyMemory 仅保留账本时间线/事实。");

  const characters = await collectCharacters(dir, layout, diskFiles, ledger, warnings);
  const foreshadows = collectForeshadows(ledger, warnings);
  const storyMemory = buildStoryMemory(summaryLines, ledger);
  const settings = buildSettings(worldRaw, blueprintRaw, ledger, layout);
  const outline = buildOutline(volumePlans, blueprintBody, warnings, state.scope);
  const synopsis = extractPremise(blueprintBody, state);
  if (!synopsis) warnings.push("未在总纲/蓝图识别到「一句话故事（Premise）」；synopsis 留空，可在网站补充作品简介。");
  const ideasRaw = await readOptional(path.join(dir, layout.ideasRel));
  const memo = cleanBody(ideasRaw);

  const plannedNums = volumePlans.flatMap((plan) => plan.chapterNums);
  const targetTotalChapters = Math.max(chapterCount, ...plannedNums, 0);
  const projectId = `P-ani-${(textOf(state.novelId) || contentHash(textOf(state.title) || dir)).replace(/[^a-zA-Z0-9-]/g, "").slice(0, 40)}`;
  const project = {
    id: projectId,
    channel,
    mode,
    title: textOf(state.title) || "未命名作品",
    synopsis,
    benchmarks: "",
    ideation: "",
    settings,
    outline,
    storyMemory,
    memo,
    characters,
    foreshadows,
    chapters: chapters.map(({ num, title, beat, content }) => ({ num, title, beat, content })),
    volNumReset: "continuous",
    targetTotalChapters,
    ...(volumePlans.length ? { customCfg: { volCount: Math.max(1, Math.min(60, volumePlans.length)) } } : {}),
  };
  const backup = { format: LAOBAI_PROJECT_FORMAT, version: 1, exportedAt: Date.now(), project, history: [] };
  validateLaobaiBackup(backup);

  const safeTitle = sanitizeFileSegment(project.title, "未命名作品");
  const outPath = outOption
    ? path.resolve(outOption)
    : path.join(dir, layout.exportsDir, `${safeTitle}_工程备份.json`);
  if (path.extname(outPath).toLowerCase() !== ".json") throw new CliError("INVALID_ARGS", "--out 必须指向 .json 文件");
  const serialized = JSON.stringify(backup);
  const bytes = Buffer.byteLength(serialized, "utf8");
  if (bytes > LAOBAI_WEBSITE_IMPORT_LIMIT_BYTES) {
    throw new CliError("EXPORT_TOO_LARGE", `工程备份为 ${(bytes / 1024 / 1024).toFixed(1)} MB，超过网站单个导入文件 20MB 上限；未写出文件。`);
  }
  if (bytes > LAOBAI_WEBSITE_CLOUD_HINT_BYTES) {
    warnings.push(`工程备份为 ${(bytes / 1024 / 1024).toFixed(1)} MB，超过网站提示的约 8MB 单书云同步规模；本机导入可用，云同步可能受限。`);
  }
  await atomicWrite(outPath, serialized);
  return {
    ok: true,
    exportPath: outPath,
    format: LAOBAI_PROJECT_FORMAT,
    version: 1,
    bytes,
    title: project.title,
    channel,
    mode,
    chapterCount: chapters.length,
    characterCount: characters.length,
    foreshadowCount: foreshadows.length,
    volumeCount: volumePlans.length,
    warnings,
  };
}
