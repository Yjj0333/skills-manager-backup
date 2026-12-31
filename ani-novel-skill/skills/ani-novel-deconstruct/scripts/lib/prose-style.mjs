// Prose overlap guard & calibrated anti-AI-slop style diagnostics.

import { normalizedProse, stripFrontmatter } from "./common.mjs";
import { findDialogueAttributionHints } from "./dialogue-attribution.mjs";
import { analyzeCooccurrenceRules, validateCustomStyleRules } from "./custom-style-rules.mjs";
import {
  CHAPTER_LENGTH,
  DASH_LIMIT,
  DIALOGUE_CONFLICT_INSULTS,
  DIALOGUE_INSULT_BUDGET,
  DIALOGUE_RHYTHM,
  FORBIDDEN_ENDING_MARKERS,
  HIGH_SENSITIVE_WORDS,
  STRICT_SENSITIVE_WORDS,
  FANQIE_TITLE,
  NAME_REPEAT,
  PLATFORM_RULES_VERSION,
  TITLE_STYLE_RULES,
  WORKPLACE_RULES,
} from "./platform-rules.mjs";

export { HIGH_SENSITIVE_WORDS, PLATFORM_RULES_VERSION };

// High-specificity template phrases: one hit is enough to flag.
// 高辨识度模板词，出现即改。女频常见正常词保留在 WEAK_CLICHES，按全章预算控制。
export const STRONG_CLICHES = [
  "嘴角勾起一抹弧度",
  "嘴角勾起",
  "唇角微扬",
  "眼中闪过一丝",
  "眸中闪过一丝",
  "刹那间",
  "棋逢对手",
  "空气仿佛凝固",
  "时间仿佛静止",
  "心中涌起一股",
  "内心泛起一阵",
  "感到一阵莫名的",
  "一阵莫名的",
  "难以言喻的",
  "说不出的感觉",
  "宛若实质",
  "嗓音低沉磁哑",
  "低沉而富有磁性",
  "周身气压骤降",
  "气压骤降",
  "心跳漏了一拍",
  "仿佛要把人吸进去",
  "带着几分玩味",
  "眼底闪过一丝",
  "眸底闪过一丝",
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
  "眼底",
  "声线",
  "宛如",
  "锋芒",
  "赫然",
  "喉结滚动",
  "眸色深沉",
  "眸色微暗",
  "呼吸一滞",
  "指尖微颤",
  "似笑非笑",
  "眼尾泛红",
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
const OVER_TARGET_PARAGRAPH_MAX = WORKPLACE_RULES.overTargetParagraphMaxPerChapter;
const OPENING_WINDOW_CHARS = WORKPLACE_RULES.openingWindowChars;

// 对话段识别：中文弯引号 + 日式角引号 + ASCII 直引号，全部兼容。
const DIALOGUE_SEGMENT_RE = /“[^”]*”|「[^」]*」|『[^』]*』|"[^"\n]*"/g;

function dialogueCharsIn(text) {
  const segments = String(text ?? "").match(DIALOGUE_SEGMENT_RE) ?? [];
  return segments.reduce((sum, seg) => sum + Math.max(0, seg.replace(/\s+/g, "").length - 2), 0);
}

function quoteInner(segment) {
  return String(segment ?? "").replace(/^[“「『"]|[”」』"]$/g, "");
}

function compactChars(value) {
  return Array.from(String(value ?? "").replace(/\s+/g, "")).length;
}

/**
 * Determine real speech segments without counting short inline quoted terms
 * such as “白月光” or “班味”. The paragraph context is intentionally part of
 * the decision so a short standalone reply still counts as a turn.
 */
export function extractDialogueSegments(text, options = {}) {
  const minRealSpeechChars = Number(options.minRealSpeechChars ?? DIALOGUE_RHYTHM.minRealSpeechChars);
  const paragraphs = String(text ?? "").split(/\r?\n+/).map((p) => p.trim()).filter(Boolean);
  const result = [];
  let offset = 0;
  for (let paragraphIndex = 0; paragraphIndex < paragraphs.length; paragraphIndex += 1) {
    const paragraph = paragraphs[paragraphIndex];
    const paragraphStart = String(text ?? "").indexOf(paragraph, offset);
    offset = paragraphStart >= 0 ? paragraphStart + paragraph.length : offset;
    const startsWithQuote = /^[“「『"]/.test(paragraph);
    DIALOGUE_SEGMENT_RE.lastIndex = 0;
    let match;
    while ((match = DIALOGUE_SEGMENT_RE.exec(paragraph)) !== null) {
      const segment = match[0];
      const inner = quoteInner(segment);
      const innerChars = compactChars(inner);
      const before = paragraph.slice(0, match.index);
      const after = paragraph.slice(match.index + segment.length);
      const hasSpokenChar = /[\p{L}\p{N}]/u.test(inner);
      const hasSpeechPunctuation = /[。！？…，、；：,.!?;:]/.test(inner);
      const hasTerminalOrClausePunct = /[。！？…，,.!?]/.test(inner);
      const startsAtParagraph = match.index === 0;
      const isQuoteOnlyParagraph = startsAtParagraph && after.trim() === "";
      const precededByPunct = /[：:，,；;。！？!?]\s*$/.test(before);
      const precededByQuote = /[”」』"]\s*[，,。！？!?\s]*$/.test(before);
      const precededBySpeechColon = /(?:说|问|答|骂|喊|道|回|吼|叫|应|低声|冷声|轻声|笑着|开口)[：:]\s*$/.test(before);
      const followedBySpeechVerb = /^\s*(?:说|问|答|骂|喊|低声|冷声|笑着|开口)/.test(after);
      const hasDialogueContext = startsWithQuote || precededByPunct || followedBySpeechVerb;
      const standardRealSpeech = innerChars >= minRealSpeechChars && (hasSpeechPunctuation || hasDialogueContext);
      const shortRealSpeech = innerChars > 0
        && innerChars < minRealSpeechChars
        && hasSpokenChar
        && (
          (hasTerminalOrClausePunct && (startsAtParagraph || precededByPunct || precededByQuote || followedBySpeechVerb))
          || isQuoteOnlyParagraph
          || (precededBySpeechColon && /^[。！？!?\s]*$/.test(after))
        );
      const real = standardRealSpeech || shortRealSpeech;
      if (real) {
        result.push({
          segment,
          inner,
          innerChars,
          paragraphIndex: paragraphIndex + 1,
          paragraph,
          paragraphStart,
          start: paragraphStart + match.index,
          end: paragraphStart + match.index + segment.length,
          startsWithQuote,
        });
      }
    }
  }
  return result;
}

function analyzeSameParagraphDialogue(paragraphs, speechByParagraph) {
  const hardViolations = [];
  const advisories = [];
  let checkedParagraphCount = 0;
  let maxSpeechCount = 0;

  for (const [paragraphIndex, speeches] of speechByParagraph.entries()) {
    if (speeches.length < 2) continue;
    checkedParagraphCount += 1;
    maxSpeechCount = Math.max(maxSpeechCount, speeches.length);
    const paragraph = paragraphs[paragraphIndex - 1] ?? speeches[0].paragraph;
    const reasons = [];

    for (let index = 0; index < speeches.length - 1; index += 1) {
      const first = speeches[index];
      const second = speeches[index + 1];
      const middle = paragraph.slice(first.end - first.paragraphStart, second.start - first.paragraphStart);
      const middleNarration = middle.replace(/[\s\p{P}]/gu, "");
      const narrationChars = Array.from(middleNarration).length;
      const explicitTurnSignal = /回道|回答|答道|反问|打断|插话|插嘴|接话|接道|反驳|回呛|追问|闻言|对方/u.test(middle);
      const firstSpeechEnds = /[。！？…]$/u.test(first.inner.trim());

      if (/^[\s\p{P}]*$/u.test(middle)) reasons.push("相邻双引号发言之间没有叙述");
      if (firstSpeechEnds && explicitTurnSignal) reasons.push("完整发言后出现明确换人或应答信号");
      if (firstSpeechEnds && narrationChars > DIALOGUE_RHYTHM.sameParagraphMiddleNarrationAdvisoryChars && !explicitTurnSignal) {
        advisories.push({ paragraphIndex, speechCount: speeches.length, quote: paragraph, middleQuote: middle });
      }
    }

    if (speeches.length >= DIALOGUE_RHYTHM.maxSameParagraphSpeechesHard) {
      reasons.push("同段真实发言达到 " + speeches.length + " 组");
    }
    if (reasons.length > 0) {
      hardViolations.push({ paragraphIndex, speechCount: speeches.length, quote: paragraph, reasons: [...new Set(reasons)] });
    }
  }

  const hardParagraphs = new Set(hardViolations.map((item) => item.paragraphIndex));
  const cleanAdvisories = advisories.filter((item) => !hardParagraphs.has(item.paragraphIndex));
  return {
    checkedParagraphCount,
    maxSpeechCount,
    hardViolationCount: hardViolations.length,
    advisoryCount: cleanAdvisories.length,
    hardViolations,
    advisories: cleanAdvisories,
  };
}

export function analyzeDialogueRhythm(paragraphsOrText, options = {}) {
  const text = Array.isArray(paragraphsOrText) ? paragraphsOrText.join("\n") : String(paragraphsOrText ?? "");
  const paragraphs = text.split(/\r?\n+/).map((p) => p.trim()).filter(Boolean);
  const segments = extractDialogueSegments(text, options);
  const byParagraph = new Map();
  for (const segment of segments) {
    if (!byParagraph.has(segment.paragraphIndex)) byParagraph.set(segment.paragraphIndex, []);
    byParagraph.get(segment.paragraphIndex).push(segment);
  }
  const sameParagraphDialogue = analyzeSameParagraphDialogue(paragraphs, byParagraph);
  const dialogueParagraphs = [];
  const bareParagraphs = [];
  const longSpeeches = [];
  for (const [paragraphIndex, speech] of byParagraph.entries()) {
    const paragraph = paragraphs[paragraphIndex - 1] ?? speech[0].paragraph;
    const dialogueChars = speech.reduce((sum, item) => sum + item.innerChars, 0);
    const paragraphChars = compactChars(paragraph);
    const quotedChars = compactChars(speech.map((item) => item.segment).join(""));
    const narrativeChars = Math.max(0, paragraphChars - quotedChars);
    const bare = paragraphChars > 0 && (quotedChars / paragraphChars >= 0.85 || narrativeChars <= 6);
    dialogueParagraphs.push(paragraphIndex);
    if (bare) bareParagraphs.push({ paragraphIndex, quote: paragraph.slice(0, 100), paragraph });
    for (const item of speech) {
      if (item.innerChars > DIALOGUE_RHYTHM.singleSpeechAdvisoryMaxChars) {
        longSpeeches.push({ paragraphIndex, chars: item.innerChars, quote: item.inner.slice(0, 160), hard: item.innerChars > DIALOGUE_RHYTHM.singleSpeechHardMaxChars });
      }
    }
  }
  let maxConsecutiveBareDialogue = 0;
  let current = 0;
  const bareSet = new Set(bareParagraphs.map((x) => x.paragraphIndex));
  paragraphs.forEach((_, index) => {
    if (bareSet.has(index + 1)) {
      current += 1;
      maxConsecutiveBareDialogue = Math.max(maxConsecutiveBareDialogue, current);
    } else current = 0;
  });
  return {
    dialogueParagraphCount: dialogueParagraphs.length,
    dialogueTurns: Math.floor(dialogueParagraphs.length / 2),
    dialogueParagraphs,
    maxConsecutiveBareDialogue,
    bareDialogueParagraphs: bareParagraphs,
    longSpeechCount: longSpeeches.length,
    longSpeeches,
    dialogueSegments: segments,
    sameParagraphDialogue,
    dialogueAttributionHints: findDialogueAttributionHints(paragraphs, byParagraph, options.names),
  };
}

export function analyzeChapterTitle(title) {
  const raw = String(title ?? "").trim();
  if (!raw) return { checked: false, title: "", pureTitle: "", titleChars: 0, warnings: [], advisories: [], repairInstructions: [] };
  const pureTitle = raw
    .replace(/^#{1,6}\s*/, "")
    .replace(/^第\s*\d+\s*章\s*/u, "")
    .trim();
  const titleChars = Array.from(pureTitle).length;
  const warnings = [];
  const advisories = [];
  const repairInstructions = [];
  const addRepair = (severity, rule, problem, fixDirection) => repairInstructions.push({ severity, rule, quote: pureTitle, problem, fixDirection });
  if (titleChars < FANQIE_TITLE.min || titleChars > FANQIE_TITLE.hardMax) {
    warnings.push(`章节短标题 ${titleChars} 字，必须控制在 ${FANQIE_TITLE.min}–${FANQIE_TITLE.hardMax} 字（目标 ${FANQIE_TITLE.targetMin}–${FANQIE_TITLE.targetMax} 字）：${pureTitle}`);
    addRepair("high", "章节短标题字数", `标题 ${titleChars} 字，超出硬区间`, `改成 4–10 字的单一事件、动作、意象或短台词，不能超过 ${FANQIE_TITLE.hardMax} 字。`);
  }
  const parts = pureTitle.split(TITLE_STYLE_RULES.separators).map((x) => x.trim()).filter(Boolean);
  if (parts.length >= 2) {
    warnings.push(`章节短标题含分隔符双半句/拼接结构：${pureTitle}`);
    addRepair("high", "双半句/对称拼接标题", `标题被分隔为 ${parts.length} 段`, "删掉逗号、冒号、空格等切分，改为单一事件、单一动作或单一意象的短标题。");
  }
  const symmetry = TITLE_STYLE_RULES.symmetryPatterns.find((pattern) => pattern.test(pureTitle));
  if (symmetry) {
    warnings.push(`章节短标题命中对称/排比结构：${pureTitle}`);
    addRepair("high", "对称/排比标题", "标题存在工整对仗或排比", "改为不对称的单一冲突、动作或意象，避免章回体与长句剧透。");
  }
  const chapterStyle = TITLE_STYLE_RULES.chapterStylePatterns.find((pattern) => pattern.test(pureTitle));
  if (chapterStyle) {
    warnings.push(`章节短标题命中章回体结构：${pureTitle}`);
    addRepair("high", "章回体标题", "标题带有回/节/篇/卷等章回体标记", "删掉章回体序号或篇章标记，改成 4–10 字的单一事件、动作或意象短标题。");
  }
  if (titleChars >= 11 && titleChars <= FANQIE_TITLE.hardMax) advisories.push(`章节短标题 ${titleChars} 字偏长，建议压到 ${FANQIE_TITLE.targetMin}–${FANQIE_TITLE.targetMax} 字。`);
  if (!TITLE_STYLE_RULES.separators.test(pureTitle) && titleChars >= 8 && titleChars <= FANQIE_TITLE.hardMax && titleChars % 4 === 0) {
    advisories.push(`章节短标题无标点但呈现四字+四字工整结构，建议精简为单意象或单动作：${pureTitle}`);
  }
  return { checked: true, title: raw, pureTitle, titleChars, warnings, advisories, repairInstructions };
}

function scanSensitiveByContext(body) {
  // Sensitive-word context must use every quoted segment, including short
  // replies such as “废物”. The rhythm extractor intentionally filters very
  // short inline quotes, but that filter would let a conflict insult bypass
  // the dialogue budget.
  const quotedSegments = [];
  const source = String(body ?? "");
  const paragraphBounds = [];
  for (const match of source.matchAll(/[^\r\n]+/g)) {
    const raw = match[0];
    if (!/\S/u.test(raw)) continue;
    paragraphBounds.push({ start: match.index, end: match.index + raw.length, text: raw });
  }
  const maskedNarration = source.replace(DIALOGUE_SEGMENT_RE, (match, offset) => {
    const bound = paragraphBounds.find((item) => item.start <= offset && offset <= item.end);
    const paragraph = bound?.text ?? "";
    const localIndex = bound ? offset - bound.start : -1;
    const before = localIndex >= 0 ? paragraph.slice(0, localIndex) : "";
    const after = localIndex >= 0 ? paragraph.slice(localIndex + match.length) : "";
    const inner = quoteInner(match);
    const dialogueContext = /^[“「『"]/.test(paragraph.trimStart())
      || /[：:]\s*$/.test(before)
      || /(?:说|问|答|骂|喊|道|回|吼|叫|低声|冷声)\s*$/.test(before)
      || /^\s*(?:说|问|答|骂|喊|低声|冷声|笑着|开口)/.test(after);
    if (dialogueContext) {
      quotedSegments.push(inner);
      return " ".repeat(match.length);
    }
    // Keep inline quoted terms in the narration scan. They are not dialogue
    // context and must respect allowInNarration: false.
    return match;
  });
  const dialogueText = quotedSegments.join("\n");
  const strict = scanMaskedPhrases(body, STRICT_SENSITIVE_WORDS, 10);
  const narrationConflict = scanMaskedPhrases(maskedNarration, DIALOGUE_CONFLICT_INSULTS, 10);
  const dialogueConflict = scanMaskedPhrases(dialogueText, DIALOGUE_CONFLICT_INSULTS, 10);
  const overflow = Math.max(0, dialogueConflict.hits - DIALOGUE_INSULT_BUDGET.maxPerChapterInDialogue);
  const counts = { ...strict.counts, ...narrationConflict.counts };
  for (const [phrase, count] of Object.entries(dialogueConflict.counts)) counts[phrase] = (counts[phrase] ?? 0) + count;
  return {
    strict,
    narrationConflict,
    dialogueConflict,
    overflow,
    hits: strict.hits + narrationConflict.hits + overflow,
    counts,
    snippets: [...strict.snippets, ...narrationConflict.snippets, ...dialogueConflict.snippets].slice(0, 15),
  };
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
      warnings.push(`专名“${name}”复读（${reasons.join("、")}）。先删冗余称名，保留唯一的说话人提示，指向明确时再用代词。`);
    }
  }
  return { names: list, stats, warnings };
}

// Keep the blind reader and the style report on the same 1-based body paragraphs.
function proseParts(text) {
  const rawBody = stripFrontmatter(text);
  const headingMatch = rawBody.match(/^#{1,6}[^\S\r\n]+([^\r\n]+)\r?\n?/)
    ?? rawBody.match(/^(第[^\S\r\n]*\d+[^\S\r\n]*章(?:[^\S\r\n]+[^\r\n]*)?)(?:\r?\n|$)/u);
  const heading = headingMatch?.[1]?.trim() ?? "";
  const body = (headingMatch ? rawBody.slice(headingMatch[0].length) : rawBody).trim();
  return { heading, body };
}

export function readDialoguePrefix(text, paragraphIndex, speechIndex = 1) {
  const { body } = proseParts(text);
  const speech = extractDialogueSegments(body).filter((s) => s.paragraphIndex === paragraphIndex)[speechIndex - 1];
  if (!speech) return null;
  return { paragraphIndex, speechIndex, quote: speech.segment, prefix: body.slice(0, speech.end) };
}

export function analyzeProseStyle(text, maxSimilesPer1k = 3, extraCliches = [], options = {}) {
  const { heading, body } = proseParts(text);
  const compact = body.replace(/\s+/g, "");
  const charCount = compact.length;
  const workplace = Boolean(options.workplace);
  const customRules = validateCustomStyleRules(options.customStyleRules);
  const cooccurrence = analyzeCooccurrenceRules(body, customRules);
  const finalChapter = options.finalChapter === true ? true : options.finalChapter === false ? false : undefined;
  const effectiveTitle = typeof options.title === "string" && options.title.trim() ? options.title.trim() : heading;
  const titleAnalysis = effectiveTitle ? analyzeChapterTitle(effectiveTitle) : analyzeChapterTitle("");

  // Hard rule 1a: high-specificity cliché templates (any hit flags).
  const extra = Array.isArray(extraCliches) ? extraCliches : [];
  const strongScan = scanMaskedPhrases(body, [...STRONG_CLICHES, ...extra], 15);

  // High-sensitivity scan is layered. Strict words are zero-tolerance everywhere.
  // Conflict insults are allowed only inside quoted dialogue, up to the chapter budget.
  const sensitiveScan = scanSensitiveByContext(body);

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

  const dialogueRhythm = analyzeDialogueRhythm(paragraphs, { names: options.characterNames ?? options.names ?? [] });
  const speechParagraphs = new Set(dialogueRhythm.dialogueParagraphs);

  // Paragraph metrics: target 15–45 chars (~1–3 mobile lines); 46–75 chars (~4–5 lines) allowed up to 3/chapter; >75 chars hard cap.
  const longParagraphs = [];
  const overTargetParagraphs = [];
  const narrativeShortParagraphs = [];
  paragraphs.forEach((p, idx) => {
    const len = p.replace(/\s+/g, "").length;
    if (len > PARAGRAPH_TARGET_MAX) overTargetParagraphs.push({ paragraphIndex: idx + 1, chars: len, preview: p.slice(0, 40) });
    if (len > PARAGRAPH_HARD_MAX) longParagraphs.push({ paragraphIndex: idx + 1, chars: len, preview: p.slice(0, 40) });
    if (workplace && !speechParagraphs.has(idx + 1) && len < PARAGRAPH_TARGET_MIN) {
      narrativeShortParagraphs.push({ paragraphIndex: idx + 1, chars: len, preview: p.slice(0, 40) });
    }
  });
  const overTargetParagraphOverLimit = Math.max(0, overTargetParagraphs.length - OVER_TARGET_PARAGRAPH_MAX);

  // Advisory: meaningless fragment lines (>=3 consecutive short non-dialogue paragraphs).
  let fragmentRun = 0;
  let fragmentMaxRun = 0;
  for (const p of paragraphs) {
    const len = p.replace(/\s+/g, "").length;
    const hasDialogue = /[“"「『]/.test(p);
    if (!hasDialogue && len <= 10) {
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
  const dialogueMode = options.dialogueMode === "solo" ? "solo" : "normal";
  const turnHardMin = dialogueMode === "solo"
    ? DIALOGUE_RHYTHM.soloChapterTurnHardMin
    : workplace ? DIALOGUE_RHYTHM.workplaceTurnHardMin : DIALOGUE_RHYTHM.generalTurnHardMin;

  // Name repetition (optional): driven by character/place list.
  const nameResult = analyzeNameRepetition(body, options.names ?? [], charCount, options.nameRepeat ?? {});

  // Heuristic hints: forbidden ending marker & fake-ending patterns.
  const endingMarkerInTitle = FORBIDDEN_ENDING_MARKERS.some((marker) => effectiveTitle.includes(marker));
  const tailCompact = paragraphs.slice(-2).join("\n");
  const fakeEndingHits = FAKE_ENDING_PATTERNS.filter((p) => p.re.test(tailCompact)).map((p) => p.label);

  // Advisory 1: filler dialogue tags (report counts; advise when >= 4).
  const tagScan = scanMaskedPhrases(body, DIALOGUE_TAGS, 10);

  const warnings = [];
  warnings.push(...cooccurrence.warnings);
  if (strongScan.hits > 0) {
    warnings.push(`检测到 ${strongScan.hits} 处禁用 AI 套话/模板词（${Object.entries(strongScan.counts).map(([k, v]) => `${k}×${v}`).join("、")}），出现即改，改用具体动作与白描。`);
  }
  if (sensitiveScan.strict.hits > 0) {
    warnings.push(`检测到 ${sensitiveScan.strict.hits} 处严格高敏脏话/低俗词（${Object.entries(sensitiveScan.strict.counts).map(([k, v]) => `${k}×${v}`).join("、")}），全文 0 容忍，改用事实反讽。`);
  }
  if (sensitiveScan.narrationConflict.hits > 0) {
    warnings.push(`检测到高敏剧情口角词出现在旁白叙述中（${Object.entries(sensitiveScan.narrationConflict.counts).map(([k, v]) => `${k}×${v}`).join("、")}），旁白不允许使用，移入有明确冲突目的的对白或改写。`);
  }
  if (sensitiveScan.overflow > 0) {
    warnings.push(`引号对白内剧情口角词累计 ${sensitiveScan.dialogueConflict.hits} 处，超过每章 ≤${DIALOGUE_INSULT_BUDGET.maxPerChapterInDialogue} 处预算；删减重复辱骂，改用动作、事实或立场冲突。`);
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
    warnings.push(`发现 ${longParagraphs.length} 个超过 ${PARAGRAPH_HARD_MAX} 字的长段落（${longParagraphs.slice(0, 5).map((p) => `第${p.paragraphIndex}段 ${p.chars}字`).join("、")}）；常规段目标 ${PARAGRAPH_TARGET_MIN}–${PARAGRAPH_TARGET_MAX} 字（手机 1–3 排），${PARAGRAPH_TARGET_MAX + 1}–${PARAGRAPH_HARD_MAX} 字（4–5 排）每章最多 ${OVER_TARGET_PARAGRAPH_MAX} 处，绝不超 ${PARAGRAPH_HARD_MAX} 字（5 排），按动作或说话人拆段。`);
  }
  if (overTargetParagraphOverLimit > 0) {
    warnings.push(`发现 ${overTargetParagraphs.length} 个超过 ${PARAGRAPH_TARGET_MAX} 字的偏长段落（${overTargetParagraphs.slice(0, 5).map((p) => `第${p.paragraphIndex}段 ${p.chars}字`).join("、")}），超过每章最多 ${OVER_TARGET_PARAGRAPH_MAX} 处上限（${PARAGRAPH_TARGET_MAX + 1}–${PARAGRAPH_HARD_MAX} 字/4–5 排每章建议 2–3 处、最多 ${OVER_TARGET_PARAGRAPH_MAX} 处）；将多余偏长段按动作或说话人拆成 ${PARAGRAPH_TARGET_MIN}–${PARAGRAPH_TARGET_MAX} 字短段。`);
  }
  if (workplace && dialogueRatio < WORKPLACE_DIALOGUE_RATIO) {
    warnings.push(`职场类对话占比仅 ${Math.round(dialogueRatio * 100)}%（硬要求 ≥${Math.round(WORKPLACE_DIALOGUE_RATIO * 100)}%）：用短句打断、反问和生活动作推进对话，压缩独白、说明与硬核术语。`);
  }
  if (charCount >= DIALOGUE_RHYTHM.minCharCountForTurnGate && dialogueRhythm.dialogueTurns < turnHardMin) {
    warnings.push(`${dialogueMode === "solo" ? "独处/独白模式" : workplace ? "职场类" : "普通题材"}对话轮数仅 ${dialogueRhythm.dialogueTurns} 轮，低于硬下限 ${turnHardMin} 轮；把核心冲突落到实时交锋，避免概括代替对白。`);
  }
  if (dialogueRhythm.maxConsecutiveBareDialogue >= DIALOGUE_RHYTHM.maxConsecutiveBareDialogueHard) {
    warnings.push(`连续裸对白 ${dialogueRhythm.maxConsecutiveBareDialogue} 段，达到硬上限 ${DIALOGUE_RHYTHM.maxConsecutiveBareDialogueHard} 段；穿插动作、眼神、微表情或环境反应。`);
  }
  if (dialogueRhythm.sameParagraphDialogue.hardViolationCount > 0) {
    warnings.push(`发现 ${dialogueRhythm.sameParagraphDialogue.hardViolationCount} 段同段多对话违规：相邻双引号发言之间不可没有叙述，不同角色换人说话必须另起一段，同段最多 ${DIALOGUE_RHYTHM.maxSameParagraphSpeechesHard - 1} 组真实发言。`);
  }
  for (const speech of dialogueRhythm.longSpeeches.filter((item) => item.chars > DIALOGUE_RHYTHM.singleSpeechHardMaxChars)) {
    warnings.push(`第${speech.paragraphIndex}段单人发言 ${speech.chars} 字，超过硬上限 ${DIALOGUE_RHYTHM.singleSpeechHardMaxChars} 字；拆成短句并插入对方反应。`);
  }
  warnings.push(...titleAnalysis.warnings);

  const advisories = [];
  advisories.push(...cooccurrence.advisories);
  for (const hint of dialogueRhythm.dialogueAttributionHints) {
    advisories.push(`第${hint.paragraphIndex}段对白归属待盲审（从第${hint.fromParagraphIndex}段读起）：${hint.reason}。仅作定位，确认歧义后再修。`);
  }
  if (dialogueRhythm.sameParagraphDialogue.advisoryCount > 0) {
    advisories.push(`有 ${dialogueRhythm.sameParagraphDialogue.advisoryCount} 段包含两组完整发言且中间叙述较长，若实际换了说话人请另起一段；同一说话人的简短动作/神态可留在台词段内。`);
  }
  if (tagScan.hits >= 4) {
    advisories.push(`注水对话标签偏多（共 ${tagScan.hits} 处：${Object.entries(tagScan.counts).map(([k, v]) => `${k}×${v}`).join("、")}），建议改用动作或停顿切入对白。`);
  }
  if (overTargetParagraphs.length > 0 && overTargetParagraphOverLimit === 0) {
    advisories.push(`发现 ${overTargetParagraphs.length}/${OVER_TARGET_PARAGRAPH_MAX} 处超过 ${PARAGRAPH_TARGET_MAX} 字的 4–5 排偏长段落（${overTargetParagraphs.slice(0, 5).map((p) => `第${p.paragraphIndex}段 ${p.chars}字`).join("、")}）；常规段目标 ${PARAGRAPH_TARGET_MIN}–${PARAGRAPH_TARGET_MAX} 字，${PARAGRAPH_TARGET_MAX + 1}–${PARAGRAPH_HARD_MAX} 字每章建议 2–3 处、最多 ${OVER_TARGET_PARAGRAPH_MAX} 处（>${OVER_TARGET_PARAGRAPH_MAX} 处或 >${PARAGRAPH_HARD_MAX} 字会触发硬告警）。`);
  }
  if (fragmentMaxRun >= 3) {
    advisories.push(`存在连续 ${fragmentMaxRun} 段 ≤10 字的非对白短句分行，疑似无意义碎片单句分行，合并为自然段。`);
  }
  if (workplace && narrativeShortParagraphs.length > 0) {
    advisories.push(`职场类有 ${narrativeShortParagraphs.length} 个不足 ${PARAGRAPH_TARGET_MIN} 字的纯叙述段（${narrativeShortParagraphs.slice(0, 5).map((p) => `第${p.paragraphIndex}段 ${p.chars}字`).join("、")}），目标 ${PARAGRAPH_TARGET_MIN}–${PARAGRAPH_TARGET_MAX} 字；独立对白及含简短动作的单人对话段不受 ${PARAGRAPH_TARGET_MIN} 字下限约束。`);
  }
  if (fakeEndingHits.length > 0) {
    advisories.push(`结尾疑似假大结局套路（${fakeEndingHits.join("、")}）：终章也必须用真实事件分出胜负、回收主线，禁止梦境/失忆/绝症/车祸/一句话误会收场（启发式提示，需 Critic 复核）。`);
  }
  if (workplace && options.chapter === 1 && !OPENING_CUE_RE.test(compact.slice(0, OPENING_WINDOW_CHARS))) {
    advisories.push(`职场类前 ${OPENING_WINDOW_CHARS} 字未见对白或冲突信号（启发式）：开篇先抛生活化场景中的身份落差/反差冲突，不要先铺公司架构与履历。`);
  }
  if (charCount >= DIALOGUE_RHYTHM.minCharCountForTurnGate && dialogueRhythm.dialogueTurns >= DIALOGUE_RHYTHM.generalTurnHardMin && dialogueRhythm.dialogueTurns < DIALOGUE_RHYTHM.generalTurnTargetMin) {
    advisories.push(`对话轮数 ${dialogueRhythm.dialogueTurns} 轮偏紧，建议达到 ${DIALOGUE_RHYTHM.generalTurnTargetMin}–${DIALOGUE_RHYTHM.generalTurnTargetMax} 轮，确保冲突与情绪拉扯有来回。`);
  }
  if (charCount >= DIALOGUE_RHYTHM.minCharCountForTurnGate && dialogueRhythm.dialogueTurns > 26) {
    advisories.push(`对话轮数 ${dialogueRhythm.dialogueTurns} 轮偏高，核查是否用寒暄注水或挤掉动作、环境与关键描写。`);
  }
  if (dialogueRhythm.maxConsecutiveBareDialogue === DIALOGUE_RHYTHM.maxConsecutiveBareDialogueAdvisory) {
    advisories.push(`连续裸对白 ${dialogueRhythm.maxConsecutiveBareDialogue} 段，建议在第 4 段前穿插动作、眼神、微表情或环境反应。`);
  }
  for (const speech of dialogueRhythm.longSpeeches.filter((item) => item.chars > DIALOGUE_RHYTHM.singleSpeechAdvisoryMaxChars && item.chars <= DIALOGUE_RHYTHM.singleSpeechHardMaxChars)) {
    advisories.push(`第${speech.paragraphIndex}段单人发言 ${speech.chars} 字，超过建议上限 ${DIALOGUE_RHYTHM.singleSpeechAdvisoryMaxChars} 字，建议拆分并让对方即时回应。`);
  }
  advisories.push(...titleAnalysis.advisories);

  const lengthHint = charCount < 1500 ? "short" : charCount <= 3500 ? "in_range" : "long";
  const lengthStatus = charCount < CHAPTER_LENGTH.hardMin
    ? "too_short"
    : charCount < CHAPTER_LENGTH.targetMin
      ? "below_target"
      : charCount > CHAPTER_LENGTH.hardMax
        ? "too_long"
        : "ok";

  // Machine-actionable repair instructions: deterministic projection of warnings/advisories/length.
  // They never change `passed` semantics; they give Writer a concise, numbered checklist for a targeted repair pass.
  const repairInstructions = [];
  let repairSeq = 0;
  const shortText = (value, limit = 64) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, limit);
  const addRepair = (severity, rule, quote, problem, fixDirection, extra = {}) => {
    repairSeq += 1;
    repairInstructions.push({
      id: `R${repairSeq}`,
      severity,
      rule,
      quote: shortText(quote, 64),
      problem,
      fixDirection,
      ...extra,
    });
  };
  const snippetFor = (snippets, phrase) => snippets.find((s) => s.phrase === phrase)?.excerpt ?? phrase;

  for (const [phrase, count] of Object.entries(strongScan.counts)) {
    addRepair(
      "high",
      "禁用AI套话/模板词",
      snippetFor(strongScan.snippets, phrase),
      `禁用套话「${phrase}」出现 ${count} 次（出现即改）`,
      "删除该套话，改为具体动作、可观察细节或白描；改完全文不得再出现该词。",
      { phrase, count },
    );
  }
  for (const [phrase, count] of Object.entries(sensitiveScan.strict.counts)) {
    addRepair(
      "high",
      "严格高敏辱骂/粗俗词",
      snippetFor(sensitiveScan.strict.snippets, phrase),
      `严格高敏词「${phrase}」出现 ${count} 次（全文 0 处红线）`,
      "彻底删除并改为事实反讽（可核实的事实、数字、动作或结果打脸），对白与旁白都不得保留。",
      { phrase, count },
    );
  }
  for (const [phrase, count] of Object.entries(sensitiveScan.narrationConflict.counts)) {
    addRepair("high", "旁白中的剧情口角词", snippetFor(sensitiveScan.narrationConflict.snippets, phrase), `剧情口角词「${phrase}」在旁白出现 ${count} 次`, "把口角词移入有明确冲突目的的引号对白并控制全章 ≤2 处，或直接改为动作/事实描写。", { phrase, count });
  }
  if (sensitiveScan.overflow > 0) {
    addRepair("high", "对白口角词超预算", snippetFor(sensitiveScan.dialogueConflict.snippets, Object.keys(sensitiveScan.dialogueConflict.counts)[0] ?? ""), `引号对白内剧情口角词 ${sensitiveScan.dialogueConflict.hits} 处，超过每章 ≤${DIALOGUE_INSULT_BUDGET.maxPerChapterInDialogue} 处`, "删除重复辱骂，保留最多两处真正推动冲突的对白，其余改成具体事实、动作或立场交锋。");
  }
  if (weakOver > 0) {
    const weakSnippets = weakScan.snippets.filter((s) => WEAK_CLICHES.includes(s.phrase));
    const picks = weakSnippets.slice(0, Math.min(weakOver, 8));
    if (picks.length) {
      picks.forEach((s) => addRepair(
        "medium",
        "弱模板词超出预算",
        s.excerpt,
        `弱模板词「${s.phrase}」超出全章预算（${weakScan.hits}/${weakBudget} 处）`,
        "保留单次自然用法；优先替换重复、连段或可删的弱模板词为具体动作/语境，使总数回到预算内。",
        { phrase: s.phrase },
      ));
    } else {
      addRepair("medium", "弱模板词超出预算", "", `弱模板词 ${weakScan.hits} 处，超出预算 ${weakBudget} 处`, "保留单次自然用法，替换重复或连段堆叠处，使总数回到预算内。");
    }
  }
  for (const match of notButMatches) {
    addRepair("high", "禁用句式（不是…而是）", match, "命中禁用对举句式（0 处）", "改为直接陈述或不对称转折；不要用「不是…而是 / 不是…，是 / 并非…而是」结构。");
  }
  if (simileOver > 0) {
    const excess = simileMatches.slice(allowedSimiles, allowedSimiles + 10);
    excess.forEach((m) => addRepair(
      "medium",
      "比喻/比拟超密度",
      m,
      `比喻/比拟 ${simileCount} 处，超出全章允许上限 ${allowedSimiles} 处（超出 ${simileOver} 处）`,
      "把多余的比喻/比拟改为白描、精准动词或具体动作；保留少量最有效的比喻。",
    ));
  }
  for (const [phrase, count] of Object.entries(endingScan.counts)) {
    addRepair(
      "high",
      "结尾哲理/顿悟拔高",
      snippetFor(endingScan.snippets, phrase),
      `结尾出现哲理/顿悟句「${phrase}」（${count} 次）`,
      "改为具体事件钩子收束（揭示、威胁、艰难选择、关系翻转或带代价的回报）；如确属人物台词按规则登记例外，最多 1 处。",
      { phrase, count },
    );
  }
  if (dashHits > DASH_LIMIT_PER_CHAPTER) {
    addRepair(
      "high",
      "破折号超限",
      dashMatches.slice(0, 3).join(" "),
      `破折号 ${dashHits} 处，单章允许 ${DASH_LIMIT_PER_CHAPTER} 处`,
      "把破折号改为句号、逗号或拆句；不得用破折号拼接碎句、制造停顿或代替标点。",
      { count: dashHits },
    );
  }
  if (endingMarkerInTitle && finalChapter !== true) {
    addRepair(
      "high",
      "非终章标题含大结局标记",
      effectiveTitle,
      `标题含「${FORBIDDEN_ENDING_MARKERS.filter((m) => effectiveTitle.includes(m)).join("、")}」但未声明全书终章`,
      "删除大结局/完本标记，改用能体现本章冲突或钩子的 4–10 字短标题；仅全书终章可显式声明 --final。",
    );
  }
  nameResult.warnings.forEach((msg) => addRepair("medium", "专名复读", "", msg, "先删别处冗余称名，保留必要的说话人提示。仅在指向唯一时换用代词、动作或称呼。"));
  for (const hit of cooccurrence.hits) {
    addRepair(
      hit.severity === "warning" ? "high" : "low",
      `项目共现规则：${hit.name}`,
      hit.excerpt,
      `同一${hit.scopeLabel}同时出现「${hit.groupAHit}」和「${hit.groupBHit}」`,
      hit.fixDirection,
      { ruleId: hit.id, scope: hit.scope },
    );
  }
  commaBreakLines.slice(0, 8).forEach((line) => addRepair("high", "逗号/顿号处硬换行", line.slice(-48), "行尾停在逗号/顿号/分号后硬换行", "把该行与下一行合并为完整句子，再按动作、说话人或语义完整处分段。"));
  longParagraphs.slice(0, 5).forEach((p) => addRepair("high", `段落超过${PARAGRAPH_HARD_MAX}字`, p.preview, `第${p.paragraphIndex}段 ${p.chars} 字，超过硬上限 ${PARAGRAPH_HARD_MAX} 字`, `按动作、说话人或场景变化拆成 ${PARAGRAPH_TARGET_MIN}–${PARAGRAPH_TARGET_MAX} 字（约 1–3 排）的短自然段；${PARAGRAPH_TARGET_MAX + 1}–${PARAGRAPH_HARD_MAX} 字（4–5 排）每章最多 ${OVER_TARGET_PARAGRAPH_MAX} 处，绝不超 ${PARAGRAPH_HARD_MAX} 字（5 排）；独立对白及含简短动作的单人对话段可低于 ${PARAGRAPH_TARGET_MIN} 字。`, { paragraphIndex: p.paragraphIndex, chars: p.chars }));
  if (overTargetParagraphOverLimit > 0) {
    overTargetParagraphs.slice(OVER_TARGET_PARAGRAPH_MAX, OVER_TARGET_PARAGRAPH_MAX + 5).forEach((p) => addRepair("high", "偏长段落超出每章上限", p.preview, `第${p.paragraphIndex}段 ${p.chars} 字，全章超过 ${PARAGRAPH_TARGET_MAX} 字段落共 ${overTargetParagraphs.length} 处，超出最多 ${OVER_TARGET_PARAGRAPH_MAX} 处上限`, `将多余的 ${PARAGRAPH_TARGET_MAX + 1}–${PARAGRAPH_HARD_MAX} 字（4–5 排）段落按动作或说话人拆成 ${PARAGRAPH_TARGET_MIN}–${PARAGRAPH_TARGET_MAX} 字（1–3 排）短段，确保全章不超过 ${OVER_TARGET_PARAGRAPH_MAX} 处。`, { paragraphIndex: p.paragraphIndex, chars: p.chars, overTargetParagraphCount: overTargetParagraphs.length, overTargetParagraphLimit: OVER_TARGET_PARAGRAPH_MAX }));
  }
  if (workplace && dialogueRatio < WORKPLACE_DIALOGUE_RATIO) {
    addRepair("high", "职场类对话占比不足", "", `对话占比 ${Math.round(dialogueRatio * 100)}%，低于要求 ≥${Math.round(WORKPLACE_DIALOGUE_RATIO * 100)}%`, "把部分独白/说明改成有目的的交锋对白：短句打断、反问、抢话与生活动作推进；压缩硬核行业术语和背景说明。");
  }
  if (charCount >= DIALOGUE_RHYTHM.minCharCountForTurnGate && dialogueRhythm.dialogueTurns < turnHardMin) {
    addRepair("high", "对话轮数硬门禁", paragraphs[dialogueRhythm.dialogueParagraphs[0] - 1] ?? "", `对话轮数 ${dialogueRhythm.dialogueTurns} 轮，低于硬下限 ${turnHardMin} 轮`, `把本章核心冲突拆成至少 ${turnHardMin} 轮有来回的现场交锋，禁止用寒暄、重复确认或概括旁白凑轮数。`, { dialogueTurns: dialogueRhythm.dialogueTurns, hardMin: turnHardMin, dialogueMode });
  }
  if (dialogueRhythm.maxConsecutiveBareDialogue >= DIALOGUE_RHYTHM.maxConsecutiveBareDialogueHard) {
    addRepair("high", "连续裸对白硬门禁", dialogueRhythm.bareDialogueParagraphs[0]?.paragraph ?? "", `连续裸对白 ${dialogueRhythm.maxConsecutiveBareDialogue} 段，达到硬上限 ${DIALOGUE_RHYTHM.maxConsecutiveBareDialogueHard} 段`, "在连续对白之间插入可观察的动作、眼神、微表情或环境反应，避免剧本式对白墙。", { maxConsecutiveBareDialogue: dialogueRhythm.maxConsecutiveBareDialogue });
  }
  for (const item of dialogueRhythm.sameParagraphDialogue.hardViolations) {
    addRepair("high", "同段多对话/换人未换段", item.quote, item.reasons.join("；"), `不同角色换人说话时将后一角色台词另起一段。同一说话人的简短动作/神态可留在其台词段内，独立对白及含简短动作的单人对话段可低于 ${PARAGRAPH_TARGET_MIN} 字，整段仍须不超过 ${PARAGRAPH_TARGET_MAX} 字目标和 ${PARAGRAPH_HARD_MAX} 字硬上限。`, { paragraphIndex: item.paragraphIndex, speechCount: item.speechCount, reasons: item.reasons });
  }
  for (const speech of dialogueRhythm.longSpeeches.filter((item) => item.chars > DIALOGUE_RHYTHM.singleSpeechHardMaxChars)) {
    addRepair("high", "单人发言过长", speech.quote, `第${speech.paragraphIndex}段单人发言 ${speech.chars} 字，超过硬上限 ${DIALOGUE_RHYTHM.singleSpeechHardMaxChars} 字`, `拆成不超过 ${DIALOGUE_RHYTHM.singleSpeechAdvisoryMaxChars} 字的短句，插入对方即时回应与动作反应，避免长篇念经。`, { paragraphIndex: speech.paragraphIndex, chars: speech.chars });
  }
  for (const item of titleAnalysis.repairInstructions) addRepair(item.severity, item.rule, item.quote, item.problem, item.fixDirection);
  if (charCount >= DIALOGUE_RHYTHM.minCharCountForTurnGate && dialogueRhythm.dialogueTurns >= DIALOGUE_RHYTHM.generalTurnHardMin && dialogueRhythm.dialogueTurns < DIALOGUE_RHYTHM.generalTurnTargetMin) {
    addRepair("medium", "对话轮数偏紧", "", `对话轮数 ${dialogueRhythm.dialogueTurns} 轮，低于推荐区间 ${DIALOGUE_RHYTHM.generalTurnTargetMin}–${DIALOGUE_RHYTHM.generalTurnTargetMax} 轮`, "在不注水的前提下补充能改变立场、信息或情绪温度的来回交锋。", { dialogueTurns: dialogueRhythm.dialogueTurns });
  }
  if (dialogueRhythm.maxConsecutiveBareDialogue === DIALOGUE_RHYTHM.maxConsecutiveBareDialogueAdvisory) {
    addRepair("medium", "连续裸对白预警", dialogueRhythm.bareDialogueParagraphs[0]?.paragraph ?? "", `连续裸对白 ${dialogueRhythm.maxConsecutiveBareDialogue} 段`, "在第 4 段前穿插动作、眼神、微表情或环境反应。", { maxConsecutiveBareDialogue: dialogueRhythm.maxConsecutiveBareDialogue });
  }
  for (const item of dialogueRhythm.sameParagraphDialogue.advisories) {
    const middleChars = Array.from(item.middleQuote.replace(/[\s\p{P}]/gu, "")).length;
    addRepair("medium", "同段完整发言需复核换人", item.quote, `第${item.paragraphIndex}段有 2 组完整发言，中间叙述 ${middleChars} 字，未发现明确换人/应答信号`, "复核两组台词是否属于不同角色。若换了说话人，把后一角色台词另起一段。同一说话人的简短动作/神态可以与其台词同段。", { paragraphIndex: item.paragraphIndex, speechCount: item.speechCount, middleQuote: item.middleQuote });
  }
  for (const speech of dialogueRhythm.longSpeeches.filter((item) => item.chars > DIALOGUE_RHYTHM.singleSpeechAdvisoryMaxChars && item.chars <= DIALOGUE_RHYTHM.singleSpeechHardMaxChars)) {
    addRepair("medium", "单人发言偏长", speech.quote, `第${speech.paragraphIndex}段单人发言 ${speech.chars} 字，超过建议上限 ${DIALOGUE_RHYTHM.singleSpeechAdvisoryMaxChars} 字`, "拆成更短的发言并让对方即时回应，保留原有信息与冲突目的。", { paragraphIndex: speech.paragraphIndex, chars: speech.chars });
  }
  if (tagScan.hits >= 4) {
    const tagSnippet = tagScan.snippets[0]?.excerpt ?? "";
    addRepair("low", "注水对话标签偏多", tagSnippet, `“淡淡说道/解释道”类对话标签共 ${tagScan.hits} 处`, "先去掉多余的语气修饰，保留必要的说话人提示。替换动作后核对说者与听者。");
  }
  if (overTargetParagraphOverLimit === 0) {
    overTargetParagraphs.slice(0, 5).forEach((p) => addRepair("low", `段落偏长（目标${PARAGRAPH_TARGET_MIN}–${PARAGRAPH_TARGET_MAX}字）`, p.preview, `第${p.paragraphIndex}段 ${p.chars} 字，当前已用 ${overTargetParagraphs.length}/${OVER_TARGET_PARAGRAPH_MAX} 处 ${PARAGRAPH_TARGET_MAX + 1}–${PARAGRAPH_HARD_MAX} 字（4–5 排）偏长段`, `可保留全章最多 ${OVER_TARGET_PARAGRAPH_MAX} 处，超出请按动作或说话人拆成 ${PARAGRAPH_TARGET_MIN}–${PARAGRAPH_TARGET_MAX} 字短段。`, { paragraphIndex: p.paragraphIndex, chars: p.chars }));
  }
  if (fragmentMaxRun >= 3) {
    addRepair("low", "碎片单句分行", "", `连续 ${fragmentMaxRun} 段 ≤10 字非对白短句`, "把没有独立镜头意义的碎片短句合并为自然段；仅保留有意的极短停顿或独立对白。");
  }
  if (workplace && narrativeShortParagraphs.length > 0) {
    narrativeShortParagraphs.slice(0, 5).forEach((p) => addRepair("low", "职场类非对白叙述段偏短", p.preview, `第${p.paragraphIndex}段 ${p.chars} 字，低于目标下限 ${PARAGRAPH_TARGET_MIN} 字`, `把相邻的碎叙述合并为 ${PARAGRAPH_TARGET_MIN}–${PARAGRAPH_TARGET_MAX} 字的自然段（独立对白及含简短动作的单人对话段不受下限约束）。`));
  }
  if (fakeEndingHits.length > 0) {
    addRepair("medium", "疑似假大结局套路", "", `结尾疑似假大结局：${fakeEndingHits.join("、")}`, "改为真实事件分出胜负、兑现回报或留下实际危机；禁止用梦境/失忆/绝症/车祸/一句话误会收场（需 Critic 复核）。");
  }
  if (workplace && options.chapter === 1 && !OPENING_CUE_RE.test(compact.slice(0, OPENING_WINDOW_CHARS))) {
    addRepair("medium", "职场开篇300字无冲突信号", compact.slice(0, 80), `前 ${OPENING_WINDOW_CHARS} 字未见对白或冲突信号`, "开篇直接进生活化场景的身份落差/反差冲突，用对白、动作或压力开局；先删公司架构与履历铺垫。");
  }
  if (lengthStatus === "too_short") {
    addRepair(
      "high",
      "字数不足（硬下限）",
      "",
      `正文 ${charCount} 字，低于硬下限 ${CHAPTER_LENGTH.hardMin} 字（目标 ${CHAPTER_LENGTH.targetMin}–${CHAPTER_LENGTH.targetMax}）`,
      `属于低字数补写：紧接最后一句补写约 ${CHAPTER_LENGTH.targetMin - charCount}–${CHAPTER_LENGTH.targetMax - charCount} 字，使全文落在 ${CHAPTER_LENGTH.targetMin}–${CHAPTER_LENGTH.targetMax} 字（绝不超过 ${CHAPTER_LENGTH.hardMax}）；不重复已有内容，不另起下一章，补足当前章节卡未完成的冲突/细节/钩子。`,
      { repairTask: "expand", targetRange: [CHAPTER_LENGTH.targetMin, CHAPTER_LENGTH.targetMax], currentChars: charCount },
    );
  } else if (lengthStatus === "below_target") {
    addRepair(
      "medium",
      "低于目标字数下限",
      "",
      `正文 ${charCount} 字，低于目标下限 ${CHAPTER_LENGTH.targetMin}（未破硬下限 ${CHAPTER_LENGTH.hardMin}）`,
      `可选择补写约 ${CHAPTER_LENGTH.targetMin - charCount}–${CHAPTER_LENGTH.targetMax - charCount} 字，使全文落入 ${CHAPTER_LENGTH.targetMin}–${CHAPTER_LENGTH.targetMax}；只补当前章内冲突/动作细节/钩子，不重复前文、不推进到下一章。`,
      { repairTask: "expand", targetRange: [CHAPTER_LENGTH.targetMin, CHAPTER_LENGTH.targetMax], currentChars: charCount },
    );
  } else if (lengthStatus === "too_long") {
    addRepair(
      "high",
      "字数超出硬上限",
      "",
      `正文 ${charCount} 字，超过硬上限 ${CHAPTER_LENGTH.hardMax} 字（目标 ${CHAPTER_LENGTH.targetMin}–${CHAPTER_LENGTH.targetMax}）`,
      `属于高字数精简：在不删核心事件、关键台词、打脸反转、伏笔物证与章尾钩子的前提下去掉重复渲染、废话副词与解释性旁白，收紧至 ${CHAPTER_LENGTH.targetMin}–${CHAPTER_LENGTH.targetMax} 字（绝不低于 ${CHAPTER_LENGTH.hardMin}）。`,
      { repairTask: "trim", targetRange: [CHAPTER_LENGTH.targetMin, CHAPTER_LENGTH.targetMax], currentChars: charCount },
    );
  }
  const severityRank = { high: 0, medium: 1, low: 2 };
  repairInstructions.sort((a, b) => (severityRank[a.severity] ?? 9) - (severityRank[b.severity] ?? 9));
  repairInstructions.forEach((x, i) => { x.id = `R${i + 1}`; });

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
    strictSensitiveHits: sensitiveScan.strict.hits,
    strictSensitiveCounts: sensitiveScan.strict.counts,
    dialogueConflictInsultHits: sensitiveScan.dialogueConflict.hits,
    dialogueConflictInsultCounts: sensitiveScan.dialogueConflict.counts,
    dialogueConflictInsultBudget: DIALOGUE_INSULT_BUDGET.maxPerChapterInDialogue,
    dialogueMode,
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
    dialogueParagraphCount: dialogueRhythm.dialogueParagraphCount,
    dialogueTurns: dialogueRhythm.dialogueTurns,
    maxConsecutiveBareDialogue: dialogueRhythm.maxConsecutiveBareDialogue,
    longSpeechCount: dialogueRhythm.longSpeechCount,
    dialogueRhythm,
    dialogueAttributionHints: dialogueRhythm.dialogueAttributionHints,
    sameParagraphDialogue: dialogueRhythm.sameParagraphDialogue,
    sameParagraphDialogueHardCount: dialogueRhythm.sameParagraphDialogue.hardViolationCount,
    sameParagraphDialogueAdvisoryCount: dialogueRhythm.sameParagraphDialogue.advisoryCount,
    title: titleAnalysis,
    nameStats: nameResult.stats,
    nameRepeatWarnings: nameResult.warnings,
    dialogueTagHits: tagScan.hits,
    dialogueTagCounts: tagScan.counts,
    longParagraphCount: longParagraphs.length,
    overTargetParagraphCount: overTargetParagraphs.length,
    overTargetParagraphLimit: OVER_TARGET_PARAGRAPH_MAX,
    overTargetParagraphOverLimit,
    fragmentLineCount: fragmentMaxRun >= 3 ? fragmentMaxRun : 0,
    warnings,
    advisories,
    cooccurrenceHits: cooccurrence.hits,
    repairInstructions,
    repairSummary: {
      total: repairInstructions.length,
      high: repairInstructions.filter((x) => x.severity === "high").length,
      medium: repairInstructions.filter((x) => x.severity === "medium").length,
      low: repairInstructions.filter((x) => x.severity === "low").length,
    },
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
