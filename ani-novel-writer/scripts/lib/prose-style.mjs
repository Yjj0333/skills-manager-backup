// Prose overlap guard & calibrated anti-AI-slop style diagnostics.

import { normalizedProse, stripFrontmatter } from "./common.mjs";
import {
  CHAPTER_LENGTH,
  DASH_LIMIT,
  FORBIDDEN_ENDING_MARKERS,
  HIGH_SENSITIVE_WORDS,
  NAME_REPEAT,
  PLATFORM_RULES_VERSION,
  WORKPLACE_RULES,
} from "./platform-rules.mjs";

export { HIGH_SENSITIVE_WORDS, PLATFORM_RULES_VERSION };

// High-specificity template phrases: one hit is enough to flag.
// 2026-12 职场类专项升级：新增禁用词（宛如/刹那间/眼底/声线/锋芒/唇角微扬/赫然/棋逢对手）。
export const STRONG_CLICHES = [
  "嘴角勾起一抹弧度",
  "嘴角勾起",
  "唇角微扬",
  "眼中闪过一丝",
  "眸中闪过一丝",
  "眼底",
  "声线",
  "锋芒",
  "刹那间",
  "棋逢对手",
  "赫然",
  "宛如",
  "空气仿佛凝固",
  "时间仿佛静止",
  "心中涌起一股",
  "内心泛起一阵",
  "感到一阵莫名的",
  "一阵莫名的",
  "难以言喻的",
  "说不出的感觉",
  "宛若实质",
];

// Common words that become AI tells only when stacked: governed by a per-chapter budget.
// Note: "仿佛" is a simile marker and is counted only in the simile-density check, never here.
export const WEAK_CLICHES = [
  "不由自主地",
  "深吸一口气",
  "不由得",
  "似乎",
  "不禁",
  "缓缓",
  "微微",
];

// Backward-compatible combined list (strong + weak, without double-counted "仿佛").
export const AI_CLICHES = [...STRONG_CLICHES, ...WEAK_CLICHES];

const ENDING_PREACHY_PHRASES = [
  "命运的齿轮",
  "这或许就是",
  "也许这就是",
  "或许这就是",
  "原来这就是",
  "人生不过如此",
  "终究会明白",
  "终于懂得",
  "这就是成长",
  "人生就是这样",
  "他终于明白",
  "她终于明白",
  "我终于明白",
  "他终于懂得",
  "她终于懂得",
  "他这才明白",
  "她这才明白",
  "命运早已",
];

const DIALOGUE_TAGS = [
  "轻声解释道",
  "平静地说道",
  "淡淡说道",
  "轻声说道",
  "低声说道",
  "冷冷说道",
  "冷冷道",
  "淡淡道",
  "缓缓说道",
  "补充道",
  "解释道",
];

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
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

function scanMaskedPhrases(text, phrases, sampleLimit = 15) {
  const sorted = [...new Set(phrases.map((p) => String(p ?? "").trim()).filter(Boolean))]
    .sort((a, b) => b.length - a.length);
  const counts = {};
  const snippets = [];
  let masked = text;
  for (const phrase of sorted) {
    const re = new RegExp(escapeRegex(phrase), "g");
    let count = 0;
    masked = masked.replace(re, (match, offset) => {
      count += 1;
      if (snippets.length < sampleLimit) {
        const start = Math.max(0, offset - 10);
        const end = Math.min(text.length, offset + match.length + 12);
        snippets.push({ phrase, excerpt: text.slice(start, end).replace(/\s+/g, " ") });
      }
      return "□".repeat(match.length);
    });
    if (count > 0) counts[phrase] = count;
  }
  const hits = Object.values(counts).reduce((a, b) => a + b, 0);
  return { hits, counts, snippets };
}

// 句式红线：全部禁用（0 处），覆盖「不是……而是」「不是……，是」「并非……而是」。
const NOT_BUT_ALLOWED = 0;
const BANNED_SENTENCE_PATTERNS = [
  /不是[^。！？\n]{1,30}?而是/g,
  /不是[^。！？\n]{1,30}?，是/g,
  /并非[^。！？\n]{1,30}?而是/g,
];

// 统一阈值来自 platform-rules.mjs（单一事实源）。
const DASH_LIMIT_PER_CHAPTER = DASH_LIMIT.perChapter;
const BOOK_DASH_LIMIT = DASH_LIMIT.book;
const WORKPLACE_DIALOGUE_RATIO = WORKPLACE_RULES.dialogueRatio;
const PARAGRAPH_TARGET_MIN = WORKPLACE_RULES.paragraphTargetMin;
const PARAGRAPH_TARGET_MAX = WORKPLACE_RULES.paragraphTargetMax;
const PARAGRAPH_HARD_MAX = WORKPLACE_RULES.paragraphHardMax;
const OPENING_WINDOW_CHARS = WORKPLACE_RULES.openingWindowChars;

// 对话段识别：中文弯引号 + 日式角引号 + ASCII 直引号，全部兼容。
const DIALOGUE_SEGMENT_RE = /“[^”]*”|「[^」]*」|『[^』]*』|"[^"\n]*"/g;

function dialogueCharsIn(text) {
  const segments = String(text ?? "").match(DIALOGUE_SEGMENT_RE) ?? [];
  return segments.reduce((sum, seg) => sum + Math.max(0, seg.replace(/\s+/g, "").length - 2), 0);
}

// 假大结局启发式：只做告警提示，最终仍由 Critic 举证判断。
const FAKE_ENDING_PATTERNS = [
  { label: "梦境收束", re: /原来(?:这)?(?:一切)?(?:都)?是(?:一场)?梦|梦醒(?:之后|时)|从梦中醒来|醒来(?:后)?发现(?:自己)?躺在/ },
  { label: "失忆收束", re: /失忆|选择性遗忘|不记得(?:以前|过去)?的一切/ },
  { label: "绝症/车祸收束", re: /(?:医生|大夫)(?:说|诊断).{0,8}(?:只剩|活不过|晚期|没多少时间)|突然(?:晕倒|昏倒)|车祸/ },
  { label: "一句话误会解开", re: /原来(?:这)?(?:只)?是一场误会|一句误会|误会解开了/ },
];

// 开局冲突启发式：前 300 字内出现对白或冲突动作/情绪信号。
const OPENING_CUE_RE = /[“"「『]|为什么|凭什么|滚|辞|裁|开除|分手|离婚|吵|摔|骂|拒绝|不可能|别|笑|走人|离开|丢|难堪|羞辱|打脸|签字|出去/;

// 专名复读检测：按名称表统计每千字密度、同段次数与连续含名段落。
export function analyzeNameRepetition(body, names, charCount, options = {}) {
  const list = [...new Set((names ?? []).map((n) => String(n ?? "").trim()).filter((n) => Array.from(n).length >= 2))];
  const maxPer1k = options.maxPer1k ?? NAME_REPEAT.maxPer1k;
  const maxInParagraph = options.maxInParagraph ?? NAME_REPEAT.maxInParagraph;
  const maxConsecutive = options.maxConsecutiveParagraphs ?? NAME_REPEAT.maxConsecutiveParagraphs;
  const paragraphs = String(body ?? "").split(/\r?\n+/).map((p) => p.trim()).filter(Boolean);
  const stats = {};
  const warnings = [];
  for (const name of list) {
    let count = 0;
    let from = 0;
    while (true) {
      const idx = body.indexOf(name, from);
      if (idx === -1) break;
      count += 1;
      from = idx + name.length;
    }
    if (count === 0) continue;
    const per1k = charCount > 0 ? Number(((count / charCount) * 1000).toFixed(2)) : 0;
    let maxInOne = 0;
    let run = 0;
    let maxRun = 0;
    for (const p of paragraphs) {
      let pc = 0;
      let pf = 0;
      while (true) {
        const idx = p.indexOf(name, pf);
        if (idx === -1) break;
        pc += 1;
        pf = idx + name.length;
      }
      if (pc > maxInOne) maxInOne = pc;
      if (pc > 0) {
        run += 1;
        if (run > maxRun) maxRun = run;
      } else {
        run = 0;
      }
    }
    const reasons = [];
    // 短文本（<500 字）不按每千字密度判定，避免片段测试/摘录误报。
    if (charCount >= 500 && per1k > maxPer1k) reasons.push(`${per1k}/千字超出 ${maxPer1k}/千字`);
    if (maxInOne >= maxInParagraph) reasons.push(`同一段出现 ${maxInOne} 次`);
    if (maxRun >= maxConsecutive) reasons.push(`连续 ${maxRun} 段点名`);
    stats[name] = { count, per1k, maxInParagraph: maxInOne, maxConsecutiveParagraphs: maxRun };
    if (reasons.length > 0) {
      warnings.push(`专名“${name}”复读（${reasons.join("、")}）：自然切换“她/他”与动作指代，不要每句/每段点名。`);
    }
  }
  return { names: list, stats, warnings };
}

export function analyzeProseStyle(text, maxSimilesPer1k = 3, extraCliches = [], options = {}) {
  const rawBody = stripFrontmatter(text);
  const headingMatch = rawBody.match(/^#{1,6}\s+([^\r\n]+)\r?\n?/);
  const heading = headingMatch?.[1]?.trim() ?? "";
  const body = (headingMatch ? rawBody.slice(headingMatch[0].length) : rawBody).trim();
  const compact = body.replace(/\s+/g, "");
  const charCount = compact.length;
  const workplace = Boolean(options.workplace);
  const finalChapter = options.finalChapter === true ? true : options.finalChapter === false ? false : undefined;
  const effectiveTitle = typeof options.title === "string" && options.title.trim() ? options.title.trim() : heading;

  // Hard rule 1a: high-specificity cliché templates (any hit flags).
  const extra = Array.isArray(extraCliches) ? extraCliches : [];
  const strongScan = scanMaskedPhrases(body, [...STRONG_CLICHES, ...extra], 15);

  // Hard rule 1a-2: high-sensitivity insults / vulgar / platform-risk words (zero tolerance).
  const sensitiveScan = scanMaskedPhrases(body, HIGH_SENSITIVE_WORDS, 10);

  // Hard rule 1b: weak template words, governed by budget: max(2, floor(chars / 1000)).
  const weakScan = scanMaskedPhrases(body, WEAK_CLICHES, 15);
  const weakBudget = Math.max(2, Math.floor(charCount / 1000));
  const weakOver = Math.max(0, weakScan.hits - weakBudget);

  const clicheCounts = { ...strongScan.counts, ...weakScan.counts };
  const clicheHits = strongScan.hits + weakScan.hits;
  const clicheSnippets = [...strongScan.snippets, ...weakScan.snippets].slice(0, 15);

  // Hard rule 2: banned sentence patterns (0 allowed): 不是……而是 / 不是……，是 / 并非……而是.
  const notButMatches = [];
  for (const pattern of BANNED_SENTENCE_PATTERNS) {
    for (const match of body.matchAll(pattern)) notButMatches.push(match[0]);
  }
  const notButOver = Math.max(0, notButMatches.length - NOT_BUT_ALLOWED);

  // Hard rule 3: simile density. Chapter allowance = max(2, floor(chars / 1000 * maxPer1k)).
  // 注：宛如已升级为禁用套话（见 STRONG_CLICHES），不再计入比喻预算，避免重复扣分。
  const simileMatches = [...body.matchAll(/(?:仿佛|犹如|好似|如同|像[^，。！？\n]{1,12}(?:一样|一般|似的))/g)].map((m) => m[0]);
  const simileCount = simileMatches.length;
  const similesPer1kChars = charCount > 0 ? Number(((simileCount / charCount) * 1000).toFixed(2)) : 0;
  const allowedSimiles = Math.max(2, Math.floor((charCount / 1000) * maxSimilesPer1k));
  const simileOver = Math.max(0, simileCount - allowedSimiles);

  // Hard rule 4: preachy/epiphany ending in the last 2 non-empty paragraphs.
  const paragraphs = body.split(/\r?\n+/).map((p) => p.trim()).filter(Boolean);
  const tailText = paragraphs.slice(-2).join("\n");
  const endingScan = scanMaskedPhrases(tailText, ENDING_PREACHY_PHRASES, 10);

  // Hard rule 5: dashes. Single chapter default 0; covers ——, single — and ― variants.
  // Book-wide cap <= 4 is aggregated by `stats` / `audit-upload` / 05 review.
  const dashMatches = body.match(/[—―]+/g) ?? [];
  const dashHits = dashMatches.length;

  // Hard rule 6: line breaks placed right after a comma / enumeration comma / semicolon.
  const rawLines = body.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const commaBreakLines = rawLines.filter((line) => /[，、；]$/.test(line));

  // Paragraph metrics: target 40-130 chars, hard cap 150; short dialogue lines are exempt.
  const longParagraphs = [];
  const overTargetParagraphs = [];
  const narrativeShortParagraphs = [];
  paragraphs.forEach((p, idx) => {
    const len = p.replace(/\s+/g, "").length;
    const dChars = dialogueCharsIn(p);
    const dialogueOnly = len > 0 && dChars / len >= 0.6;
    if (len > PARAGRAPH_TARGET_MAX) overTargetParagraphs.push({ paragraphIndex: idx + 1, chars: len, preview: p.slice(0, 40) });
    if (len > PARAGRAPH_HARD_MAX) longParagraphs.push({ paragraphIndex: idx + 1, chars: len, preview: p.slice(0, 40) });
    if (workplace && !dialogueOnly && len < PARAGRAPH_TARGET_MIN) {
      narrativeShortParagraphs.push({ paragraphIndex: idx + 1, chars: len, preview: p.slice(0, 40) });
    }
  });

  // Advisory: meaningless fragment lines (>=3 consecutive short non-dialogue paragraphs).
  let fragmentRun = 0;
  let fragmentMaxRun = 0;
  for (const p of paragraphs) {
    const len = p.replace(/\s+/g, "").length;
    const hasDialogue = /[“"「『]/.test(p);
    if (!hasDialogue && len <= 18) {
      fragmentRun += 1;
      fragmentMaxRun = Math.max(fragmentMaxRun, fragmentRun);
    } else {
      fragmentRun = 0;
    }
  }

  // Dialogue share: quoted speech chars / total body chars (workplace target >= 50%).
  // Handles Chinese quotes, corner brackets and ASCII straight quotes.
  const dialogueChars = dialogueCharsIn(body);
  const dialogueRatio = charCount > 0 ? Number((dialogueChars / charCount).toFixed(3)) : 0;

  // Name repetition (optional): driven by character/place list.
  const nameResult = analyzeNameRepetition(body, options.names ?? [], charCount, options.nameRepeat ?? {});

  // Heuristic hints: forbidden ending marker & fake-ending patterns.
  const endingMarkerInTitle = FORBIDDEN_ENDING_MARKERS.some((marker) => effectiveTitle.includes(marker));
  const tailCompact = paragraphs.slice(-2).join("\n");
  const fakeEndingHits = FAKE_ENDING_PATTERNS.filter((p) => p.re.test(tailCompact)).map((p) => p.label);

  // Advisory 1: filler dialogue tags (report counts; advise when >= 4).
  const tagScan = scanMaskedPhrases(body, DIALOGUE_TAGS, 10);

  const warnings = [];
  if (strongScan.hits > 0) {
    warnings.push(`检测到 ${strongScan.hits} 处禁用 AI 套话/模板词（${Object.entries(strongScan.counts).map(([k, v]) => `${k}×${v}`).join("、")}），出现即改，改用具体动作与白描。`);
  }
  if (sensitiveScan.hits > 0) {
    warnings.push(`检测到 ${sensitiveScan.hits} 处高敏辱骂/低俗/签约雷词（${Object.entries(sensitiveScan.counts).map(([k, v]) => `${k}×${v}`).join("、")}），彻底禁用，改用事实反讽（用可核实的事实、数字或动作打脸）。`);
  }
  if (weakScan.hits > weakBudget) {
    warnings.push(`常用弱模板词共 ${weakScan.hits} 处，超出全章预算 ${weakBudget} 处（${Object.entries(weakScan.counts).map(([k, v]) => `${k}×${v}`).join("、")}）；保留单次自然用法，替换重复或连段处。`);
  }
  if (notButMatches.length > NOT_BUT_ALLOWED) {
    warnings.push(`检测到 ${notButMatches.length} 处禁用句式（“不是……而是 / 不是……，是 / 并非……而是”，允许 ${NOT_BUT_ALLOWED} 处），全部改为直接陈述或不对称转折。`);
  }
  if (simileCount > allowedSimiles) {
    warnings.push(`比喻/比拟共 ${simileCount} 处（约 ${similesPer1kChars}/千字），超过全章允许上限 ${allowedSimiles} 处（${maxSimilesPer1k}/千字，短章保底 2 处），优先改用白描与精准动词。`);
  }
  if (endingScan.hits > 0) {
    warnings.push(`结尾出现 ${endingScan.hits} 处哲理/顿悟拔高句（${Object.keys(endingScan.counts).join("、")}），改用具体事件钩子收束（确属人物台词可按规则登记 1 处例外）。`);
  }
  if (dashHits > DASH_LIMIT_PER_CHAPTER) {
    warnings.push(`检测到 ${dashHits} 处破折号（—— / — / ―），单章默认 ${DASH_LIMIT_PER_CHAPTER} 处（全书累计须压在 ≤${BOOK_DASH_LIMIT} 处红线内）；改为句号、逗号或拆句。`);
  }
  if (endingMarkerInTitle && finalChapter !== true) {
    warnings.push(`章节标题含大结局标记（${FORBIDDEN_ENDING_MARKERS.filter((m) => effectiveTitle.includes(m)).join("、")}）：非全书终章禁用；确为全书终章请显式声明 --final。`);
  }
  for (const msg of nameResult.warnings) warnings.push(msg);
  if (commaBreakLines.length > 0) {
    warnings.push(`发现 ${commaBreakLines.length} 行以逗号/顿号/分号结尾的硬换行（逗号处乱换行），须合并为完整句子后再分段。`);
  }
  if (longParagraphs.length > 0) {
    warnings.push(`发现 ${longParagraphs.length} 个超过 150 字的长段落（${longParagraphs.slice(0, 5).map((p) => `第${p.paragraphIndex}段 ${p.chars}字`).join("、")}）；每段严格控制在 40–130 字（绝不超 150 字），按动作或说话人拆段。`);
  }
  if (workplace && dialogueRatio < WORKPLACE_DIALOGUE_RATIO) {
    warnings.push(`职场类对话占比仅 ${Math.round(dialogueRatio * 100)}%（硬要求 ≥${Math.round(WORKPLACE_DIALOGUE_RATIO * 100)}%）：用短句打断、反问和生活动作推进对话，压缩独白、说明与硬核术语。`);
  }

  const advisories = [];
  if (tagScan.hits >= 4) {
    advisories.push(`注水对话标签偏多（共 ${tagScan.hits} 处：${Object.entries(tagScan.counts).map(([k, v]) => `${k}×${v}`).join("、")}），建议改用动作或停顿切入对白。`);
  }
  if (overTargetParagraphs.length > 0) {
    advisories.push(`发现 ${overTargetParagraphs.length} 个超过 130 字（目标 40–130 字）的偏长段落（${overTargetParagraphs.slice(0, 5).map((p) => `第${p.paragraphIndex}段 ${p.chars}字`).join("、")}），建议压缩或拆段（>150 字会触发硬告警）。`);
  }
  if (fragmentMaxRun >= 3) {
    advisories.push(`存在连续 ${fragmentMaxRun} 段 ≤18 字的非对白短句分行，疑似无意义碎片单句分行，合并为自然段。`);
  }
  if (workplace && narrativeShortParagraphs.length > 0) {
    advisories.push(`职场类有 ${narrativeShortParagraphs.length} 个不足 40 字的非对白叙述段（${narrativeShortParagraphs.slice(0, 5).map((p) => `第${p.paragraphIndex}段 ${p.chars}字`).join("、")}），目标 40–130 字；独立对白短句不受 40 字下限约束。`);
  }
  if (fakeEndingHits.length > 0) {
    advisories.push(`结尾疑似假大结局套路（${fakeEndingHits.join("、")}）：终章也必须用真实事件分出胜负、回收主线，禁止梦境/失忆/绝症/车祸/一句话误会收场（启发式提示，需 Critic 复核）。`);
  }
  if (workplace && options.chapter === 1 && !OPENING_CUE_RE.test(compact.slice(0, OPENING_WINDOW_CHARS))) {
    advisories.push(`职场类前 ${OPENING_WINDOW_CHARS} 字未见对白或冲突信号（启发式）：开篇先抛生活化场景中的身份落差/反差冲突，不要先铺公司架构与履历。`);
  }

  const lengthHint = charCount < 1500 ? "short" : charCount <= 3500 ? "in_range" : "long";
  const lengthStatus = charCount < CHAPTER_LENGTH.hardMin
    ? "too_short"
    : charCount < CHAPTER_LENGTH.targetMin
      ? "below_target"
      : charCount > CHAPTER_LENGTH.hardMax
        ? "too_long"
        : "ok";
  return {
    ok: true,
    passed: warnings.length === 0,
    platformRulesVersion: PLATFORM_RULES_VERSION,
    charCount,
    lengthHint,
    lengthStatus,
    chapterLength: CHAPTER_LENGTH,
    workplace,
    clicheHits,
    strongClicheHits: strongScan.hits,
    sensitiveHits: sensitiveScan.hits,
    sensitiveCounts: sensitiveScan.counts,
    weakClicheHits: weakScan.hits,
    weakClicheBudget: weakBudget,
    weakClicheOverBudget: weakOver,
    clicheCounts,
    notButHits: notButMatches.length,
    notButOverLimit: notButOver,
    simileCount,
    similesPer1kChars,
    maxSimilesPer1k,
    allowedSimiles,
    simileOverLimit: simileOver,
    endingPreachyHits: endingScan.hits,
    endingPreachyCounts: endingScan.counts,
    endingMarkerInTitle,
    fakeEndingHints: fakeEndingHits,
    dashHits,
    dashLimitPerChapter: DASH_LIMIT_PER_CHAPTER,
    bookDashLimit: BOOK_DASH_LIMIT,
    dashSamples: dashMatches.slice(0, 10),
    commaBreakCount: commaBreakLines.length,
    dialogueChars,
    dialogueRatio,
    nameStats: nameResult.stats,
    nameRepeatWarnings: nameResult.warnings,
    dialogueTagHits: tagScan.hits,
    dialogueTagCounts: tagScan.counts,
    longParagraphCount: longParagraphs.length,
    overTargetParagraphCount: overTargetParagraphs.length,
    fragmentLineCount: fragmentMaxRun >= 3 ? fragmentMaxRun : 0,
    warnings,
    advisories,
    samples: {
      cliches: clicheSnippets,
      sensitive: sensitiveScan.snippets,
      notBut: notButMatches.slice(0, 10),
      similes: simileMatches.slice(0, 10),
      endingPreachy: endingScan.snippets,
      dialogueTags: tagScan.snippets,
      longParagraphs: longParagraphs.slice(0, 5),
      commaBreakLines: commaBreakLines.slice(0, 10),
    },
  };
}
