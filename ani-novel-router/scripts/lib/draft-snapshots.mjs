// Draft / rejected-candidate snapshots (P2). Stable chapters remain protected by commit gates;
// these snapshots only preserve drafts and non-selected candidates for comparison/audit.

import { mkdir, readdir, readFile, unlink } from "node:fs/promises";
import path from "node:path";
import { CliError, atomicWrite, contentHash, pad3, readOptional } from "./common.mjs";

export const DEFAULT_DRAFT_SNAPSHOT_KEEP = 10;

function chapterDir(novelDir, layout, chapter) {
  return path.join(novelDir, layout.versionsRootRel, `chapter-${pad3(chapter)}`);
}

function relPath(layout, chapter, file) {
  return `${layout.versionsRootRel}/chapter-${pad3(chapter)}/${file}`;
}

async function readMeta(dir, chapter) {
  const raw = await readOptional(path.join(dir, "meta.json"));
  if (!raw) return { schemaVersion: 1, chapter, attempts: [] };
  try {
    const parsed = JSON.parse(raw);
    return { schemaVersion: 1, chapter, attempts: Array.isArray(parsed?.attempts) ? parsed.attempts : [] };
  } catch {
    return { schemaVersion: 1, chapter, attempts: [] };
  }
}

export async function saveDraftSnapshot(novelDir, layout, {
  chapter,
  draft,
  reason = "manual",
  failureCode = null,
  source = "manual",
  metadata = {},
  keep = DEFAULT_DRAFT_SNAPSHOT_KEEP,
} = {}) {
  const num = Number(chapter);
  if (!Number.isInteger(num) || num < 1) throw new CliError("INVALID_ARGS", `快照章号必须为正整数：${chapter}`);
  const text = String(draft ?? "");
  if (!text.trim()) throw new CliError("DRAFT_EMPTY", "不能保存空草稿快照。");
  const keepN = Math.max(1, Math.min(50, Math.floor(Number(keep) || DEFAULT_DRAFT_SNAPSHOT_KEEP)));
  const dir = chapterDir(novelDir, layout, num);
  await mkdir(dir, { recursive: true });
  const meta = await readMeta(dir, num);
  const attempts = [...meta.attempts].sort((a, b) => Number(a.attempt) - Number(b.attempt));
  const nextAttempt = attempts.length ? Math.max(...attempts.map((a) => Number(a.attempt) || 0)) + 1 : 1;
  const file = `attempt-${pad3(nextAttempt)}.md`;
  await atomicWrite(path.join(dir, file), `${text.trimEnd()}\n`);
  const record = {
    chapter: num,
    attempt: nextAttempt,
    file,
    createdAt: new Date().toISOString(),
    reason: String(reason ?? "manual").trim().slice(0, 160) || "manual",
    failureCode: failureCode ? String(failureCode).slice(0, 80) : null,
    source: String(source ?? "manual").trim().slice(0, 60) || "manual",
    chars: text.replace(/\s+/g, "").length,
    sha256: contentHash(text),
    ...(metadata && typeof metadata === "object" ? metadata : {}),
  };
  attempts.push(record);
  const pruned = [];
  while (attempts.length > keepN) {
    const removed = attempts.shift();
    pruned.push(removed.attempt);
    if (removed?.file) await unlink(path.join(dir, removed.file)).catch(() => undefined);
  }
  const nextMeta = { schemaVersion: 1, chapter: num, updatedAt: new Date().toISOString(), attempts };
  await atomicWrite(path.join(dir, "meta.json"), `${JSON.stringify(nextMeta, null, 2)}\n`);
  return {
    ok: true,
    chapter: num,
    attempt: nextAttempt,
    path: relPath(layout, num, file),
    metaPath: relPath(layout, num, "meta.json"),
    pruned,
    record,
  };
}

export async function listDraftSnapshots(novelDir, layout, { chapter = null } = {}) {
  const root = path.join(novelDir, layout.versionsRootRel);
  let entries = [];
  try { entries = await readdir(root, { withFileTypes: true }); } catch (err) { if (err?.code !== "ENOENT") throw err; }
  const wanted = chapter !== null && chapter !== undefined ? Number(chapter) : null;
  if (wanted !== null && (!Number.isInteger(wanted) || wanted < 1)) throw new CliError("INVALID_ARGS", `章节号必须为正整数：${chapter}`);
  const dirs = entries
    .filter((e) => e.isDirectory())
    .map((e) => ({ name: e.name, m: /^chapter-(\d+)$/.exec(e.name) }))
    .filter((x) => x.m && (wanted === null || Number(x.m[1]) === wanted))
    .sort((a, b) => Number(a.m[1]) - Number(b.m[1]));
  const drafts = [];
  for (const d of dirs) {
    const n = Number(d.m[1]);
    const meta = await readMeta(path.join(root, d.name), n);
    for (const rec of [...meta.attempts].sort((a, b) => Number(b.attempt) - Number(a.attempt))) {
      drafts.push({ chapter: n, ...rec, path: relPath(layout, n, rec.file) });
    }
  }
  drafts.sort((a, b) => String(b.createdAt ?? "").localeCompare(String(a.createdAt ?? "")) || Number(b.chapter) - Number(a.chapter) || Number(b.attempt) - Number(a.attempt));
  return { ok: true, versionsRoot: layout.versionsRootRel, total: drafts.length, drafts };
}

export async function getDraftSnapshot(novelDir, layout, { chapter, attempt = null } = {}) {
  const num = Number(chapter);
  if (!Number.isInteger(num) || num < 1) throw new CliError("INVALID_ARGS", `章节号必须为正整数：${chapter}`);
  const dir = chapterDir(novelDir, layout, num);
  const meta = await readMeta(dir, num);
  if (!meta.attempts.length) throw new CliError("DRAFT_SNAPSHOT_NOT_FOUND", `第 ${num} 章没有草稿快照。`);
  let rec;
  if (attempt === null || attempt === undefined) {
    rec = [...meta.attempts].sort((a, b) => Number(b.attempt) - Number(a.attempt))[0];
  } else {
    const a = Number(attempt);
    if (!Number.isInteger(a) || a < 1) throw new CliError("INVALID_ARGS", "--attempt 须为正整数");
    rec = meta.attempts.find((x) => Number(x.attempt) === a);
    if (!rec) throw new CliError("DRAFT_SNAPSHOT_NOT_FOUND", `第 ${num} 章没有 attempt=${a} 的草稿快照。`);
  }
  const raw = await readFile(path.join(dir, rec.file), "utf8");
  return { ok: true, chapter: num, ...rec, path: relPath(layout, num, rec.file), content: raw };
}
