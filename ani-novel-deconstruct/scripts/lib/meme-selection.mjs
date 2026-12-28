// The writer reads only a short, author-approved adaptation, never a network feed.
import { lstat, mkdir, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { CliError, normalizedProse, pad3, readOptional } from "./common.mjs";

export async function memeFile(novelDir, layout, name) {
  let target = novelDir;
  for (const segment of [...layout.memeRadarDir.split("/"), name]) {
    target = path.join(target, segment);
    try {
      const stat = await lstat(target);
      if (stat.isSymbolicLink() || (segment === name ? !stat.isFile() : !stat.isDirectory())) {
        throw new CliError("UNSAFE_MEME_PATH", "热梗目录及文件不能是链接或异常路径。");
      }
    } catch (err) {
      if (err.code !== "ENOENT") throw err;
    }
  }
  return target;
}

function validAdaptation(text) {
  return typeof text === "string" && text.trim() === text && normalizedProse(text).length >= 6
    && Array.from(text).length <= 120 && !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}<>]|https?:\/\/|www\./iu.test(text);
}

function chapterFile(chapter) {
  if (!Number.isSafeInteger(chapter) || chapter < 1) throw new CliError("INVALID_ARGS", "章号须为正整数。");
  return `chapter-${pad3(chapter)}.json`;
}

export async function readMemeSelection(novelDir, layout, state, chapter) {
  const raw = await readOptional(await memeFile(novelDir, layout, chapterFile(chapter)));
  if (raw === null) return null;
  let record;
  try { record = JSON.parse(raw); } catch { /* invalid record below */ }
  if (!state.novelId || record?.novelId !== state.novelId || record.chapter !== chapter ||
      record.status !== "approved" || !/^m-[a-f0-9]{12}$/.test(record.id) || !validAdaptation(record.adaptation)) {
    throw new CliError("INVALID_MEME_SELECTION", "热梗选择记录损坏或不属于本书本章，请核对原文件。");
  }
  return { chapter, id: record.id, adaptation: record.adaptation, selectedAt: record.selectedAt };
}

export async function changeMemeSelection(novelDir, layout, state, { chapter, id, adaptation, card, clear, confirm }) {
  const file = await memeFile(novelDir, layout, chapterFile(chapter));
  if (confirm !== true) throw new CliError("CONFIRM_REQUIRED", "仅在作者明确选择或撤回后传 --confirm。");
  if (!state.novelId || !Number.isSafeInteger(state.nextChapter) || chapter < state.nextChapter || state.phase === "completed") {
    throw new CliError("INVALID_MEME_CHAPTER", "请指定已建档作品尚未提交的章节。");
  }
  const current = await readMemeSelection(novelDir, layout, state, chapter);
  if (clear) {
    if (!current || current.id !== id) throw new CliError("MEME_NOT_SELECTED", "当前章节没有这项选择，请先用 show 核对。");
    await unlink(file);
    return { ok: true, cleared: true, chapter, id };
  }
  if (!card || card.id !== id) throw new CliError("MEME_NOT_FOUND", "当前快照无此编号，请重新查看候选。");
  if (!validAdaptation(adaptation) || normalizedProse(adaptation).includes(normalizedProse(card.title))) {
    throw new CliError("INVALID_ADAPTATION", "请用 6–120 字描述本章原创动作或对白机制，去掉原题、链接和换行。");
  }
  const selectedAt = new Date().toISOString();
  const record = { novelId: state.novelId, chapter, id, status: "approved", adaptation, selectedAt };
  await mkdir(path.dirname(file), { recursive: true });
  try {
    // Never replace a prior author choice, including concurrent choices.
    await writeFile(file, JSON.stringify(record, null, 2) + "\n", { encoding: "utf8", flag: "wx" });
  } catch (err) {
    if (err.code !== "EEXIST") throw err;
    throw new CliError("MEME_ALREADY_SELECTED", "本章已有选择，替换前请核对并撤回原选择。");
  }
  return { ok: true, chapter, id, adaptation, selectedAt };
}
