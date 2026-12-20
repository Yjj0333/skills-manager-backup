// Prose overlap guard & upgraded anti-AI-slop style diagnostics.

import { normalizedProse, stripFrontmatter } from "./common.mjs";

export const AI_CLICHES = [
  "嘴角勾起一抹弧度",
  "嘴角勾起",
  "眼中闪过一丝",
  "眸中闪过一丝",
  "空气仿佛凝固",
  "时间仿佛静止",
  "心中涌起一股",
  "内心泛起一阵",
  "感到一阵莫名的",
  "一阵莫名的",
  "难以言喻的",
  "说不出的感觉",
  "不由自主地",
  "深吸一口气",
  "嘴角微扬",
  "宛若实质",
  "仿佛",
  "似乎",
  "不禁",
  "缓缓",
  "微微",
  "不由得",
];

const ENDING_PREACHY_PHRASES = [
  "命运的齿轮",
  "这或许就是",
  "人生不过如此",
  "终究会明白",
  "终于懂得",
  "这就是成长",
  "人生就是这样",
];

const DIALOGUE_TAGS = [
  "轻声解释道",
  "平静地说道",
  "缓缓说道",
  "淡淡道",
  "冷冷道",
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

export function analyzeProseStyle(text, maxSimilesPer1k = 3, extraCliches = []) {
  const body = stripFrontmatter(text).replace(/^#{1,6}\s+[^\r\n]*\r?\n?/, "").trim();
  const compact = body.replace(/\s+/g, "");
  const charCount = compact.length;

  // Hard rule 1: AI clichés (longest-first masking prevents double-counting)
  const extra = Array.isArray(extraCliches) ? extraCliches : [];
  const clicheScan = scanMaskedPhrases(body, [...AI_CLICHES, ...extra], 15);

  // Hard rule 2: "不是……而是……"
  const notButMatches = [...body.matchAll(/不是[^。！？\n]{1,30}而是/g)].map((m) => m[0]);

  // Hard rule 3: simile density
  const simileMatches = [...body.matchAll(/(?:仿佛|宛如|犹如|好似|如同|像[^，。！？\n]{1,12}(?:一样|一般|似的))/g)].map((m) => m[0]);
  const simileCount = simileMatches.length;
  const similesPer1kChars = charCount > 0 ? Number(((simileCount / charCount) * 1000).toFixed(2)) : 0;

  // Hard rule 4: preachy/philosophical ending in the last 2 non-empty paragraphs
  const paragraphs = body.split(/\r?\n+/).map((p) => p.trim()).filter(Boolean);
  const tailText = paragraphs.slice(-2).join("\n");
  const endingScan = scanMaskedPhrases(tailText, ENDING_PREACHY_PHRASES, 10);

  // Advisory 1: filler dialogue tags (report counts; advise when >= 4)
  const tagScan = scanMaskedPhrases(body, DIALOGUE_TAGS, 10);

  // Advisory 2: overly long wall-of-text paragraphs (> 250 non-space chars)
  const longParagraphs = [];
  paragraphs.forEach((p, idx) => {
    const len = p.replace(/\s+/g, "").length;
    if (len > 250) {
      longParagraphs.push({ paragraphIndex: idx + 1, chars: len, preview: p.slice(0, 40) });
    }
  });

  const warnings = [];
  if (clicheScan.hits > 0) {
    warnings.push(`检测到 ${clicheScan.hits} 处高频 AI 套话（${Object.entries(clicheScan.counts).map(([k, v]) => `${k}×${v}`).join("、")}），建议改用具体动作与白描。`);
  }
  if (notButMatches.length > 0) {
    warnings.push(`检测到 ${notButMatches.length} 处“不是……而是……”句式，建议直接陈述事实。`);
  }
  if (similesPer1kChars > maxSimilesPer1k) {
    warnings.push(`比喻密度约 ${similesPer1kChars}/千字（共 ${simileCount} 处），超过建议上限 ${maxSimilesPer1k}/千字。`);
  }
  if (endingScan.hits > 0) {
    warnings.push(`结尾出现 ${endingScan.hits} 处哲理/说教拔高句（${Object.keys(endingScan.counts).join("、")}），建议改用具体事件钩子收束。`);
  }

  const advisories = [];
  if (tagScan.hits >= 4) {
    advisories.push(`注水对话标签偏多（共 ${tagScan.hits} 处：${Object.entries(tagScan.counts).map(([k, v]) => `${k}×${v}`).join("、")}），建议改用动作或停顿切入对白。`);
  }
  if (longParagraphs.length > 0) {
    advisories.push(`发现 ${longParagraphs.length} 个超过 250 字的长段落（${longParagraphs.slice(0, 5).map((p) => `第${p.paragraphIndex}段 ${p.chars}字`).join("、")}），建议在冲突处拆成短句短段。`);
  }

  const lengthHint = charCount < 1500 ? "short" : charCount <= 3500 ? "in_range" : "long";
  return {
    ok: true,
    passed: warnings.length === 0,
    charCount,
    lengthHint,
    clicheHits: clicheScan.hits,
    clicheCounts: clicheScan.counts,
    notButHits: notButMatches.length,
    simileCount,
    similesPer1kChars,
    maxSimilesPer1k,
    endingPreachyHits: endingScan.hits,
    endingPreachyCounts: endingScan.counts,
    dialogueTagHits: tagScan.hits,
    dialogueTagCounts: tagScan.counts,
    longParagraphCount: longParagraphs.length,
    warnings,
    advisories,
    samples: {
      cliches: clicheScan.snippets,
      notBut: notButMatches.slice(0, 10),
      similes: simileMatches.slice(0, 10),
      endingPreachy: endingScan.snippets,
      dialogueTags: tagScan.snippets,
      longParagraphs: longParagraphs.slice(0, 5),
    },
  };
}
