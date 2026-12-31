// 番茄上传版全量审计：把 04/05/07 的 5 项交付自检 + 卷目录隔离 + 全书累计指标做成确定性报告。
// 只读扫描 `05_番茄上传版/`，不修改任何文件。

import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { CliError } from "./common.mjs";
import { collectEntityNames } from "./entity-names.mjs";
import {
  CHAPTER_LENGTH,
  DASH_LIMIT,
  FANQIE_TITLE,
  FANQIE_UPLOAD,
  FORBIDDEN_ENDING_MARKERS,
  PLATFORM_RULES_VERSION,
} from "./platform-rules.mjs";
import { analyzeChapterTitle, analyzeProseStyle } from "./prose-style.mjs";

const MARKDOWN_RESIDUE_RE = /(^|\n)(?:#{1,6}\s|>\s|```|\[\[|\*\*[^*\n]+\*\*)/;

function addIssue(issues, code, filePath, message, extra = {}) {
  issues.push({ code, severity: "error", path: filePath, message, ...extra });
}

function addWarning(warnings, code, filePath, message, extra = {}) {
  warnings.push({ code, severity: "warning", path: filePath, message, ...extra });
}

async function readDirSafe(dir) {
  try {
    return await readdir(dir, { withFileTypes: true });
  } catch (err) {
    if (err?.code === "ENOENT") return null;
    throw err;
  }
}

export async function auditFanqieUpload(novelDir, options = {}) {
  const uploadDir = options.uploadDir
    ? path.resolve(String(options.uploadDir))
    : path.join(novelDir, FANQIE_UPLOAD.uploadDirName);

  const rootEntries = await readDirSafe(uploadDir);
  if (rootEntries === null) {
    throw new CliError("UPLOAD_DIR_MISSING", `未找到上传目录 ${uploadDir}（应为作品根目录下的 ${FANQIE_UPLOAD.uploadDirName}/）。`);
  }

  const issues = [];
  const warnings = [];
  const volumes = [];
  const parsed = [];
  const auditedChapters = [];
  let rootFolderCount = 0;

  // Incremental mode: when onlyChapters is specified, still verify directory isolation,
  // naming and numbering across all files, but read/analyze prose only for target chapters
  // (or chapters missing from caller-supplied chapterStats cache).
  const onlyChapterList = options.onlyChapters instanceof Set
    ? [...options.onlyChapters]
    : Array.isArray(options.onlyChapters)
      ? options.onlyChapters
      : [];
  const onlySet = onlyChapterList.length > 0
    ? new Set(onlyChapterList.map((n) => Number(n)).filter((n) => Number.isInteger(n) && n > 0))
    : null;
  const incremental = Boolean(onlySet && onlySet.size > 0);
  const cachedStats = options.chapterStats instanceof Map
    ? options.chapterStats
    : options.chapterStats && typeof options.chapterStats === "object"
      ? new Map(Object.entries(options.chapterStats).map(([k, v]) => [Number(k), v]))
      : new Map();

  const sortedRoot = [...rootEntries].sort((a, b) => a.name.localeCompare(b.name, "zh-CN", { numeric: true }));

  for (const entry of sortedRoot) {
    const entryPath = path.join(uploadDir, entry.name);
    if (!entry.isDirectory()) {
      addIssue(issues, "UNEXPECTED_ROOT_ENTRY", entry.name, `上传扫描目录只允许放卷子文件夹；发现杂项文件/条目：${entry.name}（辅助文件应移至同级 ${FANQIE_UPLOAD.auxiliaryDirName}/）。`);
      continue;
    }
    const volMatch = FANQIE_UPLOAD.volumeDirPattern.exec(entry.name);
    if (!volMatch) {
      addIssue(issues, "INVALID_VOLUME_DIR", entry.name, `卷目录命名不符合“第N卷 卷名”：${entry.name}`);
      continue;
    }
    rootFolderCount += 1;
    const volume = { volume: Number(volMatch[1]), name: entry.name, files: 0, dir: entry.name };
    volumes.push(volume);

    const files = await readDirSafe(entryPath) ?? [];
    const sortedFiles = [...files].sort((a, b) => a.name.localeCompare(b.name, "zh-CN", { numeric: true }));
    for (const f of sortedFiles) {
      const relPath = `${entry.name}/${f.name}`;
      if (!f.isFile()) {
        addIssue(issues, "UNEXPECTED_ENTRY", relPath, `卷目录内只允许放单章 .txt 文件；发现非文件条目：${relPath}`);
        continue;
      }
      const fnMatch = FANQIE_UPLOAD.filenamePattern.exec(f.name);
      if (!fnMatch) {
        addIssue(issues, "INVALID_FILENAME", relPath, `章节文件名应为“第NNN章_短标题.txt”（三位章号、下划线分隔）：${f.name}`);
        continue;
      }
      const fileChapter = Number(fnMatch[1]);
      const fileTitle = fnMatch[2];
      volume.files += 1;

      const cached = incremental && !onlySet.has(fileChapter) ? cachedStats.get(fileChapter) : null;
      if (cached) {
        const titleAnalysis = analyzeChapterTitle(fileTitle);
        for (const msg of titleAnalysis.warnings) addIssue(issues, "STYLE_WARNING", relPath, msg, { chapter: fileChapter });
        const titleChars = titleAnalysis.titleChars;
        parsed.push({
          relPath,
          volume: entry.name,
          file: f.name,
          chapter: fileChapter,
          title: fileTitle,
          titleChars,
          chars: Number(cached.chars) || 0,
          lengthStatus: cached.lengthStatus ?? "ok",
          dashHits: Number(cached.dashHits) || 0,
          dialogueChars: Number(cached.dialogueChars) || 0,
          dialogueRatio: Number(cached.dialogueRatio) || 0,
          dialogueTurns: Number(cached.dialogueTurns) || 0,
          styleWarnings: [],
          styleRepairs: [],
          markerHits: FORBIDDEN_ENDING_MARKERS.filter((m) => fileTitle.includes(m)),
        });
        continue;
      }

      const raw = (await readFile(path.join(entryPath, f.name), "utf8")).replace(/^\uFEFF/, "");
      const lines = raw.replace(/\r\n?/g, "\n").split("\n");
      const firstLine = (lines[0] ?? "").trim();
      const firstMatch = FANQIE_UPLOAD.firstLinePattern.exec(firstLine);
      let chapter = fileChapter;
      let title = fileTitle;
      let body = "";

      if (!firstMatch) {
        addIssue(issues, "INVALID_FIRST_LINE", relPath, `首行必须为“第N章 短标题”（不带 #、不带序号前缀符号）：实际为“${firstLine.slice(0, 40)}”`);
        body = lines.slice(1).join("\n").trim();
      } else {
        const firstChapter = Number(firstMatch[1]);
        title = firstMatch[2].trim();
        body = lines.slice(1).join("\n").trim();
        if (firstChapter !== fileChapter) {
          addIssue(issues, "CHAPTER_MISMATCH", relPath, `文件名章号（第${fileChapter}章）与首行章号（第${firstChapter}章）不一致。`);
        }
        if (title !== fileTitle) {
          addIssue(issues, "TITLE_MISMATCH", relPath, `文件名短标题“${fileTitle}”与首行短标题“${title}”不一致。`);
        }
        chapter = firstChapter;
      }

      if (MARKDOWN_RESIDUE_RE.test(body) || /```|`[^`\n]+`/.test(body)) {
        addIssue(issues, "MARKDOWN_RESIDUE", relPath, "正文检测到 Markdown 残留（标题、引用、代码块、双链或加粗），上传版必须是纯文本。");
      }

      const compactBody = body.replace(/\s+/g, "");
      const chars = compactBody.length;
      const lengthStatus = chars < CHAPTER_LENGTH.hardMin ? "too_short" : chars < CHAPTER_LENGTH.targetMin ? "below_target" : chars > CHAPTER_LENGTH.hardMax ? "too_long" : "ok";
      const lengthExtra = { chars, lengthStatus, target: `${CHAPTER_LENGTH.targetMin}-${CHAPTER_LENGTH.targetMax}`, hardMin: CHAPTER_LENGTH.hardMin, hardMax: CHAPTER_LENGTH.hardMax };
      if (lengthStatus === "too_short") {
        addIssue(issues, "CHAPTER_TOO_SHORT", relPath, `正文 ${chars} 字，低于硬下限 ${CHAPTER_LENGTH.hardMin} 字（目标 ${CHAPTER_LENGTH.targetMin}–${CHAPTER_LENGTH.targetMax}）。`, lengthExtra);
      } else if (lengthStatus === "too_long") {
        addIssue(issues, "CHAPTER_TOO_LONG", relPath, `正文 ${chars} 字，超过硬上限 ${CHAPTER_LENGTH.hardMax} 字（目标 ${CHAPTER_LENGTH.targetMin}–${CHAPTER_LENGTH.targetMax}）。`, lengthExtra);
      } else if (lengthStatus === "below_target") {
        addWarning(warnings, "CHAPTER_BELOW_TARGET", relPath, `正文 ${chars} 字，低于目标下限 ${CHAPTER_LENGTH.targetMin} 但未破硬下限 ${CHAPTER_LENGTH.hardMin}。`, lengthExtra);
      }

      const style = analyzeProseStyle(body, 3, [], {
        workplace: Boolean(options.workplace),
        names: options.names ?? [],
        characterNames: options.characterNames,
        chapter,
        title,
        dialogueMode: options.dialogueMode ?? await options.dialogueModeForChapter?.(chapter),
        // Resolve final-chapter markers after all files have been parsed.
        finalChapter: options.final === true,
        customStyleRules: options.customStyleRules,
      });
      const titleWarningSet = new Set(style.title?.warnings ?? []);
      for (const msg of style.warnings) {
        if (titleWarningSet.has(msg)) {
          const titleCode = style.title.titleChars < 2
            ? "TITLE_TOO_SHORT"
            : style.title.titleChars > FANQIE_TITLE.hardMax
              ? "TITLE_OVER_HARD_MAX"
              : msg.includes("分隔符")
                ? "TITLE_DOUBLE_SEGMENT"
                : msg.includes("对称")
                  ? "TITLE_SYMMETRY"
                  : msg.includes("章回体")
                    ? "TITLE_CHAPTER_STYLE"
                  : "TITLE_INVALID";
          addIssue(issues, titleCode, relPath, msg, { chapter, titleChars: style.title.titleChars, title: style.title.pureTitle });
        } else {
          addIssue(issues, "STYLE_WARNING", relPath, msg, { chapter });
        }
      }
      auditedChapters.push(chapter);

      parsed.push({
        relPath,
        volume: entry.name,
        file: f.name,
        chapter,
        title,
        titleChars: style.title?.titleChars ?? Array.from(title).length,
        chars,
        lengthStatus,
        dashHits: style.dashHits,
        dialogueChars: style.dialogueChars,
        dialogueRatio: style.dialogueRatio,
        dialogueTurns: style.dialogueTurns,
        styleWarnings: style.warnings,
        styleAdvisories: style.advisories,
        dialogueAttributionHints: style.dialogueAttributionHints,
        styleRepairs: style.repairInstructions,
        markerHits: FORBIDDEN_ENDING_MARKERS.filter((m) => title.includes(m)),
      });
    }
  }

  parsed.sort((a, b) => a.chapter - b.chapter);
  const maxChapter = parsed.length ? Math.max(...parsed.map((c) => c.chapter)) : 0;
  const finalFlag = options.final === true;

  if (parsed.length === 0) {
    addIssue(issues, "NO_CHAPTERS", FANQIE_UPLOAD.uploadDirName, "上传目录内没有任何有效章节文件。");
  }

  // Chapter numbering: duplicates & gaps.
  const seen = new Map();
  for (const c of parsed) {
    if (!seen.has(c.chapter)) seen.set(c.chapter, []);
    seen.get(c.chapter).push(c.relPath);
    if (c.markerHits.length > 0) {
      const isDeclaredFinal = finalFlag && c.chapter === maxChapter;
      if (!isDeclaredFinal) {
        addIssue(issues, "ENDING_MARKER_FORBIDDEN", c.relPath, `短标题含大结局标记（${c.markerHits.join("、")}），但${finalFlag ? "不是已声明的全书终章" : "未通过 --final 声明为全书终章"}；非全书终章禁用。`, { chapter: c.chapter });
      }
    }
  }
  for (const [chapter, files] of [...seen.entries()].sort((a, b) => a[0] - b[0])) {
    if (files.length > 1) addIssue(issues, "DUPLICATE_CHAPTER", files.join(" | "), `第 ${chapter} 章存在重复文件：${files.join("、")}`, { chapter });
  }
  if (maxChapter > 0) {
    const missing = [];
    for (let c = 1; c <= maxChapter; c += 1) if (!seen.has(c)) missing.push(c);
    if (missing.length) addIssue(issues, "CHAPTER_GAP", FANQIE_UPLOAD.uploadDirName, `章节号不连续，缺少：${missing.map((n) => `第${n}章`).join("、")}`, { missingChapters: missing });
  }

  const totalChars = parsed.reduce((sum, c) => sum + c.chars, 0);
  const dashTotal = parsed.reduce((sum, c) => sum + c.dashHits, 0);
  const dialogueCharsTotal = parsed.reduce((sum, c) => sum + c.dialogueChars, 0);
  const avgChars = parsed.length ? Math.round(totalChars / parsed.length) : 0;
  const overallDialogueRatio = totalChars > 0 ? Number((dialogueCharsTotal / totalChars).toFixed(3)) : 0;

  if (dashTotal > DASH_LIMIT.book) {
    addIssue(issues, "BOOK_DASH_TOTAL_EXCEEDED", FANQIE_UPLOAD.uploadDirName, `全书破折号累计 ${dashTotal} 处，超过全书红线 ≤${DASH_LIMIT.book} 处。`, { dashTotal, bookLimit: DASH_LIMIT.book });
  }

  const fixHints = {
    UNEXPECTED_ROOT_ENTRY: "上传扫描目录只留卷子文件夹；目录表、整本合并 TXT、脚本、封面等移到同级 06_发布辅助/。",
    INVALID_VOLUME_DIR: "把卷目录改为「第N卷 卷名」格式（阿拉伯数字序号开头）。",
    UNEXPECTED_ENTRY: "卷目录内只保留单章 .txt 文件；把辅助文件/子目录移出上传扫描目录。",
    INVALID_FILENAME: "单章文件改名为「第NNN章_短标题.txt」（三位零填充、下划线分隔）。",
    INVALID_FIRST_LINE: "TXT 首行改为「第N章 短标题」纯文本（无 Markdown #、无多余前缀），空一行后接正文。",
    CHAPTER_MISMATCH: "统一文件名中的三位章号与首行第N章章号，全书章号连续递增。",
    TITLE_MISMATCH: "统一文件名短标题与 TXT 首行短标题，保持与内部正文标题一致。",
    TITLE_TOO_LONG: "把短标题压到 4–10 字，硬上限 12 字，改成单一事件、动作或意象，并同步更新文件名、首行与对照表。",
    TITLE_OVER_HARD_MAX: "把短标题压到 4–10 字，硬上限 12 字，改成单一事件、动作或意象，并同步更新文件名、首行与对照表。",
    TITLE_TOO_SHORT: "把标题补到至少 2 字，优先改成 4–10 字的单一事件、动作或意象。",
    TITLE_DOUBLE_SEGMENT: "删除逗号、顿号、冒号、空格等切分，把双半句合成单一事件或单一动作短标题。",
    TITLE_SYMMETRY: "删除对仗、排比或章回体结构，改成不对称的单一冲突、动作或意象短标题。",
    TITLE_CHAPTER_STYLE: "删除回、节、篇、卷等章回体标记，改成 4–10 字的单一事件、动作或意象短标题。",
    STYLE_WARNING: "按章节体检给出的原文 quote、段落号与 fixDirection 定向修复后重新运行 audit-upload。",
    MARKDOWN_RESIDUE: "剥离 #/##、引用、粗体、代码块、双链等 Markdown 残留，上传版只保留纯文本正文。",
    CHAPTER_TOO_SHORT: "对本章做定向补写：紧接最后一句补足当前章冲突/动作细节/钩子到 2000–2500 字，不重复前文、不推进下一章。",
    CHAPTER_TOO_LONG: "对本章做定向精简：删重复渲染、废话副词与解释性旁白，收紧到 2000–2500 字，保留事件因果、台词、反转与钩子。",
    ENDING_MARKER_FORBIDDEN: "非全书终章删除短标题中的大结局/完本标记；只有作者声明的全书终章才传 --final。",
    DUPLICATE_CHAPTER: "删除重复章号文件，保留唯一稳定正文对应的上传版。",
    CHAPTER_GAP: "补齐缺失章号的已提交正文与上传版，确保全书章号连续无缺口。",
    BOOK_DASH_TOTAL_EXCEEDED: "定位破折号所在章节并逐处改为句号/逗号/拆句，使全书累计 ≤4 处、单章 0 处。",
    NO_CHAPTERS: "先在 05_番茄上传版/<卷文件夹>/ 生成符合命名规则的单章 TXT。",
  };
  const repairInstructions = [];
  for (const it of issues) {
    if (it.code === "STYLE_WARNING") continue; // enriched below with quote/fix from analyzeProseStyle
    repairInstructions.push({
      severity: it.severity === "error" ? "high" : "medium",
      rule: it.code,
      file: it.path,
      chapter: it.chapter ?? undefined,
      quote: "",
      problem: it.message,
      fixDirection: fixHints[it.code] ?? "按检查信息修正对应章节/目录后重新运行 audit-upload。",
    });
  }
  for (const c of parsed) {
    for (const rep of c.styleRepairs ?? []) {
      repairInstructions.push({
        ...rep,
        file: c.relPath,
        chapter: c.chapter,
      });
    }
  }
  for (const w of warnings) {
    repairInstructions.push({
      severity: "low",
      rule: w.code,
      file: w.path,
      chapter: w.chapter ?? undefined,
      quote: "",
      problem: w.message,
      fixDirection: fixHints[w.code] ?? "按警告信息微调后重新运行 audit-upload。",
    });
  }
  const sevRank = { high: 0, medium: 1, low: 2 };
  repairInstructions.sort((a, b) => (sevRank[a.severity] ?? 9) - (sevRank[b.severity] ?? 9));
  repairInstructions.forEach((x, i) => { x.id = `U${i + 1}`; });

  return {
    ok: true,
    passed: issues.length === 0,
    ...(incremental ? { incremental: true, auditedChapters: auditedChapters.sort((a, b) => a - b) } : {}),
    platformRulesVersion: PLATFORM_RULES_VERSION,
    uploadDir,
    chapterCount: parsed.length,
    volumeCount: rootFolderCount,
    volumes: volumes.map((v) => ({ ...v })),
    stats: {
      totalChars,
      avgChars,
      dashTotal,
      bookDashLimit: DASH_LIMIT.book,
      overallDialogueRatio,
      belowTargetChapters: parsed.filter((c) => c.lengthStatus === "below_target").map((c) => c.chapter),
      declaredFinalChapter: finalFlag ? maxChapter : null,
    },
    chapters: parsed.map((c) => ({
      chapter: c.chapter,
      title: c.title,
      titleChars: c.titleChars,
      chars: c.chars,
      lengthStatus: c.lengthStatus,
      dashHits: c.dashHits,
      dialogueRatio: c.dialogueRatio,
      dialogueTurns: c.dialogueTurns,
      // Cached chapters have no reading evidence in an incremental audit.
      styleAdvisories: c.styleAdvisories ?? null,
      dialogueAttributionHints: c.dialogueAttributionHints ?? null,
      volume: c.volume,
      file: c.relPath,
    })),
    issues,
    warnings,
    repairInstructions,
    repairSummary: {
      total: repairInstructions.length,
      high: repairInstructions.filter((x) => x.severity === "high").length,
      medium: repairInstructions.filter((x) => x.severity === "medium").length,
      low: repairInstructions.filter((x) => x.severity === "low").length,
    },
  };
}
