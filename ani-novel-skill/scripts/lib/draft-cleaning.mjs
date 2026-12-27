// Conservative model-output cleaner for chapter drafts.
// Removes reasoning/preambles/trailing self-checks without touching normal prose.

const THINK_BLOCK_RE = /<(think|thinking|thought)>[\s\S]*?<\/\1>/gi;
const THINK_ORPHAN_RE = /^[\s\S]*?<\/(?:think|thinking|thought)>\s*/i;
const TRAILING_FENCE_RE = /\n?```\s*$/;
const LEADING_FENCE_RE = /^```(?:markdown|md|text)?\s*\r?\n/i;
const PREAMBLE_RES = [
  /^(?:(?:好的|收到|明白|没问题)[，,。！!]?\s*)?(?:我(?:将|会|已经|已)|接下来(?:我)?(?:将|会|来)?|下面(?:我)?(?:将|会|来)?|以下(?:是|为))\s*[^\n]{0,100}?(?:正文|草稿|章节正文|修改稿|修改后的正文|修订稿|润色稿|精修稿|续写)[^\n]{0,60}?[：:\n]\s*/i,
  /^(?:以下是|下面是|如下是|正文如下|修改后的正文如下|以下是修改后的正文)[^\n]{0,100}?[：:\n]\s*/i,
];
const TRAILING_META_HEADER_RE = /^(?:#{1,4}\s*|\*{2}\s*)?(?:Self[-\s]?check|自检清单|自检|禁用词检查|去\s*AI\s*味自检|修改说明|润色说明|修订说明|字数统计|Word\s*count|检查结果)(?:\b|\s|[：:（(]|$)/i;
const TRAILING_CLOSURE_RE = /\n+[（(]\s*(?:全章完|本章完|全文完|未完待续|完)\s*[)）]\s*$/;
const TRAILING_DIVIDER_RE = /\n+(?:-{3,}|\*{3,}|_{3,})\s*$/;

function nonSpaceLength(text) {
  return String(text ?? "").replace(/\s+/g, "").length;
}

function stripOuterFences(text, changes) {
  let out = String(text ?? "").replace(/\r\n?/g, "\n").trim();
  if (LEADING_FENCE_RE.test(out) && TRAILING_FENCE_RE.test(out)) {
    out = out.replace(LEADING_FENCE_RE, "").replace(TRAILING_FENCE_RE, "").trim();
    changes.push({ type: "code_fence", detail: "剥离整段外层 Markdown 代码围栏" });
  }
  return out;
}

function stripThink(text, changes) {
  let out = String(text ?? "");
  const before = out;
  out = out.replace(THINK_BLOCK_RE, "");
  if (out !== before) changes.push({ type: "think_block", detail: "移除 <think>/<thought> 推理块" });
  if (out !== before || /^[\s\S]*?<\/(?:think|thinking|thought)>\s*/i.test(out)) {
    const hasOrphan = /^[\s\S]*?<\/(?:think|thinking|thought)>\s*/i.test(out);
    if (hasOrphan) {
      out = out.replace(THINK_ORPHAN_RE, "");
      changes.push({ type: "think_orphan", detail: "移除未闭合的推理残留（至 </think>）" });
    }
  }
  return out;
}

function stripLeadingPreamble(text, changes, originalLen) {
  let out = String(text ?? "").replace(/^\s+/, "");
  for (const re of PREAMBLE_RES) {
    const m = out.match(re);
    if (!m) continue;
    const candidate = out.slice(m[0].length).replace(/^\s+/, "");
    // Only accept when a real body remains; never remove most of a short draft.
    if (candidate && (nonSpaceLength(candidate) >= 300 || nonSpaceLength(candidate) >= originalLen * 0.6)) {
      out = candidate;
      changes.push({ type: "preamble", detail: "移除模型开场说明/“以下是正文”类前导" });
      break;
    }
  }
  return out;
}

function stripTrailingMeta(text, changes) {
  let out = String(text ?? "").trimEnd();
  const lines = out.split("\n");
  // Find a trailing meta header only if enough prose remains before it.
  let cutAt = -1;
  const minLine = Math.max(0, lines.length - 80);
  for (let i = lines.length - 1; i >= minLine; i -= 1) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;
    if (TRAILING_META_HEADER_RE.test(trimmed)) {
      const before = lines.slice(0, i).join("\n").trimEnd();
      if (nonSpaceLength(before) >= 300) {
        cutAt = i;
      }
    }
  }
  if (cutAt >= 0) {
    out = lines.slice(0, cutAt).join("\n").trimEnd();
    changes.push({ type: "trailing_meta", detail: "移除结尾自检/修改说明/字数统计块" });
  }
  // Remove a trailing closure marker only if real prose remains.
  const closureMatch = out.match(TRAILING_CLOSURE_RE);
  if (closureMatch) {
    const candidate = out.slice(0, closureMatch.index).trimEnd();
    if (nonSpaceLength(candidate) >= 300) {
      out = candidate;
      changes.push({ type: "trailing_closure", detail: "移除结尾“本章完/全章完”类标记" });
    }
  }
  const dividerMatch = out.match(TRAILING_DIVIDER_RE);
  if (dividerMatch) {
    const candidate = out.slice(0, dividerMatch.index).trimEnd();
    if (nonSpaceLength(candidate) >= 300) {
      out = candidate;
      changes.push({ type: "trailing_divider", detail: "移除结尾分隔线" });
    }
  }
  return out;
}

function stripTrailingLeakedChecklistLines(text, changes) {
  const lines = String(text ?? "").split("\n");
  const isCheckLine = (line) => {
    const t = line.trim();
    if (!t) return false;
    if (/^(?:\d{1,2}[.、)）]|[-*•])\s*[“"「『]?[^”"」』\n]{1,36}[”"」』]?\s*(?:->|→|=>|改为|替换为|修改为|change\s+to)/i.test(t)) return true;
    if (/(?:->|→)\s*(?:change\s+to|改为|替换为|修改为)/i.test(t)) return true;
    if (/^[-*•]\s*(?:No\s+`|Check|Checking|Verified|Word\s+count|Self[-\s]?check|Banned\s+words?)/i.test(t)) return true;
    if (/^[“"「『（(【\[]?\s*(?:章尾钩子|章末钩子|本章钩子|修改说明|自检清单|禁用词检查|去\s*AI\s*味自检|字数统计|字数)\s*[：:]/.test(t)) return true;
    return false;
  };
  if (!lines.some(isCheckLine)) return { text, removed: 0 };
  const kept = lines.filter((line) => !isCheckLine(line));
  const candidate = kept.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd();
  if (nonSpaceLength(candidate) >= 300) {
    const removed = lines.length - kept.length;
    changes.push({ type: "leaked_checklist", detail: `移除模型泄露的检查/自检清单行（${removed} 行）` });
    return { text: candidate, removed };
  }
  return { text, removed: 0 };
}

function stripMarkdownFormatting(text, changes) {
  let out = String(text ?? "");
  const beforeBold = out;
  // Keep valid frontmatter and heading; remove inline bold from prose only.
  out = out.replace(/\*\*([^*\n]{1,80})\*\*/g, "$1");
  if (out !== beforeBold) changes.push({ type: "markdown_bold", detail: "移除正文 Markdown 粗体标记" });

  // Remove standalone horizontal rules outside the leading frontmatter block.
  const lines = out.split("\n");
  let fmEnd = -1;
  if (lines[0]?.trim() === "---" || lines[0]?.replace(/^\uFEFF/, "").trim() === "---") {
    for (let i = 1; i < lines.length; i += 1) {
      if (lines[i].trim() === "---") { fmEnd = i; break; }
    }
  }
  const filtered = [];
  let removedRules = 0;
  lines.forEach((line, i) => {
    if (i > fmEnd && /^\s*-{3,}\s*$/.test(line)) {
      removedRules += 1;
      return;
    }
    filtered.push(line);
  });
  if (removedRules > 0) {
    out = filtered.join("\n");
    changes.push({ type: "horizontal_rule", detail: `移除正文中的 Markdown 分隔线（${removedRules} 行）` });
  }
  return out;
}

export function cleanDraft(rawInput) {
  const original = String(rawInput ?? "").replace(/\r\n?/g, "\n").trim();
  const originalChars = original.length;
  if (!original) {
    return { cleaned: "", originalChars: 0, cleanedChars: 0, removedChars: 0, skipped: false, changes: [] };
  }
  const changes = [];
  let text = original;
  text = stripOuterFences(text, changes);
  text = stripThink(text, changes);
  text = stripLeadingPreamble(text, changes, nonSpaceLength(text));
  text = stripTrailingMeta(text, changes);
  const checklist = stripTrailingLeakedChecklistLines(text, changes);
  text = checklist.text;
  text = stripMarkdownFormatting(text, changes);
  text = text.replace(/\n{3,}/g, "\n\n").trim();

  // Safety fallback: never let cleanup delete most of a substantive draft.
  if (nonSpaceLength(original) >= 300 && nonSpaceLength(text) < Math.max(300, Math.floor(nonSpaceLength(original) * 0.65))) {
    return {
      cleaned: original,
      originalChars: nonSpaceLength(original),
      cleanedChars: nonSpaceLength(original),
      removedChars: 0,
      skipped: true,
      skippedReason: "清洗后正文过短，已保留原稿以避免误删",
      changes: [],
    };
  }
  return {
    cleaned: text,
    originalChars: nonSpaceLength(original),
    cleanedChars: nonSpaceLength(text),
    removedChars: Math.max(0, nonSpaceLength(original) - nonSpaceLength(text)),
    skipped: false,
    changes,
  };
}
