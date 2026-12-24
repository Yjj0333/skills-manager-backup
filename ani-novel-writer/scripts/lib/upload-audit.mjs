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
import { analyzeProseStyle } from "./prose-style.mjs";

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
  let rootFolderCount = 0;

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

      const titleChars = Array.from(title).length;
      if (titleChars > FANQIE_TITLE.platformLimit) {
        addIssue(issues, "TITLE_TOO_LONG", relPath, `短标题 ${titleChars} 字，超过番茄 ${FANQIE_TITLE.platformLimit} 字截断线（硬上限 ${FANQIE_TITLE.hardMax}）：${title}`, { titleChars });
      } else if (titleChars > FANQIE_TITLE.hardMax) {
        addIssue(issues, "TITLE_OVER_HARD_MAX", relPath, `短标题 ${titleChars} 字，超过硬上限 ${FANQIE_TITLE.hardMax} 字：${title}`, { titleChars });
      } else if (titleChars > FANQIE_TITLE.targetMax) {
        addWarning(warnings, "TITLE_ABOVE_TARGET", relPath, `短标题 ${titleChars} 字，高于建议区间 ${FANQIE_TITLE.min}–${FANQIE_TITLE.targetMax} 字但未超硬上限 ${FANQIE_TITLE.hardMax}：${title}`, { titleChars });
      } else if (titleChars < FANQIE_TITLE.min) {
        addWarning(warnings, "TITLE_TOO_SHORT", relPath, `短标题 ${titleChars} 字，低于建议下限 ${FANQIE_TITLE.min} 字：${title}`, { titleChars });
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
        chapter,
      });
      for (const msg of style.warnings) {
        addIssue(issues, "STYLE_WARNING", relPath, msg, { chapter });
      }

      parsed.push({
        relPath,
        volume: entry.name,
        file: f.name,
        chapter,
        title,
        titleChars,
        chars,
        lengthStatus,
        dashHits: style.dashHits,
        dialogueChars: style.dialogueChars,
        dialogueRatio: style.dialogueRatio,
        styleWarnings: style.warnings,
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

  return {
    ok: true,
    passed: issues.length === 0,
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
      volume: c.volume,
      file: c.relPath,
    })),
    issues,
    warnings,
  };
}
