// 整卷全自动流水线的确定性状态机：start/next/submit/review/close 等命令共用。
// 设计原则：规则不由子智能体“自觉”执行，所有门禁都落在这里 + 既有 commit-chapter / audit-upload。

import { randomUUID } from "node:crypto";
import { mkdir, open, readFile, stat, unlink } from "node:fs/promises";
import path from "node:path";
import { autoHints } from "./meme-writing.mjs";
import {
  CliError,
  atomicWrite,
  contentHash,
  normalizedProse,
  pad3,
  parseJsonOrYaml,
  readOptional,
  stripFrontmatter,
} from "./common.mjs";
import { collectEntityNames } from "./entity-names.mjs";
import {
  assembleChapterContext,
  chapterDialogueModeResolver,
  evaluateCriticBloat,
  listNovelDiskFiles,
  loadState,
  chapterPlanNumbers,
  parseDialogueModeOverride,
} from "./novel-store.mjs";
import { cleanDraft } from "./draft-cleaning.mjs";
import {
  CHAPTER_LENGTH,
  DASH_LIMIT,
  FANQIE_TITLE,
  FANQIE_UPLOAD,
  FORBIDDEN_ENDING_MARKERS,
} from "./platform-rules.mjs";
import { analyzeChapterTitle, analyzeProseStyle } from "./prose-style.mjs";
import { parseYaml, stringifyYaml } from "./simple-yaml.mjs";
import { auditFanqieUpload } from "./upload-audit.mjs";
import { applyVerifierToCritic, needsVerifier } from "./verifier.mjs";
import { saveDraftSnapshot } from "./draft-snapshots.mjs";

export const AUTORUN_DIR_REL = ".ani-novel/autorun";
const LOCK_STALE_MS = 10 * 60 * 1000;
const DEFAULT_REVIEW_EVERY = 10;
const DEFAULT_MAX_REPAIR = 2;
const DEFAULT_MAX_REVIEW_FIX = 2;
const DEFAULT_OVERLAP_WINDOW = 10;
const REPAIRABLE_COMMIT_CODES = new Set([
  "CHAPTER_STYLE_REJECTED",
  "CHAPTER_LENGTH_OUT_OF_RANGE",
  "CHAPTER_OVERLAP_EXCEEDED",
  "CHAPTER_NOT_ACCEPTED",
  "ACTUAL_TENSION_INVALID",
  "CHARACTER_PROFILE_INVALID",
  "LEDGER_INVALID",
  "CHAPTER_EMPTY",
  "CRITIC_NOT_ACCEPTED",
]);
const REVIEW_SEVERITIES = ["critical", "high", "medium", "low"];

function autorunDir(novelDir) {
  return path.join(novelDir, ...AUTORUN_DIR_REL.split("/"));
}

function runPath(novelDir, volume) {
  return path.join(autorunDir(novelDir), `volume-${pad3(volume)}.yaml`);
}

function relFromNovel(novelDir, absPath) {
  return path.relative(novelDir, absPath).replaceAll("\\", "/");
}

function isWorkplaceGenre(genre) {
  return typeof genre === "string" && /workplace|职场/i.test(genre);
}

// ---------------------------------------------------------------------------
// 锁与运行记录读写
// ---------------------------------------------------------------------------

export async function withAutoVolumeLock(novelDir, fn) {
  const dir = autorunDir(novelDir);
  await mkdir(dir, { recursive: true });
  const lockPath = path.join(dir, ".lock");
  let handle = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      handle = await open(lockPath, "wx");
      break;
    } catch (err) {
      if (err?.code !== "EEXIST") throw err;
      let fresh = false;
      try {
        const st = await stat(lockPath);
        fresh = Date.now() - st.mtimeMs < LOCK_STALE_MS;
      } catch {
        fresh = false;
      }
      if (fresh) {
        throw new CliError(
          "AUTO_VOLUME_LOCKED",
          "检测到另一个 auto-volume 命令正在运行（.ani-novel/autorun/.lock 未过期）。若确认没有并发进程，可在锁文件超过 10 分钟后重试，或手动删除锁文件。",
          { lockPath: relFromNovel(novelDir, lockPath) },
          2,
        );
      }
      await unlink(lockPath).catch(() => {});
    }
  }
  if (!handle) {
    throw new CliError("AUTO_VOLUME_LOCKED", "无法获取 auto-volume 运行锁。", { lockPath: relFromNovel(novelDir, lockPath) }, 2);
  }
  try {
    await handle.writeFile(JSON.stringify({ pid: process.pid, at: new Date().toISOString() }), "utf8");
    return await fn();
  } finally {
    await handle.close().catch(() => {});
    await unlink(lockPath).catch(() => {});
  }
}

async function readRun(novelDir, volume) {
  const raw = await readOptional(runPath(novelDir, volume));
  if (raw === null) return null;
  let run;
  try {
    run = parseYaml(raw);
  } catch (err) {
    throw new CliError("AUTO_VOLUME_STATE_INVALID", `自动运行记录 ${AUTORUN_DIR_REL}/volume-${pad3(volume)}.yaml 解析失败：${err.message}`);
  }
  if (!run || typeof run !== "object") {
    throw new CliError("AUTO_VOLUME_STATE_INVALID", `自动运行记录 ${AUTORUN_DIR_REL}/volume-${pad3(volume)}.yaml 结构无效。`);
  }
  run.policy ??= {};
  run.policy.reviewEvery ??= DEFAULT_REVIEW_EVERY;
  run.policy.maxRepair ??= DEFAULT_MAX_REPAIR;
  run.policy.overlapWindow ??= DEFAULT_OVERLAP_WINDOW;
  run.policy.strictTension = Boolean(run.policy.strictTension);
  run.policy.maxChapters ??= 0;
  run.policy.finalVolume = Boolean(run.policy.finalVolume);
  run.policy.autoFixReview ??= true;
  run.policy.maxReviewFix ??= DEFAULT_MAX_REVIEW_FIX;
  run.lastContextStaticDigest ??= null;
  run.reviewFixAttempts ??= {};
  run.lastPendingFix ??= null;
  run.chapters ??= [];
  run.reviews ??= [];
  run.lastIssues ??= [];
  run.cursor ??= { chapter: 1, stage: "write", attempt: 0 };
  return run;
}

async function writeRun(novelDir, run) {
  const now = new Date().toISOString();
  if (!run.createdAt) run.createdAt = now;
  run.updatedAt = now;
  await mkdir(autorunDir(novelDir), { recursive: true });
  await atomicWrite(runPath(novelDir, run.volume), stringifyYaml(run));
}

async function resolveRun(novelDir, opts = {}) {
  const { state, layout } = await loadState(novelDir);
  const volume = opts.volume !== undefined ? parsePositiveInt(opts.volume, "--volume") : state.currentVolume;
  const run = await readRun(novelDir, volume);
  if (!run) {
    throw new CliError(
      "AUTO_VOLUME_NOT_STARTED",
      `第 ${volume} 卷尚未启动 auto-volume。先运行 auto-volume preflight 检查，再执行 auto-volume start <novel-dir> --volume ${volume} --confirm。`,
      { volume },
      2,
    );
  }
  return { state, layout, run };
}

function parsePositiveInt(value, flagName) {
  const n = Math.floor(Number(value));
  if (!Number.isFinite(n) || n < 1) throw new CliError("INVALID_ARGS", `${flagName} 须为正整数（收到：${value}）`);
  return n;
}

function parseNonNegativeInt(value, flagName) {
  const n = Math.floor(Number(value));
  if (!Number.isFinite(n) || n < 0) throw new CliError("INVALID_ARGS", `${flagName} 须为非负整数（收到：${value}）`);
  return n;
}

function blockRun(run, reason, message, extra = {}) {
  run.status = "blocked";
  run.pausedReason = reason;
  run.cursor.stage = "blocked";
  run.lastIssues = [message, ...(Array.isArray(extra.issues) ? extra.issues : [])].filter(Boolean).slice(0, 30);
  const { issues: _issues, ...rest } = extra;
  run.lastError = { reason, message, at: new Date().toISOString(), ...rest };
}

// ---------------------------------------------------------------------------
// 卷计划 / 卷名 / 上传版辅助
// ---------------------------------------------------------------------------

function extractVolumeName(planText, volume, override) {
  let name = typeof override === "string" && override.trim() ? override.trim() : "";
  if (!name) {
    const firstHeading = String(planText ?? "").split(/\r?\n/).find((line) => /^#\s+/.test(line));
    if (firstHeading) {
      const cleaned = firstHeading.replace(/^#\s+/, "").trim();
      const m = cleaned.match(/^第\s*[\d零〇一二两三四五六七八九十百千]+\s*卷(?:\s*[：:·\-—]\s*|\s+)?(.+)$/);
      if (m) name = m[1].trim();
    }
  }
  if (!name) return null;
  name = name.replace(/[<>:"/\\|?*\x00-\x1f]/g, "").replace(/\s+/g, " ").trim();
  if (!name) return null;
  const full = name.match(/^第\s*(\d+)\s*卷\s+(.+)$/);
  if (full) {
    const n = Number(full[1]);
    const label = full[2].trim();
    if (n !== volume || !label) return null;
    return `第${volume}卷 ${label}`;
  }
  return `第${volume}卷 ${name}`;
}

function toPlainUploadBody(raw, chapter) {
  let body = stripFrontmatter(String(raw ?? "")).replace(/\r\n?/g, "\n").trim();
  body = body.replace(/^#{1,6}\s*第\s*\d+\s*章[^\n]*\n+/, "");
  body = body.replace(/^#{1,6}\s+/gm, "");
  body = body.replace(/\*\*([^*\n]+)\*\*/g, "$1").replace(/`([^`\n]+)`/g, "$1");
  return body.trim();
}

function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

async function upsertUploadTable(novelDir, row) {
  const tablePath = path.join(novelDir, FANQIE_UPLOAD.auxiliaryDirName, "目录与分章对照表.md");
  const header = [
    "# 目录与分章对照表",
    "",
    "| 卷文件夹 | 全局章号 | 短标题 | 标题字数 | 单章正文字数 | TXT 文件名 | TXT 首行 |",
    "| --- | --- | --- | --- | --- | --- | --- |",
  ].join("\n");
  const existing = await readOptional(tablePath);
  const rows = [];
  if (existing) {
    for (const line of existing.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed.startsWith("|")) continue;
      if (/^\|\s*:?-{2,}/.test(trimmed)) continue;
      if (trimmed.includes("卷文件夹") && trimmed.includes("短标题")) continue;
      rows.push(trimmed);
    }
  }
  const columns = [
    row.volumeFolder,
    row.chapter,
    row.title,
    row.titleChars,
    row.chars,
    row.fileName,
    row.firstLine,
  ].map((v) => String(v).replace(/\|/g, "\\|").replace(/\n/g, " ").trim());
  const newRow = `| ${columns.join(" | ")} |`;
  const chapterNumRe = new RegExp(`^\\|\\s*[^|]+\\|\\s*${row.chapter}\\s*\\|`);
  const folderRe = new RegExp(`^\\|\\s*${escapeRegExp(row.volumeFolder)}\\s*\\|`);
  const kept = rows.filter((line) => !(folderRe.test(line) && chapterNumRe.test(line)) && !chapterNumRe.test(line));
  kept.push(newRow);
  kept.sort((a, b) => {
    const an = Number(a.split("|")[2]?.trim() ?? 0);
    const bn = Number(b.split("|")[2]?.trim() ?? 0);
    return an - bn;
  });
  await mkdir(path.dirname(tablePath), { recursive: true });
  await atomicWrite(tablePath, `${header}\n${kept.join("\n")}\n`);
  return tablePath;
}

async function auditUpload(novelDir, state, layout, { final = false, onlyChapters = null, chapterStats = null, dialogueModeForChapter = null } = {}) {
  const collected = await collectEntityNames(novelDir, { state, layout });
  return auditFanqieUpload(novelDir, {
    workplace: isWorkplaceGenre(state.genre),
    names: collected.names,
    characterNames: collected.characters,
    dialogueModeForChapter: dialogueModeForChapter ?? chapterDialogueModeResolver(novelDir, state, layout),
    customStyleRules: state.customStyleRules,
    final,
    ...(onlyChapters ? { onlyChapters } : {}),
    ...(chapterStats ? { chapterStats } : {}),
  });
}

function buildChapterStatsMap(run) {
  const map = new Map();
  for (const c of run.chapters ?? []) {
    if (!Number.isInteger(c?.chapter)) continue;
    map.set(c.chapter, {
      chars: c.chars,
      dashHits: c.dashHits,
      dialogueChars: c.dialogueChars,
      dialogueRatio: c.dialogueRatio,
      dialogueTurns: c.dialogueTurns,
      lengthStatus: c.lengthStatus,
    });
  }
  return map;
}

function summarizeAudit(audit) {
  return {
    passed: audit.passed,
    ...(audit.incremental ? { incremental: true } : {}),
    chapterCount: audit.chapterCount,
    volumeCount: audit.volumeCount,
    issueCount: audit.issues.length,
    warningCount: audit.warnings.length,
    issueCodes: [...new Set(audit.issues.map((i) => i.code))],
    stats: audit.stats,
  };
}

// ---------------------------------------------------------------------------
// 前置检查
// ---------------------------------------------------------------------------

async function inspectVolume(novelDir, opts = {}) {
  const { state, layout } = await loadState(novelDir);
  const volume = opts.volume !== undefined ? parsePositiveInt(opts.volume, "--volume") : state.currentVolume;
  const checks = [];
  const add = (id, ok, message) => checks.push({ id, ok: Boolean(ok), message });

  add("scope_long", state.scope === "long", state.scope === "long" ? "长篇分卷模式（scope: long）" : `auto-volume 仅支持 scope: long；当前 scope=${state.scope}（短篇无分卷流程，请走原单篇路径）`);
  add("phase_writing", state.phase === "writing", state.phase === "writing" ? "作品处于 writing 阶段" : `作品当前 phase=${state.phase}，需先完成立项/蓝图并进入 writing`);
  add("volume_current", volume === state.currentVolume, volume === state.currentVolume ? `目标卷为当前卷（第 ${volume} 卷）` : `只能对当前卷（第 ${state.currentVolume} 卷）运行 auto-volume，收到第 ${volume} 卷`);
  add(
    "approval_mode",
    state.approvalMode !== "autonomous_opening",
    state.approvalMode !== "autonomous_opening" ? "审批模式为 milestone" : "approvalMode 仍为 autonomous_opening（仅授权自动写 1–3 章），请先回到 milestone 再启动整卷自动化",
  );

  const vpRel = layout.volumePlanRel(volume);
  const vcRel = layout.volumeCurveRel(volume);
  const vpRaw = await readOptional(path.join(novelDir, vpRel));
  const vcRaw = await readOptional(path.join(novelDir, vcRel));
  add("volume_plan_exists", vpRaw !== null, vpRaw !== null ? `卷计划存在：${vpRel}` : `缺少卷计划 ${vpRel}`);
  add("volume_curve_exists", vcRaw !== null, vcRaw !== null ? `分卷张力曲线存在：${vcRel}` : `缺少分卷张力曲线 ${vcRel}`);

  let planNumbers = [];
  let volumeName = null;
  let planHash = null;
  let curveHash = null;
  let curve = null;
  let curveCovers = false;

  if (vpRaw !== null) {
    planHash = contentHash(vpRaw);
    const heads = chapterPlanNumbers(vpRaw);
    const sorted = [...heads].sort((a, b) => a - b);
    const unique = new Set(heads).size === heads.length;
    const contiguous = heads.length > 0 && unique && sorted.every((n, idx) => n === sorted[0] + idx);
    add("chapter_cards", heads.length > 0, heads.length > 0 ? `卷计划含 ${heads.length} 张章节卡（第 ${sorted[0]}–${sorted[sorted.length - 1]} 章）` : "卷计划中未解析到任何章节卡（需使用 '## 第 N 章' 标题）");
    add("cards_contiguous", contiguous, contiguous ? "章节卡章号连续无重复" : "章节卡章号必须唯一且连续（auto-volume 按卷计划顺序逐章推进）");
    planNumbers = sorted;
    volumeName = extractVolumeName(vpRaw, volume, opts.volumeName);
    add("volume_name", Boolean(volumeName), volumeName ? `上传版卷目录：${volumeName}` : "无法从卷计划首行解析卷名（如 '# 第一卷：旧仓翻盘'），请用 --volume-name 指定卷名");
  }
  if (vcRaw !== null) {
    curveHash = contentHash(vcRaw);
    try {
      curve = parseYaml(vcRaw);
      add("volume_curve_parsable", Boolean(curve), "分卷张力曲线可解析");
    } catch (err) {
      add("volume_curve_parsable", false, `分卷张力曲线解析失败：${err.message}`);
    }
    if (curve && planNumbers.length) {
      const curveChapters = (curve.points ?? []).map((p) => p.chapter).filter(Number.isInteger);
      curveCovers = curveChapters.length === planNumbers.length && planNumbers.every((n, idx) => curveChapters[idx] === n);
      add("curve_covers_cards", curveCovers, curveCovers ? "张力曲线与章节卡逐章一一对应" : "分卷张力曲线的节点必须按顺序覆盖全部章节卡章号");
    }
  }

  const confirmedValid = Boolean(
    state.confirmedPlan &&
    state.confirmedPlan.volume === volume &&
    planHash && curveHash &&
    state.confirmedPlan.planSha256 === planHash &&
    state.confirmedPlan.curveSha256 === curveHash,
  );
  add(
    "plan_confirmed",
    confirmedValid,
    confirmedValid ? "当前卷计划与张力曲线已由作者确认（confirmedPlan 有效）" : "当前卷计划/张力曲线未确认或确认后已变动，请作者确认后运行 sync-hashes <novel-dir> --confirm-plan",
  );

  const minPlanned = planNumbers[0];
  const atStart = minPlanned !== undefined && state.nextChapter === minPlanned;
  add(
    "at_volume_start",
    atStart,
    atStart ? `下一章为第 ${minPlanned} 章，与本卷首章一致` : `auto-volume 需从本卷第一章尚未提交时启动（state.nextChapter=${state.nextChapter}，本卷首章=${minPlanned ?? "?"}）；本卷已有已提交章节时无法接续全自动流程`,
  );

  const existing = await readRun(novelDir, volume).catch(() => null);
  const noActiveRun = !existing || existing.status === "aborted";
  add(
    "no_active_run",
    noActiveRun,
    noActiveRun ? (existing ? "存在已中止的旧运行，可重新 starting 覆盖" : "尚无进行中的自动运行记录") : `第 ${volume} 卷已存在自动运行记录（status=${existing.status}, runId=${existing.runId}），如需重跑请先 abort 或换卷`,
  );

  const failed = checks.filter((c) => !c.ok);
  return {
    state,
    layout,
    volume,
    volumeName,
    volumeDirName: volumeName,
    planRel: vpRel,
    curveRel: vcRel,
    planSha256: planHash,
    curveSha256: curveHash,
    curve,
    plannedChapters: planNumbers,
    checks,
    ready: failed.length === 0,
    existingRun: existing,
  };
}

export async function autoPreflight(novelDir, opts = {}) {
  const inspected = await inspectVolume(novelDir, opts);
  const { state, layout, ...rest } = inspected;
  return {
    ok: true,
    ready: inspected.ready,
    volume: inspected.volume,
    volumeName: inspected.volumeDirName,
    planRel: inspected.planRel,
    curveRel: inspected.curveRel,
    plannedChapters: inspected.plannedChapters,
    nextChapter: state.nextChapter,
    checks: inspected.checks,
    policyDefaults: {
      reviewEvery: DEFAULT_REVIEW_EVERY,
      maxRepair: DEFAULT_MAX_REPAIR,
      overlapWindow: DEFAULT_OVERLAP_WINDOW,
      strictTension: false,
      maxChapters: 0,
      finalVolume: false,
    },
    nextCommand: inspected.ready
      ? `auto-volume start <novel-dir> --volume ${inspected.volume} --confirm`
      : "按 checks 中未通过项修复后重跑 preflight",
  };
}

export async function autoStart(novelDir, opts = {}, deps = {}) {
  if (opts.confirm !== true) {
    throw new CliError(
      "CONFIRMATION_REQUIRED",
      "整卷全自动会连续写章、复审并停在卷末等待作者，必须由作者显式加 --confirm 启动；并确保已运行 sync-hashes --confirm-plan 确认当前卷计划与张力曲线。",
      undefined,
      2,
    );
  }
  const inspected = await inspectVolume(novelDir, opts);
  if (!inspected.ready) {
    throw new CliError(
      "AUTO_VOLUME_PREFLIGHT_FAILED",
      `启动前检查未通过（${inspected.checks.filter((c) => !c.ok).length} 项）：${inspected.checks.filter((c) => !c.ok).map((c) => c.message).join("；")}`,
      { checks: inspected.checks },
      2,
    );
  }
  const reviewEvery = opts["review-every"] !== undefined ? parsePositiveInt(opts["review-every"], "--review-every") : DEFAULT_REVIEW_EVERY;
  const maxRepair = opts["max-repair"] !== undefined ? parseNonNegativeInt(opts["max-repair"], "--max-repair") : DEFAULT_MAX_REPAIR;
  let overlapWindow = DEFAULT_OVERLAP_WINDOW;
  if (opts["overlap-window"] !== undefined) {
    if (opts["overlap-window"] === "all") overlapWindow = "all";
    else overlapWindow = parsePositiveInt(opts["overlap-window"], "--overlap-window");
  }
  const maxChapters = opts["max-chapters"] !== undefined ? parseNonNegativeInt(opts["max-chapters"], "--max-chapters") : 0;
  const strictTension = opts["strict-tension"] === true;
  const finalVolume = opts["final-volume"] === true;
  const verifyHigh = opts["verify-high"] === true;
  const autoFixReview = opts["no-auto-fix-review"] !== true;
  const maxReviewFix = opts["max-review-fix"] !== undefined ? parseNonNegativeInt(opts["max-review-fix"], "--max-review-fix") : DEFAULT_MAX_REVIEW_FIX;

  const now = new Date().toISOString();
  const run = {
    schemaVersion: 1,
    kind: "auto-volume-run",
    runId: randomUUID(),
    volume: inspected.volume,
    volumeName: inspected.volumeDirName,
    volumePlanRel: inspected.planRel,
    volumeCurveRel: inspected.curveRel,
    planHashes: {
      planSha256: inspected.planSha256,
      curveSha256: inspected.curveSha256,
    },
    plannedChapters: inspected.plannedChapters,
    policy: {
      reviewEvery,
      maxRepair,
      overlapWindow,
      strictTension,
      maxChapters,
      finalVolume,
      verifyHigh,
      autoFixReview,
      maxReviewFix,
    },
    status: "running",
    cursor: {
      chapter: inspected.plannedChapters[0],
      stage: "write",
      attempt: 0,
    },
    chapters: [],
    reviews: [],
    reviewFixAttempts: {},
    lastPendingFix: null,
    lastIssues: [],
    lastAudit: null,
    pausedReason: null,
    createdAt: now,
    updatedAt: now,
  };
  await writeRun(novelDir, run);
  return {
    ok: true,
    action: "write",
    status: run.status,
    runId: run.runId,
    volume: run.volume,
    volumeName: run.volumeName,
    plannedChapters: run.plannedChapters,
    policy: run.policy,
    cursor: run.cursor,
    runFile: `${AUTORUN_DIR_REL}/volume-${pad3(run.volume)}.yaml`,
    hint: `运行 auto-volume next ${novelDir} 获取当前动作；每章按 next → Writer/Critic → submit 循环。`,
  };
}

// ---------------------------------------------------------------------------
// 节点复审辅助
// ---------------------------------------------------------------------------

export async function chapterHashesFor(novelDir, layout, chapters) {
  const diskFiles = await listNovelDiskFiles(novelDir, layout);
  const hashes = {};
  for (const ch of chapters) {
    const rel = layout.findChapterRel(diskFiles, ch);
    if (!rel) {
      hashes[ch] = null;
      continue;
    }
    const raw = await readOptional(path.join(novelDir, rel));
    hashes[ch] = raw === null ? null : contentHash(raw);
  }
  return hashes;
}

function reviewIsValid(review, currentHashes) {
  if (!review || !review.chapterHashes || typeof review.chapterHashes !== "object") return false;
  const entries = Object.entries(review.chapterHashes);
  if (entries.length === 0) return false;
  return entries.every(([ch, hash]) => Boolean(hash) && currentHashes[ch] === hash);
}

async function computePendingReview(novelDir, layout, run, { planned, currentHashes }) {
  const completed = run.chapters.length;
  const total = planned.length;
  if (completed === 0 || total === 0) return null;
  const reviewEvery = Number(run.policy.reviewEvery ?? DEFAULT_REVIEW_EVERY);
  if (completed < total && reviewEvery > 0 && completed % reviewEvery === 0) {
    const from = planned[completed - reviewEvery];
    const to = planned[completed - 1];
    const passed = run.reviews.some(
      (r) => r.scope === "batch" && r.passed && r.from === from && r.to === to && reviewIsValid(r, currentHashes),
    );
    if (!passed) {
      return {
        scope: "batch",
        from,
        to,
        reason: `已完成 ${completed}/${total} 章，达到每 ${reviewEvery} 章节点复审`,
        hint: `在此每 ${reviewEvery} 章节点派发独立只读 Critic 子智能体分批审查 ${from}–${to} 章并核验证据，产出 report.json 后回写。`,
        command: `auto-volume review <novel-dir> --scope batch --from ${from} --to ${to} --report <report.json>`,
      };
    }
  }
  if (completed === total) {
    const from = planned[0];
    const to = planned[total - 1];
    const passed = run.reviews.some(
      (r) => r.scope === "volume" && r.passed && r.from === from && r.to === to && reviewIsValid(r, currentHashes),
    );
    if (!passed) {
      return {
        scope: "volume",
        from,
        to,
        reason: "本卷全部章节已提交，进入卷末复审",
        hint: `在卷末节点派发独立只读 Critic 子智能体分批复审 ${from}–${to} 章并核验证据，产出 report.json 后回写。`,
        command: `auto-volume review <novel-dir> --scope volume --from ${from} --to ${to} --report <report.json>`,
      };
    }
  }
  return null;
}

async function verifyPlanHashes(novelDir, run) {
  const vpRaw = await readOptional(path.join(novelDir, run.volumePlanRel));
  const vcRaw = await readOptional(path.join(novelDir, run.volumeCurveRel));
  if (vpRaw === null || vcRaw === null) {
    return { ok: false, message: `卷计划或分卷张力曲线文件缺失（${run.volumePlanRel} / ${run.volumeCurveRel}）。` };
  }
  if (contentHash(vpRaw) !== run.planHashes.planSha256 || contentHash(vcRaw) !== run.planHashes.curveSha256) {
    return {
      ok: false,
      message: "卷计划或分卷张力曲线在 auto-volume 运行期间发生变化（哈希不匹配），自动流程已停止；请作者确认新计划后 abort 旧运行并重新 start。",
    };
  }
  return { ok: true, vpRaw, vcRaw };
}

// ---------------------------------------------------------------------------
// next：状态机当前动作
// ---------------------------------------------------------------------------

async function evaluateNext(novelDir, state, layout, run, { persist = true } = {}) {
  const base = {
    ok: true,
    runId: run.runId,
    volume: run.volume,
    volumeName: run.volumeName,
    status: run.status,
    pausedReason: run.pausedReason ?? null,
    completedChapters: run.chapters.length,
    cursor: { ...run.cursor },
  };

  if (run.status !== "running") {
    return {
      ...base,
      action: run.status,
      message: run.status === "paused"
        ? `自动运行已暂停（${run.pausedReason ?? "原因未记录"}），作者确认后运行 auto-volume resume <novel-dir>。`
        : run.status === "blocked"
          ? `自动运行已阻断（${run.pausedReason ?? "原因未记录"}），请按 lastIssues / 报告修复后显式 resume 或 abort。`
          : run.status === "awaiting_author"
            ? "本卷已跑完并写出运行报告，停在等待作者抽检确认；不会自动推进下一卷。"
            : `自动运行已终止（${run.pausedReason ?? "aborted"}），如需重跑请重新 start。`,
      lastReview: run.lastReview ?? null,
    lastContextStaticDigest: run.lastContextStaticDigest ?? null,
    contextBaseline: {
      hasBaseline: Boolean(run.lastContextStaticDigest),
      staticDigest: run.lastContextStaticDigest ?? null,
    },
    lastIssues: run.lastIssues ?? [],
      reportPath: run.reportPath ?? null,
    };
  }

  const planCheck = await verifyPlanHashes(novelDir, run);
  if (!planCheck.ok) {
    blockRun(run, "PLAN_CHANGED", planCheck.message);
    if (persist) await writeRun(novelDir, run);
    return {
      ...base,
      status: run.status,
      action: "blocked",
      pausedReason: "PLAN_CHANGED",
      message: planCheck.message,
      lastIssues: run.lastIssues,
    };
  }
  if (state.currentVolume !== run.volume) {
    const message = `作品当前卷（第 ${state.currentVolume} 卷）已与运行卷（第 ${run.volume} 卷）不一致，自动运行停止。`;
    blockRun(run, "STATE_DRIFT", message);
    if (persist) await writeRun(novelDir, run);
    return { ...base, status: run.status, action: "blocked", pausedReason: "STATE_DRIFT", message, lastIssues: run.lastIssues };
  }

  const planned = chapterPlanNumbers(planCheck.vpRaw).sort((a, b) => a - b);
  if (planned.length === 0) {
    const message = "卷计划中已解析不到章节卡，自动运行停止。";
    blockRun(run, "PLAN_CHANGED", message);
    if (persist) await writeRun(novelDir, run);
    return { ...base, status: run.status, action: "blocked", pausedReason: "PLAN_CHANGED", message, lastIssues: run.lastIssues };
  }

  const cursorChapter = run.cursor.chapter;
  const hasRecord = run.chapters.some((c) => c.chapter === cursorChapter);

  // 崩溃恢复：内部正文已提交（state 前进了 1 章）但 run 记录/上传版尚未完成。
  if (state.nextChapter === cursorChapter + 1 && !hasRecord) {
    return {
      ...base,
      action: "upload",
      chapter: cursorChapter,
      message: `检测到第 ${cursorChapter} 章内部正文已提交，但番茄上传版/运行记录尚未完成；请运行 auto-volume upload <novel-dir>${state.layout === "standard" ? " --short-title <该章短标题>" : ""} 补全。`,
      recoverCommand: `auto-volume upload <novel-dir> --short-title <第${cursorChapter}章短标题>`,
    };
  }
  if (state.nextChapter !== cursorChapter) {
    const message = `作品 nextChapter=${state.nextChapter} 与运行游标 chapter=${cursorChapter} 不一致，无法安全推进，自动运行停止。`;
    blockRun(run, "STATE_DRIFT", message);
    if (persist) await writeRun(novelDir, run);
    return { ...base, status: run.status, action: "blocked", pausedReason: "STATE_DRIFT", message, lastIssues: run.lastIssues };
  }

  const currentHashes = await chapterHashesFor(novelDir, layout, planned);
  const pendingReview = await computePendingReview(novelDir, layout, run, { planned, currentHashes });
  if (pendingReview) {
    const fixKey = `${pendingReview.scope}:${pendingReview.from}-${pendingReview.to}`;
    const pf = run.lastPendingFix;
    if (run.cursor.stage === "fix_review" && pf && pf.scope === pendingReview.scope && pf.from === pendingReview.from && pf.to === pendingReview.to) {
      return {
        ...base,
        action: "fix_review",
        ...pendingReview,
        totalChapters: planned.length,
        autoFixAllowed: true,
        reviewFixAttempt: Number(pf.attempt ?? run.reviewFixAttempts?.[fixKey] ?? 1),
        maxReviewFix: Number(run.policy.maxReviewFix ?? DEFAULT_MAX_REVIEW_FIX),
        reportPath: pf.reportPath ?? null,
        blockingFindings: pf.blockingFindings ?? [],
        mediumFindings: pf.mediumFindings ?? [],
        hint: `不要停下询问作者，直接按 blockingFindings（及安全 medium 项）定点修复对应章节，然后运行 auto-volume sync-upload <novel-dir> 同步上传版/对照表/哈希，并立即重跑 ${pendingReview.command}。`,
      };
    }
    return { ...base, action: "review", ...pendingReview, totalChapters: planned.length };
  }

  const total = planned.length;
  const completed = run.chapters.length;
  if (completed === total) {
    return {
      ...base,
      action: "close",
      totalChapters: total,
      message: "本卷计划章节已全部提交且卷末复审通过；请运行 auto-volume close <novel-dir> 生成卷运行报告并停在等待作者确认。",
    };
  }

  if (Number(run.policy.maxChapters ?? 0) > 0 && completed >= Number(run.policy.maxChapters)) {
    run.status = "paused";
    run.pausedReason = "MAX_CHAPTERS_REACHED";
    if (persist) await writeRun(novelDir, run);
    return {
      ...base,
      status: run.status,
      action: "paused",
      pausedReason: "MAX_CHAPTERS_REACHED",
      message: `已提交 ${completed} 章，达到 --max-chapters=${run.policy.maxChapters} 上限并暂停；作者确认后运行 auto-volume resume <novel-dir> 继续。`,
    };
  }

  if (Number(run.cursor.attempt ?? 0) > Number(run.policy.maxRepair ?? DEFAULT_MAX_REPAIR)) {
    const message = `第 ${cursorChapter} 章重写次数已超过上限 ${run.policy.maxRepair}，自动运行阻断。`;
    blockRun(run, "MAX_REPAIR_EXCEEDED", message, { chapter: cursorChapter, attempt: run.cursor.attempt });
    if (persist) await writeRun(novelDir, run);
    return { ...base, status: run.status, action: "blocked", pausedReason: "MAX_REPAIR_EXCEEDED", message, lastIssues: run.lastIssues };
  }

  const attempting = Number(run.cursor.attempt ?? 0) > 0;
  const finalChapter = planned[total - 1];
  return {
    ...base,
    action: attempting ? "repair" : "write",
    chapter: cursorChapter,
    attempt: Number(run.cursor.attempt ?? 0),
    maxRepair: Number(run.policy.maxRepair ?? DEFAULT_MAX_REPAIR),
    totalChapters: total,
    completedChapters: completed,
    isFinalChapterOfVolume: cursorChapter === finalChapter,
    lastIssues: attempting ? run.lastIssues : [],
    lastRepairInstructions: attempting ? (run.lastRepairInstructions ?? []) : [],
    shortTitleRule: `短标题（不含“第N章”前缀）${FANQIE_TITLE.targetMin}–${FANQIE_TITLE.targetMax} 字，硬上限 ${FANQIE_TITLE.hardMax} 字；非全书终章禁 ${FORBIDDEN_ENDING_MARKERS.join("/")}；文件名/首行/对照表三处一致。`,
    overlapWindow: run.policy.overlapWindow,
    styleGate: `正文 ${CHAPTER_LENGTH.hardMin}–${CHAPTER_LENGTH.hardMax} 字（目标 ${CHAPTER_LENGTH.targetMin}–${CHAPTER_LENGTH.targetMax}），check-style warnings 必须清零，破折号单章 ${DASH_LIMIT.perChapter} 处。`,
    hint: `用 auto-volume next <novel-dir> --with-context 一次拿到动作+瘦身上下文；写完 draft.md 后用 auto-volume precheck <novel-dir> --draft draft.md 一次跑完清洗+风格+防复演，再切冷眼验收轮产 critic.json 并 submit（无需每章派子智能体，仅 review 节点派只读子智能体）。`,
  };
}

// A router must not take an autorun lock, update a delta baseline, or persist a
// derived pause/block. evaluateNext operates on this fresh, private run object.
export async function peekAutoVolume(novelDir, state, layout) {
  const run = await readRun(novelDir, state.currentVolume);
  if (!run || run.status === "aborted") return null;
  if (!["running", "paused", "blocked", "awaiting_author"].includes(run.status)) {
    throw new CliError("AUTO_VOLUME_STATE_INVALID", "当前卷的自动运行状态无效。");
  }
  if (run.status === "running") {
    if (!Number.isSafeInteger(run.volume) || run.volume < 1 || !run.planHashes ||
        !Number.isSafeInteger(run.cursor.chapter) ||
        run.volumePlanRel !== layout.volumePlanRel(run.volume) ||
        run.volumeCurveRel !== layout.volumeCurveRel(run.volume)) {
      throw new CliError("AUTO_VOLUME_STATE_INVALID", "当前卷的自动运行记录不完整或路径不匹配，请先检查运行状态。");
    }
  }
  return evaluateNext(novelDir, state, layout, run, { persist: false });
}

export async function autoNext(novelDir, opts = {}) {
  const { state, layout, run } = await resolveRun(novelDir, opts);
  const next = await evaluateNext(novelDir, state, layout, run, { persist: true });
  if (opts["with-context"] === true && (next.action === "write" || next.action === "repair")) {
    const ctx = await assembleChapterContext(novelDir, {
      chapter: next.chapter,
      role: "writer",
      includeMemeHint: next.action === "write",
      full: opts.full === true,
      delta: opts.delta === true,
      deltaBaselineDigest: run.lastContextStaticDigest,
    });
    if (next.action === "write" && !ctx.layers.memeHint) {
      try {
        // The first decision must see the full tone even when next returns a delta.
        const sourceCtx=ctx.staticLayersOmitted ? await assembleChapterContext(novelDir,{chapter:next.chapter,role:"writer"}) : ctx;
        const hints = await autoHints({dir:novelDir,layout,state},sourceCtx);
        if (hints.length) {
          ctx.layers.autoMemeHints = hints;
          ctx.budget.sections.autoMemeHintsChars = JSON.stringify(hints).length;
          ctx.totalChars = ctx.budget.totalChars = JSON.stringify(ctx.layers).length;
          ctx.budget.overBudget = ctx.totalChars > ctx.budget.maxChars;
        }
      } catch (err) { ctx.budget.dropped.push({section:"autoMemeHints",reason:err.code??"LIBRARY_UNAVAILABLE"}); }
    }
    run.lastContextStaticDigest = ctx.staticDigest;
    await writeRun(novelDir, run);
    return { ...next, context: ctx };
  }
  return next;
}

// ---------------------------------------------------------------------------
// precheck：单命令完成 clean-draft + check-style + overlapWindow 防复演
// ---------------------------------------------------------------------------

export async function autoPrecheck(novelDir, opts = {}, deps = {}) {
  if (!opts.draft) {
    throw new CliError("INVALID_ARGS", "用法: auto-volume precheck <novel-dir> --draft <draft.md> [--chapter N] [--final] [--no-clean]", undefined, 2);
  }
  const { state, layout, run } = await resolveRun(novelDir, opts);
  const draftAbs = path.resolve(String(opts.draft));
  const chapter = opts.chapter !== undefined ? parsePositiveInt(opts.chapter, "--chapter") : run.cursor.chapter;
  let raw = await readFile(draftAbs, "utf8");
  let cleaning = { changed: false, skipped: false };
  if (opts["no-clean"] !== true) {
    const res = cleanDraft(raw);
    const changed = Array.isArray(res.changes) && res.changes.length > 0 && !res.skipped;
    cleaning = {
      changed,
      skipped: Boolean(res.skipped),
      removedCount: Array.isArray(res.changes) ? res.changes.length : 0,
      removedChars: Number(res.removedChars ?? 0),
    };
    if (changed && typeof res.cleaned === "string") {
      raw = `${res.cleaned}\n`;
      await atomicWrite(draftAbs, raw);
    }
  }

  const collected = await collectEntityNames(novelDir, { state, layout });
  const style = analyzeProseStyle(raw, 3, [], {
    workplace: isWorkplaceGenre(state.genre),
    names: collected.names,
    characterNames: collected.characters,
    chapter,
    dialogueMode: parseDialogueModeOverride(opts["dialogue-mode"]) ?? await chapterDialogueModeResolver(novelDir, state, layout)(chapter),
    customStyleRules: state.customStyleRules,
    finalChapter: opts.final === true,
  });

  const charCount = style.charCount;
  const lengthStatus = charCount < CHAPTER_LENGTH.hardMin
    ? "too_short"
    : charCount < CHAPTER_LENGTH.targetMin
      ? "below_target"
      : charCount > CHAPTER_LENGTH.hardMax
        ? "too_long"
        : "ok";
  const lengthError = lengthStatus === "too_short"
    ? `正文 ${charCount} 字，低于硬下限 ${CHAPTER_LENGTH.hardMin} 字（目标 ${CHAPTER_LENGTH.targetMin}–${CHAPTER_LENGTH.targetMax}）。`
    : lengthStatus === "too_long"
      ? `正文 ${charCount} 字，超过硬上限 ${CHAPTER_LENGTH.hardMax} 字（目标 ${CHAPTER_LENGTH.targetMin}–${CHAPTER_LENGTH.targetMax}）。`
      : null;

  const overlapWindow = run.policy.overlapWindow === "all" ? chapter - 1 : Math.max(1, Number(run.policy.overlapWindow ?? DEFAULT_OVERLAP_WINDOW));
  const diskFiles = await listNovelDiskFiles(novelDir, layout);
  const startK = Math.max(1, chapter - overlapWindow);
  const comparisons = [];
  let overlapBlocked = false;
  let overlapRepairs = [];
  if (typeof deps.checkOverlap === "function") {
    for (let k = startK; k < chapter; k += 1) {
      const rel = layout.findChapterRel(diskFiles, k);
      if (!rel) continue;
      const prevAbs = path.join(novelDir, rel);
      try {
        const res = await deps.checkOverlap([prevAbs, draftAbs], {});
        comparisons.push({ chapter: k, file: rel, prefixOverlap: res.prefixOverlap, shingleOverlap: res.shingleOverlap });
      } catch (err) {
        if (err instanceof CliError && err.code === "CHAPTER_OVERLAP_EXCEEDED") {
          overlapBlocked = true;
          comparisons.push({ chapter: k, file: rel, blocked: true, prefixOverlap: err.details?.prefixOverlap, shingleOverlap: err.details?.shingleOverlap });
          overlapRepairs = overlapRepairs.concat(err.details?.repairInstructions ?? [{ id: `O${k}`, severity: "high", rule: "防复演", problem: err.message, fixDirection: "从上一章结尾之后重写重叠段落。" }]);
        } else {
          throw err;
        }
      }
    }
  }

  const passed = style.passed && !lengthError && !overlapBlocked;
  return {
    ok: true,
    passed,
    chapter,
    cleaning,
    charCount,
    lengthStatus,
    ...(lengthError ? { lengthError } : {}),
    style: {
      passed: style.passed,
      charCount: style.charCount,
      dashHits: style.dashHits,
      dialogueRatio: style.dialogueRatio,
      dialogueTurns: style.dialogueTurns,
      maxConsecutiveBareDialogue: style.maxConsecutiveBareDialogue,
      longSpeechCount: style.longSpeechCount,
      warnings: style.warnings,
      advisories: style.advisories,
      dialogueAttributionHints: style.dialogueAttributionHints,
    },
    overlap: {
      passed: !overlapBlocked,
      window: run.policy.overlapWindow,
      checkedCount: comparisons.length,
      comparisons: comparisons.filter((c) => c.blocked || c.prefixOverlap >= 0.35 || c.shingleOverlap >= 0.35),
    },
    repairInstructions: [
      ...(lengthError ? [{ id: "L1", severity: "high", rule: lengthStatus, problem: lengthError, fixDirection: lengthStatus === "too_short" ? "紧接结尾补写本章缺口至 2000–2500 字" : "收紧重复描写至 2000–2500 字" }] : []),
      ...overlapRepairs,
      ...(style.repairInstructions ?? []),
    ],
    hint: passed
      ? "预检已过。独立验收先逐句盲读，再核对 style.dialogueAttributionHints。确认歧义才判 repair，生成 critic.json 后运行 auto-volume submit。"
      : "预检未过；按 repairInstructions 一次改完后重跑 precheck。",
  };
}

// ---------------------------------------------------------------------------
// sync-upload：审查修稿后一键同步上传版 TXT、对照表、run 指标与状态哈希
// ---------------------------------------------------------------------------

export async function autoSyncUpload(novelDir, opts = {}, deps = {}) {
  const { state, layout, run } = await resolveRun(novelDir, opts);
  const rawChapters = typeof opts.chapters === "string" && opts.chapters.trim()
    ? opts.chapters.split(/[,\s]+/).map((x) => Number(x.trim())).filter((n) => Number.isInteger(n) && n > 0)
    : [];
  const fallbackChapters = [];
  if (rawChapters.length === 0 && run.lastPendingFix) {
    for (const f of [...(run.lastPendingFix.blockingFindings ?? []), ...(run.lastPendingFix.mediumFindings ?? [])]) {
      const m = String(f?.path ?? "").match(/(\d+)/);
      if (m) fallbackChapters.push(Number(m[1]));
    }
  }
  const chapters = [...new Set(rawChapters.length ? rawChapters : fallbackChapters)].sort((a, b) => a - b);
  if (!chapters.length) {
    throw new CliError("INVALID_ARGS", "用法: auto-volume sync-upload <novel-dir> --chapters 13,17,18（未传且无 lastPendingFix 时无法推断章节）", undefined, 2);
  }
  const planned = chapterPlanNumbers((await readOptional(path.join(novelDir, run.volumePlanRel))) ?? "").sort((a, b) => a - b);
  const finalChapter = run.policy.finalVolume === true && chapters.includes(planned[planned.length - 1]);
  const diskFiles = await listNovelDiskFiles(novelDir, layout);
  const collected = await collectEntityNames(novelDir, { state, layout });
  const synced = [];
  const styleWarnings = [];
  const dialogueModeForChapter = chapterDialogueModeResolver(novelDir, state, layout);

  for (const ch of chapters) {
    const chRel = layout.findChapterRel(diskFiles, ch);
    if (!chRel) throw new CliError("CHAPTER_NOT_FOUND", `未找到第 ${ch} 章内部正文文件。`, { chapter: ch }, 2);
    const raw = await readFile(path.join(novelDir, chRel), "utf8");
    const plainBody = toPlainUploadBody(raw, ch);
    if (!plainBody) throw new CliError("UPLOAD_BODY_EMPTY", `第 ${ch} 章剥壳后正文为空。`, { chapter: ch }, 2);
    const existingRec = run.chapters.find((c) => c.chapter === ch);
    let title = existingRec?.title ?? "";
    if (!title) {
      const h = stripFrontmatter(raw).split(/\r?\n/).find((line) => /^#{1,6}\s*第\s*\d+\s*章/.test(line));
      title = (h ?? "").replace(/^#{1,6}\s*第\s*\d+\s*章\s*/, "").trim();
    }
    const titleChars = Array.from(title).length;
    const volDirRel = `${FANQIE_UPLOAD.uploadDirName}/${run.volumeName}`;
    const fileName = `第${pad3(ch)}章_${title}.txt`;
    const firstLine = `第${ch}章 ${title}`;
    const uploadAbs = path.join(novelDir, ...volDirRel.split("/"), fileName);
    await mkdir(path.dirname(uploadAbs), { recursive: true });
    await atomicWrite(uploadAbs, `${firstLine}\n\n${plainBody}\n`);
    await upsertUploadTable(novelDir, {
      volumeFolder: run.volumeName,
      chapter: ch,
      title,
      titleChars,
      chars: plainBody.replace(/\s+/g, "").length,
      fileName,
      firstLine,
    });
    const style = analyzeProseStyle(plainBody, 3, [], {
      workplace: isWorkplaceGenre(state.genre),
      names: collected.names,
      chapter: ch,
      dialogueMode: await dialogueModeForChapter(ch),
      customStyleRules: state.customStyleRules,
    });
    if (style.warnings.length) styleWarnings.push({ chapter: ch, warnings: style.warnings });
    if (existingRec) {
      existingRec.chars = style.charCount;
      existingRec.dashHits = style.dashHits;
      existingRec.dialogueChars = style.dialogueChars;
      existingRec.dialogueRatio = style.dialogueRatio;
      existingRec.dialogueTurns = style.dialogueTurns;
      existingRec.lengthStatus = style.lengthStatus;
    }
    synced.push({ chapter: ch, uploadPath: `${volDirRel}/${fileName}`, chars: style.charCount, warnings: style.warnings.length });
  }

  if (typeof deps.syncHashes === "function") {
    await deps.syncHashes(novelDir, {});
  }
  const audit = await auditUpload(novelDir, state, layout, {
    final: finalChapter,
    onlyChapters: chapters,
    chapterStats: buildChapterStatsMap(run),
  });
  run.lastAudit = summarizeAudit(audit);
  await writeRun(novelDir, run);

  return {
    ok: true,
    syncedChapters: synced,
    styleWarnings,
    auditPassed: audit.passed,
    audit: run.lastAudit,
    hint: "上传版、对照表与哈希已同步；立即重跑同范围 auto-volume review，不要停下来问作者。",
  };
}

// ---------------------------------------------------------------------------
// submit
// ---------------------------------------------------------------------------

function validateShortTitle(title, { final }) {
  const errs = [];
  if (typeof title !== "string" || !title.trim()) errs.push("短标题不能为空");
  const clean = typeof title === "string" ? title.trim() : "";
  if (clean !== title) errs.push("短标题不能含首尾空白");
  const chars = Array.from(clean).length;
  if (/[\r\n]/.test(clean)) errs.push("短标题不能换行");
  if (/[\\/:*?"<>|]/.test(clean)) errs.push("短标题含 Windows 文件名非法字符（\\ / : * ? \" < > |）");
  if (/^第\s*\d+\s*章/.test(clean)) errs.push("短标题不要带“第N章”前缀");
  if (chars < FANQIE_TITLE.min) errs.push(`短标题仅 ${chars} 字，少于下限 ${FANQIE_TITLE.min} 字`);
  if (chars > FANQIE_TITLE.hardMax) errs.push(`短标题 ${chars} 字，超过硬上限 ${FANQIE_TITLE.hardMax} 字（番茄截断线 ${FANQIE_TITLE.platformLimit} 字）`);
  const titleAnalysis = analyzeChapterTitle(clean);
  for (const message of titleAnalysis.warnings ?? []) {
    if (message.includes("分隔符") || message.includes("对称") || message.includes("章回体")) errs.push(message);
  }
  const markers = FORBIDDEN_ENDING_MARKERS.filter((m) => clean.includes(m));
  if (markers.length && !final) errs.push(`短标题含大结局标记（${markers.join("、")}），但当前不是已声明的全书终章（需 --final-volume 且为卷末章）`);
  if (errs.length) {
    throw new CliError("SHORT_TITLE_INVALID", `短标题不符合番茄上传规范：${errs.join("；")}`, { shortTitle: title, titleChars: chars, errors: errs }, 2);
  }
  const warnings = [];
  if (chars > FANQIE_TITLE.targetMax) {
    warnings.push(`短标题 ${chars} 字，高于建议区间 ${FANQIE_TITLE.targetMin}–${FANQIE_TITLE.targetMax} 字（未超硬上限 ${FANQIE_TITLE.hardMax}）`);
  }
  return { chars, warnings };
}

async function recordRepairableFailure(novelDir, run, failure) {
  const attempt = Number(run.cursor.attempt ?? 0) + 1;
  const maxRepair = Number(run.policy.maxRepair ?? DEFAULT_MAX_REPAIR);
  run.cursor.attempt = attempt;
  const repairInstructions = Array.isArray(failure.repairInstructions) ? failure.repairInstructions.slice(0, 60) : [];
  run.lastRepairInstructions = repairInstructions;
  const repairLines = repairInstructions.map((r, i) => `[${r.id ?? `R${i + 1}`}][${r.severity ?? "info"}] ${r.rule ?? "修复"}：${r.problem ?? ""}${r.quote ? `（原文：${r.quote}）` : ""} → ${r.fixDirection ?? ""}`);
  run.lastIssues = [
    ...repairLines,
    ...(Array.isArray(failure.warnings) ? failure.warnings : []),
    ...(Array.isArray(failure.issues)
      ? failure.issues.map((item) => (typeof item === "string" ? item : JSON.stringify(item)))
      : []),
    failure.message,
  ].filter(Boolean).slice(0, 60);
  // Keep the original Critic evidence in lastIssues. Only a reviewed finding,
  // never a precheck hint, supplies an actionable dialogue repair.
  if (failure.code === "CRITIC_NOT_ACCEPTED" && Array.isArray(failure.issues)) {
    run.lastRepairInstructions.push(...failure.issues
      .filter((item) => item?.category === "dialogue_attribution" && item.quote && item.problem && item.fixDirection)
      .map((item) => ({ ...item, rule: "对白归属" })));
  }
  run.lastFailure = {
    code: failure.code,
    message: failure.message,
    repairSummary: failure.repairSummary ?? null,
    ...(failure.snapshot ? { snapshot: failure.snapshot } : {}),
    at: new Date().toISOString(),
    attempt,
  };
  const exceeded = attempt > maxRepair;
  if (exceeded) {
    run.status = "blocked";
    run.pausedReason = "MAX_REPAIR_EXCEEDED";
    run.cursor.stage = "blocked";
  } else {
    run.cursor.stage = "repair";
  }
  await writeRun(novelDir, run);
  return { attempt, maxRepair, exceeded };
}

export async function autoSubmit(novelDir, opts = {}, deps = {}) {
  if (typeof deps.commitChapter !== "function") {
    throw new CliError("AUTO_VOLUME_INTERNAL", "auto-volume submit 缺少 commitChapter 回调。");
  }
  if (!opts.draft || !opts.critic || !opts["short-title"]) {
    throw new CliError(
      "INVALID_ARGS",
      "用法: auto-volume submit <novel-dir> --draft <draft.md> --critic <critic.json> --short-title <短标题> [--final]",
      undefined,
      2,
    );
  }
  const { state, layout, run } = await resolveRun(novelDir, opts);
  if (run.status !== "running") {
    throw new CliError(
      "AUTO_VOLUME_NOT_RUNNING",
      `自动运行当前状态为 ${run.status}${run.pausedReason ? `（${run.pausedReason}）` : ""}，不能提交章节。`,
      { status: run.status, pausedReason: run.pausedReason ?? null },
      2,
    );
  }

  const current = await evaluateNext(novelDir, state, layout, run, { persist: true });
  if (current.action !== "write" && current.action !== "repair") {
    throw new CliError(
      "AUTO_VOLUME_UNEXPECTED_ACTION",
      `当前自动流程动作是 "${current.action}"，不能提交章节；请按 next 返回的提示先执行该动作（review/close/upload 等）。`,
      { next: current },
      2,
    );
  }
  const chapter = current.chapter;
  const planned = chapterPlanNumbers(
    (await readOptional(path.join(novelDir, run.volumePlanRel))) ?? "",
  ).sort((a, b) => a - b);
  const lastPlanned = planned[planned.length - 1];
  const wantFinal = opts.final === true;
  if (wantFinal && chapter !== lastPlanned) {
    throw new CliError("INVALID_ARGS", `--final 只能用于本卷最后一章（第 ${lastPlanned} 章，且需 --final-volume 声明为全书终卷）。`, undefined, 2);
  }
  const finalChapter = chapter === lastPlanned && (run.policy.finalVolume === true || wantFinal);
  if (wantFinal && finalChapter) run.policy.finalVolume = true;

  const titleInfo = validateShortTitle(opts["short-title"], { final: finalChapter });

  let review;
  const criticRaw = await readFile(path.resolve(String(opts.critic)), "utf8");
  const criticBytes = Buffer.byteLength(criticRaw, "utf8");
  try {
    review = /\.ya?ml$/i.test(String(opts.critic)) ? parseYaml(criticRaw) : JSON.parse(criticRaw);
  } catch (err) {
    throw new CliError("INVALID_CRITIC_FILE", `Critic JSON 无法解析：${err.message}`, undefined, 2);
  }
  if (!review || typeof review !== "object") {
    throw new CliError("INVALID_CRITIC_FILE", "Critic 文件必须是 JSON 对象。", undefined, 2);
  }
  // P1 limited second-pass Verifier: only when explicitly requested, or when --verify-high and Critic
  // is non-accepted / raises high-risk issues. Missing verifier does not consume rewrite attempts.
  let verification = null;
  const verifyPath = typeof opts.verify === "string" && opts.verify.trim() ? path.resolve(opts.verify) : "";
  let criticForCommit = path.resolve(String(opts.critic));
  if (verifyPath || (run.policy?.verifyHigh === true && needsVerifier(review))) {
    if (!verifyPath) {
      throw new CliError(
        "VERIFIER_REQUIRED",
        "本轮启用了 --verify-high：Critic 非 accepted 或含 critical/high 问题，需先用 build-prompt --role verifier 生成复核提示词并产出 verifier JSON，再带 --verify <verifier.json> 重新 submit（不消耗重写次数）。",
        { chapter, criticVerdict: review.verdict ?? null, issues: Array.isArray(review.issues) ? review.issues : [] },
        2,
      );
    }
    let verifierRaw;
    try {
      verifierRaw = await readFile(verifyPath, "utf8");
    } catch (err) {
      throw new CliError("INVALID_VERIFIER_FILE", `Verifier 文件无法读取：${err.message}`, undefined, 2);
    }
    let verifierInput;
    try {
      verifierInput = parseJsonOrYaml(verifierRaw, verifyPath);
    } catch (err) {
      throw new CliError("INVALID_VERIFIER_FILE", `Verifier 文件无法解析：${err.message}`, undefined, 2);
    }
    let merged;
    try {
      merged = applyVerifierToCritic(review, verifierInput);
    } catch (err) {
      if (err instanceof CliError) throw new CliError(err.code, err.message, err.details, 2);
      throw err;
    }
    review = merged.review;
    verification = merged.summary;
    run.lastVerification = verification;
    // commitChapter reads the critic JSON from disk; persist the merged verdict so a verifier
    // override (e.g. all issues dismissed -> accepted) is what actually reaches commit gates.
    const mergedCriticPath = path.join(novelDir, AUTORUN_DIR_REL, `merged-critic-ch${pad3(chapter)}.json`);
    await atomicWrite(mergedCriticPath, `${JSON.stringify(review, null, 2)}\n`);
    criticForCommit = mergedCriticPath;
    await writeRun(novelDir, run);
  }
  if (review.verdict === "replan") {
    const replanSnapshot = await (async () => {
      try {
        const content = await readFile(path.resolve(String(opts.draft)), "utf8");
        return await saveDraftSnapshot(novelDir, layout, { chapter, draft: content, reason: "critic-replan", failureCode: "CRITIC_REPLAN", source: "auto-volume-submit", metadata: { criticVerdict: review.verdict } });
      } catch { return null; }
    })();
    const message = `Critic 对第 ${chapter} 章判定 replan（需要重排章节目标或结构），自动运行阻断，等待作者处理。`;
    blockRun(run, "CRITIC_REPLAN", message, {
      chapter,
      issues: Array.isArray(review.issues) ? review.issues.slice(0, 10).map((i) => (typeof i === "string" ? i : JSON.stringify(i))) : [],
    });
    await writeRun(novelDir, run);
    throw new CliError(
      "AUTO_VOLUME_BLOCKED",
      message,
      { reason: "CRITIC_REPLAN", chapter, issues: run.lastIssues, runStatus: run.status, snapshot: replanSnapshot?.path ?? null },
      2,
    );
  }

  if (review.verdict !== "accepted") {
    let rejectedSnapshot = null;
    try {
      const content = await readFile(path.resolve(String(opts.draft)), "utf8");
      rejectedSnapshot = await saveDraftSnapshot(novelDir, layout, { chapter, draft: content, reason: `critic-rejected:${review.verdict}`, failureCode: "CRITIC_NOT_ACCEPTED", source: "auto-volume-submit", metadata: { criticVerdict: review.verdict, issueCount: Array.isArray(review.issues) ? review.issues.length : 0 } });
    } catch { /* snapshot is auxiliary; never hide the real verdict error */ }
    const message = `Critic 对第 ${chapter} 章裁决为 "${review.verdict ?? "(缺失)"}"，仅 accepted 才可提交。`;
    const failure = {
      code: "CRITIC_NOT_ACCEPTED",
      message,
      issues: Array.isArray(review.issues) ? review.issues.slice(0, 20) : [],
      ...(rejectedSnapshot ? { snapshot: rejectedSnapshot.path } : {}),
    };
    const bookkeeping = await recordRepairableFailure(novelDir, run, failure);
    throw new CliError(
      failure.code,
      message,
      {
        chapter,
        attempt: bookkeeping.attempt,
        maxRepair: bookkeeping.maxRepair,
        exceeded: bookkeeping.exceeded,
        runStatus: run.status,
        lastIssues: run.lastIssues,
        snapshot: rejectedSnapshot?.path ?? null,
      },
      2,
    );
  }

  const dialogueOverride = parseDialogueModeOverride(opts["dialogue-mode"]);
  const repairsUsed = Number(run.cursor.attempt ?? 0);
  let result;
  try {
    result = await deps.commitChapter(novelDir, {
      chapter,
      text: path.resolve(String(opts.draft)),
      critic: criticForCommit,
      "meme-used": opts["meme-used"],
      title: opts["short-title"],
      final: finalChapter ? true : undefined,
      "dialogue-mode": dialogueOverride,
      "overlap-window": String(run.policy.overlapWindow ?? DEFAULT_OVERLAP_WINDOW),
    });
  } catch (err) {
    if (!(err instanceof CliError)) throw err;
    // An invalid optional evidence file can be corrected without rewriting the chapter.
    if (err.code === "MEME_PROOF") throw err;
    if (REPAIRABLE_COMMIT_CODES.has(err.code)) {
      let rejectedSnapshot = null;
      try {
        const content = await readFile(path.resolve(String(opts.draft)), "utf8");
        rejectedSnapshot = await saveDraftSnapshot(novelDir, layout, {
          chapter,
          draft: content,
          reason: `commit-rejected:${err.code}`,
          failureCode: err.code,
          source: "auto-volume-submit",
          metadata: { criticVerdict: review.verdict ?? null, warnings: err.details?.warnings ?? [], styleSummary: err.details?.styleSummary ?? null },
        });
      } catch { /* snapshot is auxiliary */ }
      const failure = {
        code: err.code,
        message: err.message,
        warnings: err.details?.warnings ?? [],
        issues: err.details?.issues ?? [],
        repairInstructions: err.details?.repairInstructions ?? [],
        repairSummary: err.details?.repairSummary ?? null,
        ...(rejectedSnapshot ? { snapshot: rejectedSnapshot.path } : {}),
      };
      const bookkeeping = await recordRepairableFailure(novelDir, run, failure);
      throw new CliError(
        err.code,
        err.message,
        {
          ...(err.details ?? {}),
          chapter,
          attempt: bookkeeping.attempt,
          maxRepair: bookkeeping.maxRepair,
          exceeded: bookkeeping.exceeded,
          runStatus: run.status,
          pausedReason: run.pausedReason ?? null,
          lastIssues: run.lastIssues,
          lastRepairInstructions: run.lastRepairInstructions ?? [],
          snapshot: rejectedSnapshot?.path ?? null,
        },
        2,
      );
    }
    // 非重写可修复类（状态漂移/计划未确认/文件已存在等）直接停机。
    let blockedSnapshot = null;
    try {
      const content = await readFile(path.resolve(String(opts.draft)), "utf8");
      blockedSnapshot = await saveDraftSnapshot(novelDir, layout, { chapter, draft: content, reason: `commit-blocked:${err.code || "COMMIT_FAILED"}`, failureCode: err.code || "COMMIT_FAILED", source: "auto-volume-submit", metadata: { warnings: err.details?.warnings ?? [] } });
    } catch { /* snapshot is auxiliary */ }
    blockRun(run, err.code || "COMMIT_FAILED", `commit-chapter 失败且不可通过重写修复：${err.message}`, { chapter, issues: err.details?.warnings ?? [], ...(blockedSnapshot ? { snapshot: blockedSnapshot.path } : {}) });
    await writeRun(novelDir, run);
    throw new CliError("AUTO_VOLUME_BLOCKED", `第 ${chapter} 章提交遇到不可重试错误（${err.code}）：${err.message}`, { reason: err.code, chapter, runStatus: run.status, snapshot: blockedSnapshot?.path ?? null }, 2);
  }

  // 内部正文已提交；生成番茄上传版与对照表。
  const committedRaw = await readFile(path.join(novelDir, result.chapterPath), "utf8");
  const plainBody = toPlainUploadBody(committedRaw, chapter);
  if (!plainBody) {
    blockRun(run, "UPLOAD_BODY_EMPTY", `第 ${chapter} 章内部正文剥壳后为空，无法生成上传版，需作者处理。`, { chapter });
    await writeRun(novelDir, run);
    throw new CliError("AUTO_VOLUME_BLOCKED", `第 ${chapter} 章上传版正文为空，自动运行阻断。`, { reason: "UPLOAD_BODY_EMPTY", chapter }, 2);
  }
  const title = opts["short-title"];
  const volDirRel = `${FANQIE_UPLOAD.uploadDirName}/${run.volumeName}`;
  const fileName = `第${pad3(chapter)}章_${title}.txt`;
  const firstLine = `第${chapter}章 ${title}`;
  const uploadAbs = path.join(novelDir, ...volDirRel.split("/"), fileName);
  await mkdir(path.dirname(uploadAbs), { recursive: true });
  await atomicWrite(uploadAbs, `${firstLine}\n\n${plainBody}\n`);
  const tableAbs = await upsertUploadTable(novelDir, {
    volumeFolder: run.volumeName,
    chapter,
    title,
    titleChars: titleInfo.chars,
    chars: result.style?.charCount ?? 0,
    fileName,
    firstLine,
  });

  // Incremental audit on single-chapter submit: validates directory isolation, numbering,
  // book-wide dash total (via run.chapters cache), and full prose/format checks for this chapter only.
  // Full-book re-audit runs at batch/volume review checkpoints and volume close.
  const audit = await auditUpload(novelDir, state, layout, {
    final: finalChapter,
    onlyChapters: [chapter],
    chapterStats: buildChapterStatsMap(run),
    ...(dialogueOverride !== undefined ? {
      dialogueModeForChapter: async (targetChapter) => targetChapter === chapter
        ? dialogueOverride
        : chapterDialogueModeResolver(novelDir, state, layout)(targetChapter),
    } : {}),
  });
  const diags = Array.isArray(result.tensionDiagnostics) ? result.tensionDiagnostics : [];

  run.chapters.push({
    chapter,
    title,
    titleChars: titleInfo.chars,
    chars: result.style?.charCount ?? 0,
    dashHits: result.style?.dashHits ?? 0,
    dialogueChars: result.style?.dialogueChars ?? 0,
    dialogueRatio: result.style?.dialogueRatio ?? 0,
    dialogueTurns: result.style?.dialogueTurns ?? 0,
    lengthStatus: result.style?.lengthStatus ?? null,
    repairs: repairsUsed,
    ...(verification ? { verification } : {}),
    tensionDiagnostics: diags,
    chapterPath: result.chapterPath,
    uploadPath: `${volDirRel}/${fileName}`,
    committedAt: new Date().toISOString(),
  });
  run.cursor = { chapter: chapter + 1, stage: "write", attempt: 0 };
  run.lastIssues = [];
  run.lastRepairInstructions = [];
  run.lastFailure = null;
  run.lastAudit = summarizeAudit(audit);
  run.policy.finalVolume = Boolean(run.policy.finalVolume);
  run.status = "running";
  run.pausedReason = null;

  const tensionBlocked = run.policy.strictTension === true && diags.length > 0;
  if (tensionBlocked) {
    blockRun(run, "TENSION_ANOMALY", `第 ${chapter} 章张力诊断出现 ${diags.length} 项异常（${diags.map((d) => d.type).join("、")}），--strict-tension 下停机待作者处理。`, { chapter });
  }
  await writeRun(novelDir, run);

  return {
    ok: true,
    chapter,
    title,
    titleChars: titleInfo.chars,
    repairs: repairsUsed,
    verification: verification ?? null,
    committed: {
      chapterPath: result.chapterPath,
      nextChapter: result.nextChapter,
      createdCharacters: result.createdCharacters ?? [],
      evidenceVerified: result.evidenceVerified ?? null,
    },
    upload: {
      path: `${volDirRel}/${fileName}`,
      firstLine,
      bytes: Buffer.byteLength(`${firstLine}\n\n${plainBody}\n`, "utf8"),
    },
    tablePath: relFromNovel(novelDir, tableAbs),
    audit: { ...run.lastAudit, passedNow: audit.passed },
    style: result.style ?? null,
    tensionDiagnostics: diags,
    titleWarnings: titleInfo.warnings,
    warnings: result.warnings ?? [],
    runStatus: run.status,
    pausedReason: run.pausedReason ?? null,
    action: run.status === "blocked" ? "blocked" : "next",
    dedupedCount: Number(result.dedupedCount ?? result.ledgerMerge?.dedupedCount ?? 0),
    ledgerMerge: result.ledgerMerge ?? { dedupedCount: 0 },
    criticBloatWarning: result.criticBloatWarning ?? evaluateCriticBloat(criticBytes, review.continuityDelta ?? {}, Number(result.dedupedCount ?? result.ledgerMerge?.dedupedCount ?? 0)),
    hint: run.status === "blocked"
      ? `自动运行已阻断（${run.pausedReason}），需作者处理；当前已提交内容不受影响。`
      : `继续运行 auto-volume next ${novelDir} 获取下一动作。`,
  };
}

// ---------------------------------------------------------------------------
// upload：崩溃恢复补全上传版
// ---------------------------------------------------------------------------

export async function autoUpload(novelDir, opts = {}, deps = {}) {
  const { state, layout, run } = await resolveRun(novelDir, opts);
  if (run.status !== "running") {
    throw new CliError(
      "AUTO_VOLUME_NOT_RUNNING",
      `自动运行当前状态为 ${run.status}${run.pausedReason ? `（${run.pausedReason}）` : ""}，不能补全上传版。`,
      { status: run.status, pausedReason: run.pausedReason ?? null },
      2,
    );
  }
  const planCheck = await verifyPlanHashes(novelDir, run);
  if (!planCheck.ok) {
    blockRun(run, "PLAN_CHANGED", planCheck.message);
    await writeRun(novelDir, run);
    throw new CliError("AUTO_VOLUME_BLOCKED", planCheck.message, { reason: "PLAN_CHANGED" }, 2);
  }
  const chapter = run.cursor.chapter;
  if (run.chapters.some((c) => c.chapter === chapter)) {
    throw new CliError("AUTO_VOLUME_NO_PENDING_UPLOAD", `第 ${chapter} 章已记录在上传版与运行记录中，无需补全。`, undefined, 2);
  }
  if (state.nextChapter !== chapter + 1) {
    throw new CliError(
      "AUTO_VOLUME_NO_PENDING_UPLOAD",
      `当前没有“内部已提交但上传版未完成”的章节（cursor=${chapter}，state.nextChapter=${state.nextChapter}）。`,
      undefined,
      2,
    );
  }
  const diskFiles = await listNovelDiskFiles(novelDir, layout);
  const chRel = layout.findChapterRel(diskFiles, chapter);
  if (!chRel) {
    throw new CliError("AUTO_VOLUME_RECOVERY_FAILED", `未找到第 ${chapter} 章内部正文文件，无法补全上传版。`, undefined, 2);
  }
  const raw = await readFile(path.join(novelDir, chRel), "utf8");
  const plainBody = toPlainUploadBody(raw, chapter);
  if (!plainBody) {
    throw new CliError("AUTO_VOLUME_RECOVERY_FAILED", `第 ${chapter} 章内部正文剥壳后为空，无法补全上传版。`, undefined, 2);
  }
  let title = typeof opts["short-title"] === "string" && opts["short-title"].trim() ? opts["short-title"].trim() : null;
  if (!title) {
    const fallback = path.basename(chRel, ".md").match(/^第\d+章_(.+)$/);
    const heading = raw.match(/^#{1,6}\s*第\s*\d+\s*章\s+(.+)$/m);
    title = fallback?.[1]?.trim() || heading?.[1]?.trim() || null;
  }
  if (!title) {
    throw new CliError("INVALID_ARGS", `无法从第 ${chapter} 章内部文件推断短标题，请显式传 --short-title。`, undefined, 2);
  }
  const planned = chapterPlanNumbers(planCheck.vpRaw).sort((a, b) => a - b);
  const lastPlanned = planned[planned.length - 1];
  const finalChapter = chapter === lastPlanned && (run.policy.finalVolume === true || opts.final === true);
  if (opts.final === true && chapter !== lastPlanned) {
    throw new CliError("INVALID_ARGS", "--final 只能用于本卷最后一章且为全书终卷。", undefined, 2);
  }
  const titleInfo = validateShortTitle(title, { final: finalChapter });

  const volDirRel = `${FANQIE_UPLOAD.uploadDirName}/${run.volumeName}`;
  const fileName = `第${pad3(chapter)}章_${title}.txt`;
  const firstLine = `第${chapter}章 ${title}`;
  const uploadAbs = path.join(novelDir, ...volDirRel.split("/"), fileName);
  await mkdir(path.dirname(uploadAbs), { recursive: true });
  await atomicWrite(uploadAbs, `${firstLine}\n\n${plainBody}\n`);

  const collected = await collectEntityNames(novelDir, { state, layout });
  const style = analyzeProseStyle(plainBody, 3, [], {
    workplace: isWorkplaceGenre(state.genre),
    names: collected.names,
    chapter,
    dialogueMode: await chapterDialogueModeResolver(novelDir, state, layout)(chapter),
    customStyleRules: state.customStyleRules,
  });
  const tableAbs = await upsertUploadTable(novelDir, {
    volumeFolder: run.volumeName,
    chapter,
    title,
    titleChars: titleInfo.chars,
    chars: style.charCount,
    fileName,
    firstLine,
  });
  const audit = await auditUpload(novelDir, state, layout, {
    final: Boolean(run.policy.finalVolume || opts.final === true),
    onlyChapters: [chapter],
    chapterStats: buildChapterStatsMap(run),
  });

  run.chapters.push({
    chapter,
    title,
    titleChars: titleInfo.chars,
    chars: style.charCount,
    dashHits: style.dashHits,
    dialogueChars: style.dialogueChars,
    dialogueRatio: style.dialogueRatio,
    dialogueTurns: style.dialogueTurns,
    lengthStatus: style.lengthStatus,
    repairs: Number(run.cursor.attempt ?? 0),
    tensionDiagnostics: [],
    chapterPath: chRel,
    uploadPath: `${volDirRel}/${fileName}`,
    committedAt: new Date().toISOString(),
    recovered: true,
  });
  run.cursor = { chapter: chapter + 1, stage: "write", attempt: 0 };
  run.lastIssues = [];
  run.lastAudit = summarizeAudit(audit);
  if (run.policy.finalVolume || opts.final === true) run.policy.finalVolume = Boolean(run.policy.finalVolume || opts.final === true);
  await writeRun(novelDir, run);

  return {
    ok: true,
    recovered: true,
    chapter,
    title,
    titleChars: titleInfo.chars,
    chapterPath: chRel,
    upload: { path: `${volDirRel}/${fileName}`, firstLine },
    tablePath: relFromNovel(novelDir, tableAbs),
    audit: summarizeAudit(audit),
    style: { charCount: style.charCount, dashHits: style.dashHits, dialogueRatio: style.dialogueRatio, lengthStatus: style.lengthStatus },
    titleWarnings: titleInfo.warnings,
    runStatus: run.status,
    hint: `上传版已补全；继续运行 auto-volume next ${novelDir}。`,
  };
}

// ---------------------------------------------------------------------------
// review：节点复审报告回写 + 证据核验
// ---------------------------------------------------------------------------

export async function autoReview(novelDir, opts = {}, deps = {}) {
  if (!opts.report) {
    throw new CliError(
      "INVALID_ARGS",
      "用法: auto-volume review <novel-dir> --scope batch|volume --from A --to B --report <report.json>",
      undefined,
      2,
    );
  }
  const { state, layout, run } = await resolveRun(novelDir, opts);
  const allowed = run.status === "running" || (run.status === "blocked" && ["REVIEW_BLOCKED", "REVIEW_STRUCTURAL_BLOCKED"].includes(run.pausedReason));
  if (!allowed) {
    throw new CliError(
      "AUTO_VOLUME_NOT_RUNNING",
      `自动运行当前状态为 ${run.status}${run.pausedReason ? `（${run.pausedReason}）` : ""}，不允许回写复审报告。`,
      { status: run.status, pausedReason: run.pausedReason ?? null },
      2,
    );
  }
  const planCheck = await verifyPlanHashes(novelDir, run);
  if (!planCheck.ok) {
    blockRun(run, "PLAN_CHANGED", planCheck.message);
    await writeRun(novelDir, run);
    throw new CliError("AUTO_VOLUME_BLOCKED", planCheck.message, { reason: "PLAN_CHANGED" }, 2);
  }
  const planned = chapterPlanNumbers(planCheck.vpRaw).sort((a, b) => a - b);
  const currentHashes = await chapterHashesFor(novelDir, layout, planned);
  const pending = await computePendingReview(novelDir, layout, run, { planned, currentHashes });
  if (!pending) {
    throw new CliError(
      "NO_PENDING_REVIEW",
      "当前没有待完成的节点复审（尚未到达节点，或该节点复审已通过）。",
      { completedChapters: run.chapters.length, totalChapters: planned.length },
      2,
    );
  }
  const scope = typeof opts.scope === "string" ? opts.scope : pending.scope;
  const from = opts.from !== undefined ? parsePositiveInt(opts.from, "--from") : pending.from;
  const to = opts.to !== undefined ? parsePositiveInt(opts.to, "--to") : pending.to;
  if (scope !== pending.scope || from !== pending.from || to !== pending.to) {
    throw new CliError(
      "REVIEW_RANGE_MISMATCH",
      `待审节点固定为 ${pending.scope} 第 ${pending.from}–${pending.to} 章，不接受其它范围或跳审。`,
      { expected: pending, received: { scope, from, to } },
      2,
    );
  }

  let rawReport;
  try {
    const rawText = await readFile(path.resolve(String(opts.report)), "utf8");
    rawReport = /\.ya?ml$/i.test(String(opts.report)) ? parseYaml(rawText) : JSON.parse(rawText);
  } catch (err) {
    throw new CliError("INVALID_REVIEW_REPORT", `复审报告无法解析：${err.message}`, undefined, 2);
  }
  const findingsRaw = Array.isArray(rawReport)
    ? rawReport
    : rawReport && typeof rawReport === "object" && (Array.isArray(rawReport.findings) || Array.isArray(rawReport.issues))
      ? (rawReport.findings ?? rawReport.issues)
      : null;
  if (!Array.isArray(findingsRaw)) {
    throw new CliError("INVALID_REVIEW_REPORT", "复审报告须为 JSON 数组，或包含 findings 数组的对象。", undefined, 2);
  }

  const fileCache = new Map();
  const verified = [];
  const dropped = [];
  for (const finding of findingsRaw) {
    const severity = String(finding?.severity ?? "").toLowerCase();
    if (!REVIEW_SEVERITIES.includes(severity)) {
      dropped.push({ finding, reason: "severity 非法（须为 critical/high/medium/low）" });
      continue;
    }
    const p = String(finding?.path ?? "").replaceAll("\\", "/").trim();
    const excerpt = String(finding?.excerpt ?? "");
    if (!p || !excerpt.trim()) {
      dropped.push({ finding, reason: "缺少 path 或 excerpt" });
      continue;
    }
    const abs = path.resolve(novelDir, p);
    const relCheck = path.relative(novelDir, abs);
    if (relCheck.startsWith("..") || path.isAbsolute(relCheck)) {
      dropped.push({ finding, reason: "path 越出作品目录" });
      continue;
    }
    let content = fileCache.get(abs);
    if (content === undefined) {
      content = await readOptional(abs);
      if (content === null) content = null;
      fileCache.set(abs, content);
    }
    if (content === null) {
      dropped.push({ finding, reason: "证据文件不存在" });
      continue;
    }
    const needle = normalizedProse(excerpt);
    if (!needle || !normalizedProse(content).includes(needle)) {
      dropped.push({ finding, reason: "摘录无法在对应文件中定位（证据不成立）" });
      continue;
    }
    const category = String(finding.category ?? "general");
    const explicitFixScope = finding.fixScope === "local" || finding.fixScope === "structural" ? finding.fixScope : null;
    const localCategory = /timeline|continuity|address|isolation|accounting|style|称谓|称呼|隔离|算账|文风|时间线|连续性/i.test(category);
    const structuralCategory = /replan|major_plot|character_death|core_cp|ending|重排|大纲|主线|主要角色死亡|角色死亡|核心cp|感情线反转|结局/i.test(category);
    const fixScope = explicitFixScope ?? (structuralCategory || (severity === "critical" && !localCategory) ? "structural" : "local");
    verified.push({
      path: p,
      excerpt,
      severity,
      category,
      fixScope,
      explanation: String(finding.explanation ?? ""),
      recommendation: String(finding.recommendation ?? ""),
    });
  }

  const counts = { critical: 0, high: 0, medium: 0, low: 0 };
  for (const item of verified) counts[item.severity] += 1;
  const passed = counts.critical === 0 && counts.high === 0;

  const chapterHashes = {};
  const rangeChapters = [];
  for (let c = from; c <= to; c += 1) rangeChapters.push(c);
  for (const c of rangeChapters) {
    if (!currentHashes[c]) {
      throw new CliError("REVIEW_PENDING_CHAPTERS", `第 ${c} 章内部正文缺失，无法完成第 ${from}–${to} 章复审。`, { chapter: c }, 2);
    }
    chapterHashes[c] = currentHashes[c];
  }

  const now = new Date().toISOString();
  const reviewsDir = path.join(novelDir, layout.reviewsDir);
  await mkdir(reviewsDir, { recursive: true });
  const baseName = `auto-vol${run.volume}-ch${from}-${to}`;
  const jsonRel = `${layout.reviewsDir}/${baseName}.json`;
  const mdRel = `${layout.reviewsDir}/${baseName}.md`;
  const blockingAll = verified.filter((v) => v.severity === "critical" || v.severity === "high");
  const structuralAll = blockingAll.filter((item) => item.fixScope === "structural");
  const localAll = blockingAll.filter((item) => item.fixScope === "local");
  const payload = {
    schemaVersion: 1,
    kind: "auto-volume-review",
    volume: run.volume,
    runId: run.runId,
    scope,
    from,
    to,
    reviewedAt: now,
    passed,
    counts,
    verifiedFindings: verified,
    structuralFindings: structuralAll,
    localFindings: localAll,
    droppedFindings: dropped.map((d) => ({ reason: d.reason, finding: d.finding })),
    chapterHashes,
    reportSource: path.resolve(String(opts.report)),
  };
  await atomicWrite(path.join(novelDir, jsonRel), `${JSON.stringify(payload, null, 2)}\n`);
  const mdLines = [
    `# 自动运行节点复审（第${run.volume}卷 第${from}–${to}章）`,
    "",
    `- 范围：${scope === "volume" ? "卷末复审" : "批次复审"}（第 ${from}–${to} 章）`,
    `- 结论：${passed ? "通过" : "阻断"}（critical ${counts.critical} / high ${counts.high} / medium ${counts.medium} / low ${counts.low}）`,
    `- 证据不成立被剔除：${dropped.length} 条`,
    `- 复审时间：${now}`,
    "",
    "## 通过证据核验的问题",
    "",
    ...(verified.length
      ? verified.map((v) => `- [${v.severity}] ${v.path}：${v.explanation || v.excerpt}${v.recommendation ? `（建议：${v.recommendation}）` : ""}`)
      : ["- 无"]),
    "",
    "## 被剔除的条目（不计入阻断判定）",
    "",
    ...(dropped.length
      ? dropped.map((d) => `- ${d.reason}：${JSON.stringify(d.finding).slice(0, 160)}`)
      : ["- 无"]),
    "",
  ];
  await atomicWrite(path.join(novelDir, mdRel), `${mdLines.join("\n")}\n`);

  const reviewRecord = {
    scope,
    from,
    to,
    passed,
    counts,
    droppedCount: dropped.length,
    structuralFindings: structuralAll,
    localFindings: localAll,
    reportPath: jsonRel,
    reportMdPath: mdRel,
    chapterHashes,
    reviewedAt: now,
  };
  run.reviews.push(reviewRecord);

  if (!passed) {
    const blocking = blockingAll;
    const structuralFindings = structuralAll;
    const localFindings = localAll;
    const mediumFindings = verified.filter((v) => v.severity === "medium");
    const fixKey = `${scope}:${from}-${to}`;
    const maxReviewFix = Number(run.policy.maxReviewFix ?? DEFAULT_MAX_REVIEW_FIX);
    const fixAttempt = Number(run.reviewFixAttempts?.[fixKey] ?? 0) + 1;
    const allowAutoFix = structuralFindings.length === 0 && run.policy.autoFixReview !== false && opts["no-auto-fix-review"] !== true && fixAttempt <= maxReviewFix;
    run.lastReview = { scope, from, to, passed, counts, structuralFindings, localFindings, reportPath: jsonRel };

    if (allowAutoFix) {
      run.reviewFixAttempts[fixKey] = fixAttempt;
      run.status = "running";
      run.pausedReason = null;
      run.cursor.stage = "fix_review";
      run.lastIssues = blocking.map((v) => `[${v.severity}] ${v.path}：${v.explanation || v.excerpt}`);
      run.lastPendingFix = { scope, from, to, attempt: fixAttempt, maxReviewFix, reportPath: jsonRel, reportMdPath: mdRel, blockingFindings: blocking, structuralFindings, localFindings, mediumFindings };
      await writeRun(novelDir, run);
      return {
        ok: true,
        passed: false,
        action: "fix_review",
        status: run.status,
        autoFixAllowed: true,
        reviewFixAttempt: fixAttempt,
        maxReviewFix,
        scope,
        from,
        to,
        counts,
        droppedFindings: dropped.length,
        verifiedFindings: verified.length,
        reportPath: jsonRel,
        reportMdPath: mdRel,
        blockingFindings: blocking,
        structuralFindings,
        localFindings,
        mediumFindings,
        message: `复审发现 ${blocking.length} 项 critical/high（及 ${mediumFindings.length} 项 medium）；已进入自动修复（第 ${fixAttempt}/${maxReviewFix} 轮），无需询问作者。`,
        hint: "不要停下来提示或截断：直接按 blockingFindings（及安全 medium 项）修改对应章节正文（涉及人物生死/CP/结局或 replan 才停），随后调用 auto-volume sync-upload 同步上传版/对照表/哈希，并立即重跑同范围 auto-volume review。",
      };
    }

    run.lastPendingFix = null;
    const pauseReason = structuralFindings.length ? "REVIEW_STRUCTURAL_BLOCKED" : "REVIEW_BLOCKED";
    blockRun(run, pauseReason, `第 ${from}–${to} 章复审发现 ${blocking.length} 项 critical/high 问题（其中结构性 ${structuralFindings.length} 项），自动运行阻断，等待作者处理。`, {
      issues: blocking.map((v) => `[${v.severity}] ${v.path}：${v.explanation || v.excerpt}`),
      scope,
      from,
      to,
      structuralFindings,
      localFindings,
      reportPath: jsonRel,
    });
    await writeRun(novelDir, run);
    return {
      ok: true,
      passed: false,
      action: "blocked",
      status: run.status,
      pausedReason: run.pausedReason,
      scope,
      from,
      to,
      counts,
      droppedFindings: dropped.length,
      verifiedFindings: verified.length,
      reportPath: jsonRel,
      reportMdPath: mdRel,
      blockingFindings: blocking,
      structuralFindings,
      localFindings,
      message: structuralFindings.length
        ? `复审发现 ${structuralFindings.length} 项结构性问题，已阻断自动流程；需作者决策并修稿后重新提交 review（不可直接 resume）。`
        : `复审未通过：${blocking.length} 项 critical/high；已阻断自动流程，需作者处理后重新 review 或 resume。`,
    };
  }

  const fixKey = `${scope}:${from}-${to}`;
  if (run.reviewFixAttempts && fixKey in run.reviewFixAttempts) delete run.reviewFixAttempts[fixKey];
  run.lastPendingFix = null;
  run.status = "running";
  run.pausedReason = null;
  run.lastContextStaticDigest = null;
  run.lastIssues = [];
  run.lastError = null;
  run.cursor.stage = scope === "volume" ? "ready_close" : "write";
  run.lastReview = { scope, from, to, passed, counts, structuralFindings: [], localFindings: [], reportPath: jsonRel };
  if (run.chapters.length > 0) {
    try {
      const fullAudit = await auditUpload(novelDir, state, layout, { final: scope === "volume" && Boolean(run.policy.finalVolume) });
      run.lastAudit = summarizeAudit(fullAudit);
    } catch { /* autoClose strictly gates upload audit errors */ }
  }
  await writeRun(novelDir, run);

  const contextRefreshHint = scope === "batch"
    ? `已完成第 ${from}–${to} 章批次复审，建议先执行 /compact 或开新对话再跑下一批（磁盘状态机与 assemble-context 无缝衔接），也可直接继续。`
    : null;

  return {
    ok: true,
    passed: true,
    action: scope === "volume" ? "close" : "write",
    status: run.status,
    scope,
    from,
    to,
    counts,
    droppedFindings: dropped.length,
    verifiedFindings: verified.length,
    reportPath: jsonRel,
    reportMdPath: mdRel,
    ...(contextRefreshHint ? { contextRefreshHint } : {}),
    message: scope === "volume"
      ? "卷末复审通过；下一步运行 auto-volume close。"
      : "批次复审通过；继续运行 auto-volume next 写下一章（建议先 /compact 或新开对话刷新主会话上下文）。",
  };
}

// ---------------------------------------------------------------------------
// close：卷末报告（停在等待作者确认，不自动推进下一卷）
// ---------------------------------------------------------------------------

export async function autoClose(novelDir, opts = {}, deps = {}) {
  const { state, layout, run } = await resolveRun(novelDir, opts);
  if (run.status === "awaiting_author" && run.reportPath) {
    return {
      ok: true,
      alreadyClosed: true,
      action: "awaiting_author",
      status: run.status,
      volume: run.volume,
      reportPath: run.reportPath,
      message: "本卷自动运行已结束并停在等待作者确认。",
    };
  }
  const retryAllowed = run.status === "running" || (run.status === "blocked" && run.pausedReason === "CLOSE_GATED");
  if (!retryAllowed) {
    throw new CliError(
      "AUTO_VOLUME_NOT_RUNNING",
      `自动运行当前状态为 ${run.status}${run.pausedReason ? `（${run.pausedReason}）` : ""}，不能执行 close。`,
      { status: run.status, pausedReason: run.pausedReason ?? null },
      2,
    );
  }
  const planCheck = await verifyPlanHashes(novelDir, run);
  if (!planCheck.ok) {
    blockRun(run, "PLAN_CHANGED", planCheck.message);
    await writeRun(novelDir, run);
    throw new CliError("AUTO_VOLUME_BLOCKED", planCheck.message, { reason: "PLAN_CHANGED" }, 2);
  }
  const planned = chapterPlanNumbers(planCheck.vpRaw).sort((a, b) => a - b);
  const total = planned.length;
  const maxPlanned = planned[total - 1];
  const closeGateFail = async (reason, message, extra = {}) => {
    if (run.status !== "blocked" || run.pausedReason !== "CLOSE_GATED") {
      blockRun(run, "CLOSE_GATED", message, extra);
    } else {
      run.lastIssues = [message, ...(Array.isArray(extra.issues) ? extra.issues : [])].slice(0, 30);
    }
    await writeRun(novelDir, run);
    throw new CliError(
      "VOLUME_CLOSE_BLOCKED",
      message,
      { reason, ...extra, runStatus: run.status, pausedReason: run.pausedReason },
      2,
    );
  };

  if (run.chapters.length !== total || state.nextChapter !== maxPlanned + 1 || run.cursor.chapter !== state.nextChapter) {
    await closeGateFail(
      "VOLUME_NOT_COMPLETE",
      `本卷尚未全部提交完成（已记录 ${run.chapters.length}/${total} 章，state.nextChapter=${state.nextChapter}，期望 ${maxPlanned + 1}），不能 close。`,
      { completedChapters: run.chapters.length, totalChapters: total },
    );
  }

  const currentHashes = await chapterHashesFor(novelDir, layout, planned);
  const volReview = run.reviews.find(
    (r) => r.scope === "volume" && r.passed && r.from === planned[0] && r.to === maxPlanned && reviewIsValid(r, currentHashes),
  );
  if (!volReview) {
    await closeGateFail(
      "VOLUME_REVIEW_REQUIRED",
      "缺少有效的卷末复审通过记录（或复审后章节被改动而失效），请先完成卷末复审再 close。",
      { command: `auto-volume review <novel-dir> --scope volume --from ${planned[0]} --to ${maxPlanned} --report <report.json>` },
    );
  }

  const allDiags = run.chapters.flatMap((c) => (c.tensionDiagnostics ?? []).map((d) => ({ chapter: c.chapter, ...d })));
  if (run.policy.strictTension === true && allDiags.length > 0) {
    await closeGateFail(
      "TENSION_ANOMALY",
      `--strict-tension 下本卷存在 ${allDiags.length} 项张力诊断异常，需作者处理后才能 close。`,
      { issues: allDiags.map((d) => `第${d.chapter}章 ${d.type}：${d.message ?? ""}`) },
    );
  }

  const finalVolume = opts["final-volume"] === true || run.policy.finalVolume === true;
  const audit = await auditUpload(novelDir, state, layout, { final: finalVolume });
  if (!audit.passed) {
    const first = audit.issues[0];
    await closeGateFail(
      "UPLOAD_AUDIT_FAILED",
      `番茄上传版审计未通过（${audit.issues.length} 项，首项：${first?.message ?? first?.code}），不能 close。`,
      {
        issues: audit.issues.slice(0, 12).map((i) => `[${i.code}] ${i.path}：${i.message}`),
        audit: summarizeAudit(audit),
      },
    );
  }

  const totalChars = run.chapters.reduce((sum, c) => sum + Number(c.chars ?? 0), 0);
  const avgChars = run.chapters.length ? Math.round(totalChars / run.chapters.length) : 0;
  const dashTotal = run.chapters.reduce((sum, c) => sum + Number(c.dashHits ?? 0), 0);
  const dialogueCharsTotal = run.chapters.reduce((sum, c) => sum + Number(c.dialogueChars ?? 0), 0);
  const volumeDialogueRatio = totalChars > 0 ? Number((dialogueCharsTotal / totalChars).toFixed(3)) : 0;
  const repairsTotal = run.chapters.reduce((sum, c) => sum + Number(c.repairs ?? 0), 0);

  const now = new Date().toISOString();
  const reportRel = `${layout.reviewsDir}/volume-${run.volume}-auto-run.md`;
  const reportAbs = path.join(novelDir, layout.reviewsDir, `volume-${run.volume}-auto-run.md`);
  const reviewLines = run.reviews.map((r) => `- ${r.scope === "volume" ? "卷末复审" : "批次复审"} 第 ${r.from}–${r.to} 章：${r.passed ? "通过" : "阻断"}（critical ${r.counts?.critical ?? 0} / high ${r.counts?.high ?? 0} / medium ${r.counts?.medium ?? 0} / low ${r.counts?.low ?? 0}；报告 ${r.reportPath}）`);
  const diagLines = allDiags.length
    ? allDiags.map((d) => `- 第 ${d.chapter} 章 ${d.type}（第 ${d.fromChapter}–${d.toChapter} 章）：${d.message ?? ""}`)
    : ["- 无"];
  const chapterRows = run.chapters.map((c) => {
    const ratioPct = `${((Number(c.dialogueRatio ?? 0)) * 100).toFixed(0)}%`;
    const diagCount = (c.tensionDiagnostics ?? []).length;
    return `| ${c.chapter} | ${c.title} | ${c.chars} | ${ratioPct} | ${c.dashHits} | ${c.repairs ?? 0} | ${diagCount} |`;
  });
  const reportLines = [
    `# 第${run.volume}卷 自动连载运行报告（${run.volumeName}）`,
    "",
    `- 运行 ID：${run.runId}`,
    `- 状态：本卷已自动跑完，停在等待作者抽检确认（未自动推进下一卷）`,
    `- 生成时间：${now}`,
    `- 计划/曲线哈希：\`${run.planHashes?.planSha256?.slice(0, 12)}\` / \`${run.planHashes?.curveSha256?.slice(0, 12)}\``,
    finalVolume ? "- 终卷声明：是（按全书终卷核对，含结局标记放行）" : "- 终卷声明：否（如需上传版出现结局标记，请用 --final-volume 重新 close）",
    "",
    "## 章节汇总",
    "",
    "| 章号 | 短标题 | 正文字数 | 对话占比 | 破折号 | 重写次数 | 张力诊断数 |",
    "| --- | --- | --- | --- | --- | --- | --- |",
    ...chapterRows,
    "",
    `- 合计：${run.chapters.length} 章 / ${totalChars} 字 / 平均 ${avgChars} 字 / 破折号累计 ${dashTotal} 处（全书红线 ≤${DASH_LIMIT.book} 处）`,
    `- 卷内加权对话占比：${(volumeDialogueRatio * 100).toFixed(0)}%；重写总次数：${repairsTotal}`,
    "",
    "## 番茄上传版审计（audit-upload）",
    "",
    `- 结论：${audit.passed ? "通过" : "未通过"}`,
    `- 章节数：${audit.chapterCount}；卷数：${audit.volumeCount}；告警：${audit.warnings.length}`,
    `- 全书累计：总字数 ${audit.stats.totalChars}，破折号 ${audit.stats.dashTotal}（上限 ${audit.stats.bookDashLimit}），对话占比 ${(audit.stats.overallDialogueRatio * 100).toFixed(0)}%`,
    audit.warnings.length ? `- 告警清单：${audit.warnings.map((w) => `[${w.code}] ${w.path}`).join("；")}` : "- 告警清单：无",
    "",
    "## 节点复审记录",
    "",
    ...(reviewLines.length ? reviewLines : ["- 无"]),
    "",
    "## 张力诊断汇总",
    "",
    ...diagLines,
    "",
    "## 遗留问题",
    "",
    "- 无未决 critical/high（卷末复审已通过、证据核验已剔除无效摘录）",
    run.lastIssues?.length ? `- 运行期 lastIssues：${run.lastIssues.map((x) => String(x)).slice(0, 5).join("；")}` : "- 运行期无遗留 lastIssues",
    "",
    "## 下一步（需作者操作，自动流程不会代办）",
    "",
    "1. 作者抽检：抽读卷首、卷中转折与卷末章，确认人物弧、伏笔回收与节奏符合预期。",
    `2. 确认后手动执行 \`advance-volume\` 进入下一卷，并重新运行 \`sync-hashes --confirm-plan\` 确认新卷计划与曲线后再启动下一轮 auto-volume。`,
    finalVolume
      ? "3. 本书为全书终卷：作者确认后执行 `set-phase <novel-dir> --phase completed`，并按 references/10 核对完结卡档字数与《投稿前必查》9 条审稿红线。"
      : "3. 若本卷上传版需调整，修改后重新运行 `audit-upload`；任何正文改动都会使对应复审失效，需重跑节点复审。",
    "",
  ];
  await mkdir(path.dirname(reportAbs), { recursive: true });
  await atomicWrite(reportAbs, `${reportLines.join("\n")}\n`);

  run.status = "awaiting_author";
  run.pausedReason = null;
  run.cursor.stage = "awaiting_author";
  run.reportPath = reportRel;
  run.closedAt = now;
  run.lastAudit = summarizeAudit(audit);
  run.finalVolume = finalVolume;
  run.lastIssues = [];
  await writeRun(novelDir, run);

  return {
    ok: true,
    action: "awaiting_author",
    status: run.status,
    volume: run.volume,
    volumeName: run.volumeName,
    reportPath: reportRel,
    finalVolume,
    summary: {
      chapterCount: run.chapters.length,
      totalChars,
      avgChars,
      dashTotal,
      bookDashLimit: DASH_LIMIT.book,
      volumeDialogueRatio,
      overallDialogueRatio: audit.stats.overallDialogueRatio,
      repairsTotal,
      reviewCount: run.reviews.length,
      tensionDiagnosticCount: allDiags.length,
    },
    audit: summarizeAudit(audit),
    message: "本卷自动运行完成并停在 awaiting_author；请作者抽检后再手动执行 advance-volume（流程不会自动推进下一卷）。",
  };
}

// ---------------------------------------------------------------------------
// status / pause / resume / abort
// ---------------------------------------------------------------------------

function summarizeRun(run) {
  return {
    runId: run.runId,
    volume: run.volume,
    volumeName: run.volumeName,
    status: run.status,
    pausedReason: run.pausedReason ?? null,
    cursor: run.cursor,
    policy: run.policy,
    planHashes: run.planHashes,
    completedChapters: run.chapters.length,
    chapters: run.chapters.map((c) => ({
      chapter: c.chapter,
      title: c.title,
      chars: c.chars,
      dashHits: c.dashHits,
      dialogueRatio: c.dialogueRatio,
      repairs: c.repairs ?? 0,
      tensionDiagnostics: (c.tensionDiagnostics ?? []).length,
      recovered: Boolean(c.recovered),
    })),
    reviews: run.reviews.map((r) => ({
      scope: r.scope,
      from: r.from,
      to: r.to,
      passed: r.passed,
      counts: r.counts,
      reportPath: r.reportPath,
      reviewedAt: r.reviewedAt,
    })),
    lastReview: run.lastReview ?? null,
    lastContextStaticDigest: run.lastContextStaticDigest ?? null,
    contextBaseline: {
      hasBaseline: Boolean(run.lastContextStaticDigest),
      staticDigest: run.lastContextStaticDigest ?? null,
    },
    lastIssues: run.lastIssues ?? [],
    lastError: run.lastError ?? null,
    lastAudit: run.lastAudit ?? null,
    reportPath: run.reportPath ?? null,
    createdAt: run.createdAt,
    updatedAt: run.updatedAt,
    closedAt: run.closedAt ?? null,
  };
}

export async function autoStatus(novelDir, opts = {}) {
  const { state } = await loadState(novelDir);
  const volume = opts.volume !== undefined ? parsePositiveInt(opts.volume, "--volume") : state.currentVolume;
  const run = await readRun(novelDir, volume);
  if (!run) {
    return {
      ok: true,
      hasRun: false,
      currentVolume: state.currentVolume,
      nextChapter: state.nextChapter,
      hint: "尚未启动 auto-volume；先运行 auto-volume preflight <novel-dir> 检查前置条件。",
    };
  }
  const planRaw = await readOptional(path.join(novelDir, run.volumePlanRel));
  const planned = planRaw !== null ? chapterPlanNumbers(planRaw).sort((a, b) => a - b) : [];
  return {
    ok: true,
    hasRun: true,
    currentVolume: state.currentVolume,
    nextChapter: state.nextChapter,
    totalChapters: planned.length,
    run: summarizeRun(run),
    runFile: `${AUTORUN_DIR_REL}/volume-${pad3(run.volume)}.yaml`,
  };
}

export async function autoPause(novelDir, opts = {}) {
  const { run } = await resolveRun(novelDir, opts);
  if (run.status !== "running") {
    throw new CliError("AUTO_VOLUME_NOT_RUNNING", `当前状态为 ${run.status}，只有 running 状态可 pause。`, { status: run.status }, 2);
  }
  run.status = "paused";
  run.pausedReason = "AUTHOR_PAUSED";
  await writeRun(novelDir, run);
  return { ok: true, status: run.status, pausedReason: run.pausedReason, cursor: run.cursor, message: "已暂停；作者确认后运行 auto-volume resume 继续。" };
}

export async function autoResume(novelDir, opts = {}) {
  const { state, layout, run } = await resolveRun(novelDir, opts);
  if (run.status === "blocked" && run.pausedReason === "REVIEW_STRUCTURAL_BLOCKED") {
    throw new CliError("AUTO_VOLUME_NOT_RESUMABLE", "结构性复审阻断必须先修复 finding 并重新提交 review，不能直接 resume。", { status: run.status, pausedReason: run.pausedReason }, 2);
  }
  if (!["paused", "blocked"].includes(run.status)) {
    throw new CliError(
      "AUTO_VOLUME_NOT_RESUMABLE",
      `当前状态为 ${run.status}（${run.pausedReason ?? "无"}），只有 paused 或 blocked 可以 resume；awaiting_author/aborted 需人工推进下一卷或重新 start。`,
      { status: run.status, pausedReason: run.pausedReason ?? null },
      2,
    );
  }
  const prevReason = run.pausedReason ?? null;
  const planCheck = await verifyPlanHashes(novelDir, run);
  if (!planCheck.ok) {
    blockRun(run, "PLAN_CHANGED", planCheck.message);
    await writeRun(novelDir, run);
    throw new CliError("AUTO_VOLUME_BLOCKED", planCheck.message, { reason: "PLAN_CHANGED", runStatus: run.status }, 2);
  }
  if (state.nextChapter !== run.cursor.chapter && state.nextChapter !== run.cursor.chapter + 1) {
    const message = `作品 nextChapter=${state.nextChapter} 与游标 chapter=${run.cursor.chapter} 不一致，无法 resume。`;
    blockRun(run, "STATE_DRIFT", message);
    await writeRun(novelDir, run);
    throw new CliError("AUTO_VOLUME_BLOCKED", message, { reason: "STATE_DRIFT", runStatus: run.status }, 2);
  }
  let resetAttempt = false;
  if (prevReason === "MAX_REPAIR_EXCEEDED") {
    run.cursor.attempt = 0;
    run.cursor.stage = "repair";
    run.lastIssues = [];
    resetAttempt = true;
  }
  run.status = "running";
  run.pausedReason = null;
  run.lastError = null;
  run.lastContextStaticDigest = null;
  await writeRun(novelDir, run);
  const next = await evaluateNext(novelDir, state, layout, run, { persist: true });
  return {
    ok: true,
    status: run.status,
    previousPausedReason: prevReason,
    attemptReset: resetAttempt,
    nextAction: next.action,
    cursor: run.cursor,
    message: resetAttempt
      ? "已恢复运行并重置本章重写次数（作者介入视为新一轮修复）。"
      : "已恢复运行。",
  };
}

export async function autoAbort(novelDir, opts = {}) {
  const { run } = await resolveRun(novelDir, opts);
  if (["awaiting_author", "aborted"].includes(run.status)) {
    throw new CliError("AUTO_VOLUME_NOT_RUNNING", `当前状态为 ${run.status}，无需 abort。`, { status: run.status }, 2);
  }
  run.status = "aborted";
  run.pausedReason = "AUTHOR_ABORTED";
  await writeRun(novelDir, run);
  return {
    ok: true,
    status: run.status,
    pausedReason: run.pausedReason,
    message: "自动运行已终止；已提交的章节与上传版保持不变，可重新 start 覆盖运行记录。",
  };
}
