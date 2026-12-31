#!/usr/bin/env node
// Zero-dependency deterministic CLI for novel and Obsidian vault workflows.
// Requires Node.js 20+ (no external packages).

import { randomUUID } from "node:crypto";
import { recordUsage } from "./lib/meme-writing.mjs";
import { prepareLibrary } from "./lib/meme-library.mjs";
import { scanMemes } from "./lib/meme-radar.mjs";
import { PLATFORMS as MEME_PLATFORMS } from "./lib/meme-sources.mjs";
import { mkdir, readFile, readdir } from "node:fs/promises";
import { realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  CliError,
  atomicWrite,
  contentHash,
  normalizedProse,
  pad3,
  parseFlags,
  parseFrontmatter,
  parseJsonOrYaml,
  parseListFlag,
  readOptional,
  sanitizeFileSegment,
  stripFrontmatter,
} from "./lib/common.mjs";
import {
  assertSafeChapterPattern,
  computeRadarScore,
  createAdaptationProposal,
  splitReferenceFile,
  transitionAdaptationStatus,
  validateAdaptationObject,
  verifyEvidenceFile,
} from "./lib/deconstruction.mjs";
import {
  FANQIE_BOARD_LABELS,
  FANQIE_CHANNEL_LABELS,
  MARKET_SOURCES,
  MarketRadarError,
  buildMarketContext,
  buildQuickStartSeeds,
  diffSnapshots,
  discoverFanqieCategorySources,
  getMarketSnapshot,
  getMarketStatus,
  getMarketSummary,
  hasPrivateUseCharacters,
  isGoldenTitle,
  listMarketHistory,
  parseFanqieDetail,
  parseFanqieRanking,
  parseJinjiangRanking,
  parseQidianRanking,
  parseReadCount,
  pickQuickStartSeed,
  recordMarketPreference,
  renderMarketRadarHtml,
  resolveMarketPaths,
  saveMarketSummary,
  scanMarketRadar,
  summarizeMarketTrends,
  validateAndNormalizeSummary,
  writeMarketReports,
} from "./lib/market-radar.mjs";
import {
  KEBAB_ID,
  advanceVolume,
  assembleChapterContext,
  chapterDialogueModeResolver,
  chapterPlanNumbers,
  chineseChapterNumber,
  computeBookStats,
  createTransaction,
  extractCharacterDisplayName,
  extractCharacterId,
  evaluateCriticBloat,
  getLayout,
  hasDefinedCharacterAppearance,
  isAuthorityPlanPath,
  listNovelDiskFiles,
  listPreferences,
  loadState,
  mergeLedger,
  mergeLedgerWithDiagnostics,
  normalizeRelPath,
  parseDialogueModeOverride,
  recordPreference,
  runTransactionalWrites,
  saveState,
  setNovelPhase,
  setStyleSample,
  setCooccurrenceRule,
  removeCooccurrenceRule,
  syncObsidianLedgers,
  validateLedgerObject,
} from "./lib/novel-store.mjs";
import {
  analyzeProseStyle,
  chapterOverlapRatio,
  readDialoguePrefix,
  shingleContainmentRatio,
} from "./lib/prose-style.mjs";
import { CHAPTER_LENGTH, DASH_LIMIT, PLATFORM_RULES_VERSION } from "./lib/platform-rules.mjs";
import { collectEntityNames, resolveNameList } from "./lib/entity-names.mjs";
import { auditFanqieUpload } from "./lib/upload-audit.mjs";
import { fanqiePublishCommand } from "./lib/fanqie-publish.mjs";
import { cleanDraft } from "./lib/draft-cleaning.mjs";
import { PROMPT_CONTRACT_VERSION, buildGachaPrompt, buildGoldenThreeAuditPrompt, buildPromptContract } from "./lib/prompt-contracts.mjs";
import { applyVerifierToCritic } from "./lib/verifier.mjs";
import { getDraftSnapshot, listDraftSnapshots, saveDraftSnapshot } from "./lib/draft-snapshots.mjs";
import { exportLaobaiProject, validateLaobaiBackup } from "./lib/laobai-export.mjs";
import { buildInitRuleCardsPrompt, describeRuleCards, getEnabledRuleCards, parseRuleCardIdList, resolveRuleCardPreset } from "./lib/rule-cards.mjs";
import {
  autoAbort,
  autoClose,
  autoNext,
  autoPause,
  autoPrecheck,
  autoPreflight,
  autoResume,
  autoReview,
  autoStart,
  autoStatus,
  autoSubmit,
  autoSyncUpload,
  autoUpload,
  withAutoVolumeLock,
} from "./lib/auto-volume.mjs";
import { parseYaml, stringifyYaml } from "./lib/simple-yaml.mjs";
import { workflowNext } from "./lib/workflow-next.mjs";
import {
  diagnoseTension,
  markAuthorEdits,
  validateTargetCurve,
  validateTensionPoint,
} from "./lib/tension.mjs";

// Preserve all baseline exports + export new helpers
export {
  FANQIE_BOARD_LABELS,
  FANQIE_CHANNEL_LABELS,
  MARKET_SOURCES,
  discoverFanqieCategorySources,
  isGoldenTitle,
  parseReadCount,
  summarizeMarketTrends,
  PROMPT_CONTRACT_VERSION,
  analyzeProseStyle,
  applyVerifierToCritic,
  assertSafeChapterPattern,
  assembleChapterContext,
  buildGoldenThreeAuditPrompt,
  buildGachaPrompt,
  buildPromptContract,
  buildMarketContext,
  buildQuickStartSeeds,
  chapterOverlapRatio,
  chapterPlanNumbers,
  chineseChapterNumber,
  cleanDraft,
  computeBookStats,
  contentHash,
  createAdaptationProposal,
  createTransaction,
  diagnoseTension,
  exportLaobaiProject,
  diffSnapshots,
  getLayout,
  getDraftSnapshot,
  getMarketStatus,
  hasDefinedCharacterAppearance,
  hasPrivateUseCharacters,
  listPreferences,
  listDraftSnapshots,
  markAuthorEdits,
  mergeLedger,
  normalizedProse,
  parseFanqieDetail,
  parseFanqieRanking,
  parseFrontmatter,
  parseJinjiangRanking,
  parseQidianRanking,
  pickQuickStartSeed,
  recordMarketPreference,
  recordPreference,
  saveDraftSnapshot,
  renderMarketRadarHtml,
  runTransactionalWrites,
  scanMarketRadar,
  shingleContainmentRatio,
  stripFrontmatter,
  setStyleSample,
  transitionAdaptationStatus,
  validateAdaptationObject,
  validateLaobaiBackup,
  validateAndNormalizeSummary,
};

const COMMAND_LIST = [
  "init", "status", "workflow-next", "sync-hashes", "sync-obsidian", "validate", "set-genre",
  "check-overlap", "check-style", "read-dialogue", "commit-chapter", "audit-upload", "auto-volume",
  "advance-volume", "set-phase", "assemble-context", "pref",
  "build-prompt", "clean-draft",
  "apply-verifier", "golden3-audit",
  "snapshot-draft", "list-drafts", "show-draft", "style-sample", "gacha-prompt",
  "rule-cards", "style-rules",
  "diagnose-tension", "verify-evidence", "split-reference", "radar-score",
  "fanqie-publish",
  "adapt-proposal", "approve-adaptation", "stats", "export-txt", "export-laobai-json",
  "market-scan", "market-status", "market-history", "market-context",
  "market-save-summary", "market-quickstart", "market-export-html",
].join(", ");

const GENRE_PATTERN = /^[a-z0-9-]{1,32}$/;

function isWorkplaceGenre(genre) {
  return typeof genre === "string" && /workplace|职场/i.test(genre);
}

function resolveGenreFlag(flags, state) {
  const explicit = typeof flags.genre === "string" && flags.genre.trim() ? flags.genre.trim() : null;
  if (explicit && !GENRE_PATTERN.test(explicit)) throw new CliError("INVALID_GENRE", `genre 仅支持小写字母、数字与连字符（如 workplace）：${explicit}`);
  if (flags.workplace === true) return "workplace";
  if (explicit) return explicit;
  return state?.genre ?? null;
}

async function resolveNamesForCli(flags, { novelDir = null, ctx = null } = {}) {
  let base = [];
  if (novelDir) {
    const collected = await collectEntityNames(novelDir, ctx);
    base = collected.names;
  }
  return resolveNameList({
    namesFlag: flags.names,
    namesFile: flags["names-file"] ? String(flags["names-file"]) : null,
    baseNames: base,
  });
}

async function cmdInit(positional, flags) {
  const novelDir = path.resolve(positional[0] ?? "");
  if (!positional[0]) throw new CliError("INVALID_ARGS", "用法: init <novel-dir> --title <书名> [--layout obsidian|standard] [--scope long|short] [--mode milestone|autonomous_opening] [--genre workplace]");
  const title = String(flags.title ?? "未命名作品").trim() || "未命名作品";
  const layoutName = String(flags.layout ?? "obsidian");
  if (!["obsidian", "standard"].includes(layoutName)) throw new CliError("INVALID_LAYOUT", "layout 仅支持 obsidian 或 standard");
  const scope = String(flags.scope ?? "long");
  if (!["long", "short"].includes(scope)) throw new CliError("INVALID_SCOPE", "scope 仅支持 long 或 short");
  const mode = String(flags.mode ?? "milestone");
  if (!["milestone", "autonomous_opening"].includes(mode)) throw new CliError("INVALID_MODE", "mode 仅支持 milestone 或 autonomous_opening");
  const genre = typeof flags.genre === "string" && flags.genre.trim() ? flags.genre.trim() : null;
  if (genre && !GENRE_PATTERN.test(genre)) throw new CliError("INVALID_GENRE", `genre 仅支持小写字母、数字与连字符（如 workplace）：${genre}`);

  const layout = getLayout(layoutName);
  if (await readOptional(path.join(novelDir, ".ani-novel/novel-state.yaml")) !== null || await readOptional(path.join(novelDir, "novel-state.yaml")) !== null) {
    throw new CliError("NOVEL_EXISTS", "该目录已存在 novel-state.yaml。");
  }
  for (const d of layout.initDirs) await mkdir(path.join(novelDir, d), { recursive: true });

  const now = new Date().toISOString();
  const ideas = "# 灵感记录\n\n";
  await atomicWrite(path.join(novelDir, layout.ideasRel), ideas);

  const state = {
    schemaVersion: 2,
    novelId: randomUUID(),
    title,
    layout: layoutName,
    scope,
    ...(genre ? { genre } : {}),
    phase: "discovery",
    currentVolume: 1,
    nextChapter: 1,
    approvalMode: mode,
    files: {
      [layout.ideasRel]: {
        sha256: contentHash(ideas),
        version: 1,
        source: "author",
        protected: true,
        updatedAt: now,
      },
    },
    updatedAt: now,
  };
  await saveState(novelDir, state, layout);
  const result = {
    ok: true,
    novelDir,
    layout: layoutName,
    scope,
    ...(genre ? { genre } : {}),
    state,
    ruleCardsPrompt: buildInitRuleCardsPrompt(mode),
  };
  if (flags["prepare-memes"] === true) {
    try {
      result.memeLibrary = await prepareLibrary({dir:novelDir,layout,state},{
        offline:flags.offline===true,
        scan:()=>scanMemes(null,{days:2,timeout:9000,source:"auto",platforms:Object.keys(MEME_PLATFORMS),searxng:process.env.SEARXNG_URL,limit:50}),
      });
    } catch (err) {
      result.memeLibrary = {ready:false,code:err.code??"LIBRARY_UNAVAILABLE",message:"已建书，梗库暂不可用。用 meme_cli.mjs prepare 补备，无须重复建书。"};
    }
  }
  return result;
}

async function cmdSetGenre(positional, flags) {
  const novelDir = path.resolve(positional[0] ?? "");
  if (!positional[0] || typeof flags.genre !== "string" || !flags.genre.trim()) {
    throw new CliError("INVALID_ARGS", "用法: set-genre <novel-dir> --genre <workplace|general|...>");
  }
  const genre = flags.genre.trim();
  if (!GENRE_PATTERN.test(genre)) throw new CliError("INVALID_GENRE", `genre 仅支持小写字母、数字与连字符（如 workplace）：${genre}`);
  const { state, layout } = await loadState(novelDir);
  state.genre = genre;
  await saveState(novelDir, state, layout);
  return { ok: true, novelDir, genre, workplace: isWorkplaceGenre(genre) };
}

async function cmdStatus(positional) {
  const novelDir = path.resolve(positional[0] ?? "");
  if (!positional[0]) throw new CliError("INVALID_ARGS", "用法: status <novel-dir>");
  const { state, layout } = await loadState(novelDir);
  const diskFiles = await listNovelDiskFiles(novelDir, layout);
  const externalEdits = [];
  const missingTracked = [];
  const untracked = [];
  const currentHashes = {};

  for (const rel of diskFiles) {
    const content = await readFile(path.join(novelDir, rel), "utf8");
    const sha = contentHash(content);
    currentHashes[rel] = sha;
    const record = state.files[rel];
    if (!record) untracked.push(rel);
    else if (record.sha256 !== sha) externalEdits.push({ path: rel, recordedSha256: record.sha256, diskSha256: sha, protected: Boolean(record.protected) });
  }
  for (const rel of Object.keys(state.files)) {
    if (!(rel in currentHashes)) missingTracked.push(rel);
  }

  const staleReasons = [];
  const volPlan = layout.volumePlanRel(state.currentVolume);
  const volCurve = layout.volumeCurveRel(state.currentVolume);
  if (state.confirmedPlan) {
    if (state.confirmedPlan.volume !== state.currentVolume) staleReasons.push("已确认规划卷号与当前卷不一致");
    if (state.confirmedPlan.planSha256 !== currentHashes[volPlan]) staleReasons.push("卷计划已变化，需重新确认");
    if (state.confirmedPlan.curveSha256 !== currentHashes[volCurve]) staleReasons.push("分卷张力曲线已变化，需重新确认");
  }
  if (currentHashes[layout.bookCurveRel]) {
    const bc = parseYaml(await readFile(path.join(novelDir, layout.bookCurveRel), "utf8"));
    if (currentHashes[layout.blueprintRel] && bc?.basis?.blueprintSha256 !== currentHashes[layout.blueprintRel]) {
      staleReasons.push("作品总纲/蓝图已变化，全书张力曲线待校准");
    }
  }
  if (currentHashes[volCurve]) {
    const vc = parseYaml(await readFile(path.join(novelDir, volCurve), "utf8"));
    if (currentHashes[layout.blueprintRel] && vc?.basis?.blueprintSha256 !== currentHashes[layout.blueprintRel]) staleReasons.push("作品总纲/蓝图已变化，分卷曲线待校准");
    if (currentHashes[layout.bookCurveRel] && vc?.basis?.bookCurveSha256 !== currentHashes[layout.bookCurveRel]) staleReasons.push("全书张力曲线已变化，分卷曲线待校准");
    if (currentHashes[volPlan] && vc?.basis?.volumePlanSha256 !== currentHashes[volPlan]) staleReasons.push("卷计划已变化，分卷曲线待校准");
  }

  const allowedOperations = state.phase === "discovery"
    ? ["propose_blueprint", "review_project"]
    : state.phase === "completed"
      ? ["revise_files", "review_project", "export"]
      : ["write_chapters", "revise_files", "review_project", "export", "complete"];

  return {
    ok: true,
    novel: {
      novelId: state.novelId,
      title: state.title,
      layout: layout.name,
      scope: state.scope,
      phase: state.phase,
      currentVolume: state.currentVolume,
      nextChapter: state.nextChapter,
      approvalMode: state.approvalMode,
      planConfirmed: Boolean(state.confirmedPlan) && !staleReasons.some((r) => r.includes("重新确认")),
    },
    allowedOperations,
    trackedCount: Object.keys(state.files).length,
    externalEdits,
    untracked,
    missingTracked,
    staleReasons,
  };
}

async function cmdSyncHashes(positional, flags) {
  const novelDir = path.resolve(positional[0] ?? "");
  if (!positional[0]) throw new CliError("INVALID_ARGS", "用法: sync-hashes <novel-dir> [--author <rel-path>] [--prev <file>] [--align-basis] [--confirm-plan]");
  const { state, layout } = await loadState(novelDir);
  const now = new Date().toISOString();
  const authorPaths = new Set(
    (Array.isArray(flags.author) ? flags.author : flags.author ? [flags.author] : []).map((p) => normalizeRelPath(p, layout)),
  );

  if (flags.prev && authorPaths.size === 1) {
    const [rel] = [...authorPaths];
    if (layout.isTargetCurvePath(rel)) {
      const before = parseYaml(await readFile(path.resolve(String(flags.prev)), "utf8"));
      const after = parseYaml(await readFile(path.join(novelDir, rel), "utf8"));
      await atomicWrite(path.join(novelDir, rel), stringifyYaml(markAuthorEdits(before, after)));
    }
  }

  const diskFiles = await listNovelDiskFiles(novelDir, layout);
  const diskHash = async (rel) => contentHash(await readFile(path.join(novelDir, rel), "utf8"));

  if (flags["align-basis"]) {
    const bpRaw = await readOptional(path.join(novelDir, layout.blueprintRel));
    const bpSha = bpRaw !== null ? contentHash(bpRaw) : undefined;
    let bcSha;
    const bcRaw = await readOptional(path.join(novelDir, layout.bookCurveRel));
    if (bcRaw !== null) {
      const bc = parseYaml(bcRaw);
      if (bc && bpSha) {
        bc.basis = { ...(bc.basis ?? {}), blueprintSha256: bpSha, generatedAt: bc.basis?.generatedAt ?? now };
        bc.calibration = { status: "aligned", reasons: [] };
        const text = stringifyYaml(bc);
        await atomicWrite(path.join(novelDir, layout.bookCurveRel), text);
        bcSha = contentHash(text);
      } else {
        bcSha = contentHash(bcRaw);
      }
    }
    const vpRel = layout.volumePlanRel(state.currentVolume);
    const vcRel = layout.volumeCurveRel(state.currentVolume);
    const vpRaw = await readOptional(path.join(novelDir, vpRel));
    const vcRaw = await readOptional(path.join(novelDir, vcRel));
    if (vpRaw !== null && vcRaw !== null) {
      const vc = parseYaml(vcRaw);
      if (vc) {
        vc.basis = {
          ...(vc.basis ?? {}),
          ...(bpSha ? { blueprintSha256: bpSha } : {}),
          ...(bcSha ? { bookCurveSha256: bcSha } : {}),
          volumePlanSha256: contentHash(vpRaw),
          generatedAt: vc.basis?.generatedAt ?? now,
        };
        vc.calibration = { status: "aligned", reasons: [] };
        await atomicWrite(path.join(novelDir, vcRel), stringifyYaml(vc));
      }
    }
  }

  const updatedPaths = [];
  for (const rel of diskFiles) {
    const sha = await diskHash(rel);
    const prior = state.files[rel];
    const isExplicitAuthor = authorPaths.has(rel);
    if (!prior) {
      state.files[rel] = { sha256: sha, version: 1, source: isExplicitAuthor ? "author" : "agent", protected: isExplicitAuthor, updatedAt: now };
      updatedPaths.push(rel);
    } else if (prior.sha256 !== sha || isExplicitAuthor) {
      state.files[rel] = {
        sha256: sha,
        version: prior.sha256 !== sha ? prior.version + 1 : prior.version,
        source: (isExplicitAuthor || prior.source === "author") ? "author" : "agent",
        protected: Boolean(prior.protected || isExplicitAuthor),
        updatedAt: now,
      };
      if (prior.sha256 !== sha && isAuthorityPlanPath(rel, state.currentVolume, layout)) delete state.confirmedPlan;
      updatedPaths.push(rel);
    }
  }

  const openingRequired = state.scope === "short"
    ? [layout.blueprintRel, layout.ledgerRel]
    : [layout.blueprintRel, layout.ledgerRel, layout.bookCurveRel];
  if (state.phase === "discovery" && openingRequired.every((p) => state.files[p])) {
    state.phase = "writing";
  }

  if (flags["confirm-plan"]) {
    const vpRel = layout.volumePlanRel(state.currentVolume);
    const vcRel = layout.volumeCurveRel(state.currentVolume);
    const vpRaw = await readOptional(path.join(novelDir, vpRel));
    const vcRaw = await readOptional(path.join(novelDir, vcRel));
    if (!vpRaw || !vcRaw) throw new CliError("PRODUCTION_PLAN_INCOMPLETE", "缺少当前卷计划或分卷张力曲线，无法确认。");
    const vc = parseYaml(vcRaw);
    const curveErrors = validateTargetCurve(vc, "volume", state.currentVolume);
    if (curveErrors.length) throw new CliError("TENSION_CURVE_INVALID", "分卷曲线校验未通过。", { errors: curveErrors });
    const bpSha = state.files[layout.blueprintRel]?.sha256;
    const bcSha = state.files[layout.bookCurveRel]?.sha256;
    const vpSha = contentHash(vpRaw);
    if (vc.basis?.blueprintSha256 !== bpSha || vc.basis?.bookCurveSha256 !== bcSha || vc.basis?.volumePlanSha256 !== vpSha) {
      throw new CliError("PRODUCTION_PLAN_STALE", "卷计划或曲线的依据哈希与当前权威文件不一致，请先校准（可带 --align-basis）再确认。");
    }
    const covered = new Set(chapterPlanNumbers(vpRaw));
    if (!covered.has(state.nextChapter) || !vc.points.some((p) => p.chapter === state.nextChapter)) {
      throw new CliError("PRODUCTION_PLAN_INCOMPLETE", `当前卷计划或曲线未覆盖下一章（第 ${state.nextChapter} 章）。`);
    }
    state.confirmedPlan = { volume: state.currentVolume, planSha256: vpSha, curveSha256: contentHash(vcRaw) };
  }

  await saveState(novelDir, state, layout);
  return { ok: true, layout: layout.name, phase: state.phase, updatedPaths, confirmedPlan: state.confirmedPlan ?? null };
}

async function cmdSyncObsidian(positional) {
  const novelDir = path.resolve(positional[0] ?? "");
  if (!positional[0]) throw new CliError("INVALID_ARGS", "用法: sync-obsidian <novel-dir>");
  const { state, layout } = await loadState(novelDir);
  if (layout.name !== "obsidian") {
    throw new CliError("NOT_OBSIDIAN_LAYOUT", "sync-obsidian 仅适用于 layout: obsidian 的作品库。");
  }
  const { syncedFiles, dashboardFile } = await syncObsidianLedgers(novelDir, state, layout);
  await saveState(novelDir, state, layout);
  return { ok: true, syncedFiles, dashboardFile };
}

async function cmdValidate(positional) {
  const novelDir = path.resolve(positional[0] ?? "");
  if (!positional[0]) throw new CliError("INVALID_ARGS", "用法: validate <novel-dir>");
  const { state, layout } = await loadState(novelDir);
  const errors = [];
  const warnings = [];
  const diskFiles = await listNovelDiskFiles(novelDir, layout);

  const ledgerRaw = await readOptional(path.join(novelDir, layout.ledgerRel));
  if (ledgerRaw !== null) {
    try {
      const ledgerObj = parseYaml(ledgerRaw);
      errors.push(...validateLedgerObject(ledgerObj));
      for (const t of ledgerObj?.openThreads ?? []) {
        if (t?.status === "resolved" || !Number.isInteger(t?.dueTo)) continue;
        if (t.dueTo < state.nextChapter) {
          warnings.push(`伏笔/承诺「${t.id}」计划第 ${t.dueFrom ?? "?"}–${t.dueTo} 章回收，截至下一章第 ${state.nextChapter} 章已逾期未回收。`);
        } else if (t.dueTo - state.nextChapter <= 2) {
          warnings.push(`伏笔/承诺「${t.id}」将于第 ${t.dueTo} 章到期，请在本卷后续章节安排铺垫或回收。`);
        }
      }
    }
    catch (err) { errors.push(`${layout.ledgerRel} YAML 解析失败：${err.message}`); }
  }

  const charPrefix = `${layout.charactersDir}/`;
  const seenCharIds = new Set();
  for (const rel of diskFiles.filter((p) => p.startsWith(charPrefix) && p.endsWith(".md"))) {
    const content = await readFile(path.join(novelDir, rel), "utf8");
    const id = extractCharacterId(rel, content, layout);
    if (layout.name === "standard") {
      if (!KEBAB_ID.test(id)) errors.push(`${rel}：角色文件名 ID 必须是小写英文/数字短横线`);
    } else {
      if (id && !KEBAB_ID.test(id)) errors.push(`${rel}：frontmatter 角色 id(${id}) 必须是小写英文/数字短横线`);
      if (!id) warnings.push(`${rel}：建议在 frontmatter 中添加稳定的 id 字段以便与 ledger.yaml 绑定`);
      const { frontmatter } = parseFrontmatter(content);
      if (frontmatter && Array.isArray(frontmatter.tags) && !frontmatter.tags.includes("人物")) {
        warnings.push(`${rel}：Obsidian 人物卡 frontmatter.tags 建议包含“人物”`);
      }
    }
    if (id) {
      if (seenCharIds.has(id)) errors.push(`${rel}：角色 id 重复（${id}）`);
      seenCharIds.add(id);
    }
    if (content.length < 80 || content.length > 12_000) errors.push(`${rel}：角色档案长度应在 80–12,000 字符之间（当前 ${content.length}）`);
    if (!hasDefinedCharacterAppearance(content)) errors.push(`${rel}：缺少具象非空的“外貌与辨识特征”字段，不能使用暂无/未知/待确认占位`);
  }

  const bpRaw = await readOptional(path.join(novelDir, layout.blueprintRel));
  const bpSha = bpRaw !== null ? contentHash(bpRaw) : undefined;
  const bcRaw = await readOptional(path.join(novelDir, layout.bookCurveRel));
  let bcSha;
  if (bcRaw !== null) {
    bcSha = contentHash(bcRaw);
    try {
      const bc = parseYaml(bcRaw);
      errors.push(...validateTargetCurve(bc, "book").map((e) => `${layout.bookCurveRel}: ${e}`));
      if (bpSha && bc?.basis?.blueprintSha256 && bc.basis.blueprintSha256 !== bpSha) {
        warnings.push(`${layout.bookCurveRel} 的 blueprintSha256 与当前 ${layout.blueprintRel} 不一致（待校准）`);
      }
    } catch (err) { errors.push(`${layout.bookCurveRel} YAML 解析失败：${err.message}`); }
  }

  for (const rel of diskFiles.filter((p) => layout.volumeCurveRegex.test(p))) {
    const vol = Number(rel.match(layout.volumeCurveRegex)[1]);
    const vpRel = layout.volumePlanRel(vol);
    const vpRaw = await readOptional(path.join(novelDir, vpRel));
    try {
      const vc = parseYaml(await readFile(path.join(novelDir, rel), "utf8"));
      errors.push(...validateTargetCurve(vc, "volume", vol).map((e) => `${rel}: ${e}`));
      if (vpRaw !== null) {
        const covered = new Set(chapterPlanNumbers(vpRaw));
        const from = vc?.chapterRange?.from;
        const to = vc?.chapterRange?.to;
        if (Number.isInteger(from) && Number.isInteger(to)) {
          for (let c = from; c <= to; c += 1) {
            if (!covered.has(c)) errors.push(`${vpRel} 缺少第 ${c} 章章节卡（需使用 '## 第 ${c} 章' 标题）`);
          }
        }
        if (vc?.basis?.volumePlanSha256 && vc.basis.volumePlanSha256 !== contentHash(vpRaw)) {
          warnings.push(`${rel} 的 volumePlanSha256 与 ${vpRel} 不一致`);
        }
      } else {
        errors.push(`存在 ${rel} 但缺少对应卷计划 ${vpRel}`);
      }
      if (bpSha && vc?.basis?.blueprintSha256 && vc.basis.blueprintSha256 !== bpSha) warnings.push(`${rel} 的 blueprintSha256 已过期`);
      if (bcSha && vc?.basis?.bookCurveSha256 && vc.basis.bookCurveSha256 !== bcSha) warnings.push(`${rel} 的 bookCurveSha256 已过期`);
    } catch (err) { errors.push(`${rel} YAML 解析失败：${err.message}`); }
  }

  const adaptPrefix = `${layout.adaptationsDir}/`;
  for (const rel of diskFiles.filter((p) => p.startsWith(adaptPrefix) && p.endsWith(".yaml"))) {
    try {
      const ad = parseYaml(await readFile(path.join(novelDir, rel), "utf8"));
      const res = await validateAdaptationObject(ad, novelDir, state, rel);
      errors.push(...res.errors);
      warnings.push(...res.warnings);
    } catch (err) { errors.push(`${rel} YAML 解析失败：${err.message}`); }
  }

  if (errors.length) {
    throw new CliError("VALIDATION_FAILED", `作品校验发现 ${errors.length} 项错误。`, { errors, warnings });
  }
  return { ok: true, layout: layout.name, errors: [], warnings };
}

function chapterNumberFromFilename(fileName) {
  const base = path.basename(fileName).replace(/\.(?:md|txt)$/i, "");
  const m = base.match(/^(?:第0*(\d+)章|chapter-0*(\d+))/) || base.match(/^(\d+)/);
  return m ? Number(m[1] ?? m[2]) : null;
}

async function cmdCheckOverlap(positional, flags) {
  if (positional.length < 1) throw new CliError("INVALID_ARGS", "用法: check-overlap <prev> <candidate> [--threshold 0.6] 或 check-overlap <candidate> --against <N|all> [--threshold 0.6]");
  const threshold = flags.threshold !== undefined ? Number(flags.threshold) : 0.6;
  if (!Number.isFinite(threshold) || threshold <= 0 || threshold > 1) throw new CliError("INVALID_ARGS", "--threshold 须为 (0,1] 的数字");

  const evalPair = async (prevPath, candidateRaw) => {
    const prev = await readFile(prevPath, "utf8");
    const prefixOverlap = Number(chapterOverlapRatio(prev, candidateRaw).toFixed(4));
    const shingleOverlap = Number(shingleContainmentRatio(prev, candidateRaw, 12).toFixed(4));
    return { file: path.basename(prevPath), prefixOverlap, shingleOverlap };
  };

  // Mode A: explicit pair (backward compatible).
  if (positional.length >= 2) {
    const prevPath = path.resolve(positional[0]);
    const candidatePath = path.resolve(positional[1]);
    const candidateRaw = await readFile(candidatePath, "utf8");
    const one = await evalPair(prevPath, candidateRaw);
    const blocked = one.prefixOverlap >= threshold || one.shingleOverlap >= threshold;
    const reasons = [];
    if (one.prefixOverlap >= threshold) reasons.push(`开头前缀重叠 ${Math.round(one.prefixOverlap * 100)}%`);
    if (one.shingleOverlap >= threshold) reasons.push(`12 字片段复演率 ${Math.round(one.shingleOverlap * 100)}%`);
    const base = {
      ok: !blocked,
      prefixOverlap: one.prefixOverlap,
      shingleOverlap: one.shingleOverlap,
      threshold,
      blocked,
      comparisons: [{ file: one.file, chapter: chapterNumberFromFilename(prevPath), prefixOverlap: one.prefixOverlap, shingleOverlap: one.shingleOverlap }],
      repairInstructions: blocked ? [{
        id: "O1",
        severity: "high",
        rule: "防复演/与前文重叠",
        quote: "",
        problem: `候选章与上一章存在实质重叠（${reasons.join("、")}）`,
        fixDirection: "从上一章结尾之后推进；重写重叠事件、段落与句式，不复述上一章主体、不用近似改写代替新冲突。",
      }] : [],
    };
    if (blocked) {
      throw new CliError("CHAPTER_OVERLAP_EXCEEDED", `候选章与上一章存在实质重叠（${reasons.join("、")}，阈值 ${Math.round(threshold * 100)}%），禁止 accepted。`, base, 2);
    }
    return base;
  }

  // Mode B: candidate-only, compare against previous N sibling chapters or all prior chapters.
  const candidatePath = path.resolve(positional[0]);
  const againstRaw = flags.against;
  const allMode = Boolean(flags.all) || againstRaw === "all";
  if (!allMode && (againstRaw === undefined || againstRaw === true)) {
    throw new CliError("INVALID_ARGS", "单文件模式需要 --against <N> 或 --against all（与前面 N 章或全部前文比对）。");
  }
  const limit = allMode ? Infinity : Math.max(1, Math.floor(Number(againstRaw)));
  if (!allMode && !Number.isFinite(limit)) throw new CliError("INVALID_ARGS", "--against 须为正整数或 all");
  const candNum = chapterNumberFromFilename(candidatePath);
  if (!candNum) throw new CliError("INVALID_ARGS", `无法从文件名解析章号：${path.basename(candidatePath)}`);
  const candidateRaw = await readFile(candidatePath, "utf8");
  const dir = path.dirname(candidatePath);
  const entries = await readdir(dir);
  const siblings = entries
    .filter((name) => /\.(?:md|txt)$/i.test(name))
    .map((name) => ({ name, num: chapterNumberFromFilename(name) }))
    .filter((x) => x.num !== null && x.num < candNum)
    .sort((a, b) => b.num - a.num)
    .slice(0, limit);
  const comparisons = [];
  for (const s of siblings) {
    const one = await evalPair(path.join(dir, s.name), candidateRaw);
    comparisons.push({ ...one, chapter: s.num });
  }
  const maxPrefixOverlap = comparisons.length ? Math.max(...comparisons.map((c) => c.prefixOverlap)) : 0;
  const maxShingleOverlap = comparisons.length ? Math.max(...comparisons.map((c) => c.shingleOverlap)) : 0;
  const offenders = comparisons.filter((c) => c.prefixOverlap >= threshold || c.shingleOverlap >= threshold);
  const blocked = offenders.length > 0;
  const base = {
    ok: !blocked,
    blocked,
    threshold,
    candidateChapter: candNum,
    comparedCount: comparisons.length,
    maxPrefixOverlap,
    maxShingleOverlap,
    comparisons,
    repairInstructions: blocked ? [{
      id: "O1",
      severity: "high",
      rule: "防复演/与前文重叠",
      quote: "",
      problem: offenders.map((c) => `第${c.chapter}章（前缀 ${Math.round(c.prefixOverlap * 100)}%、12 字片段 ${Math.round(c.shingleOverlap * 100)}%）`).join("、"),
      fixDirection: "从上一章结尾之后推进；重写与前章重叠的事件、段落与句式，不复述或近似改写前章主体，确保冲突、信息、行动都是新的。",
    }] : [],
  };
  if (blocked) {
    const detail = offenders.map((c) => `第${c.chapter}章（前缀 ${Math.round(c.prefixOverlap * 100)}%、12 字片段 ${Math.round(c.shingleOverlap * 100)}%）`).join("、");
    throw new CliError("CHAPTER_OVERLAP_EXCEEDED", `候选章与最近前文存在实质重叠：${detail}（阈值 ${Math.round(threshold * 100)}%），禁止 accepted。`, base, 2);
  }
  return base;
}

// No project, later prose, speaker guesses or preflight hints in a blind reading.
async function cmdReadDialogue(positional, flags) {
  const { paragraph, speech = "1" } = flags;
  const positive = (s) => typeof s === "string" && /^[1-9]\d*$/.test(s) && Number.isSafeInteger(Number(s));
  if (positional.length !== 1 || !positive(paragraph) || !positive(speech)) {
    throw new CliError("INVALID_ARGS", "用法: read-dialogue <text-file> --paragraph N [--speech K]（正文非空段、段内发言均从 1 计）");
  }
  const text = await readFile(path.resolve(positional[0]), "utf8");
  const reading = readDialoguePrefix(text, Number(paragraph), Number(speech));
  if (!reading) throw new CliError("DIALOGUE_NOT_FOUND", "指定正文段中没有对应的发言，请核对段号和发言序号。");
  return { ok: true, ...reading };
}

async function cmdCheckStyle(positional, flags) {
  if (!positional[0]) throw new CliError("INVALID_ARGS", "用法: check-style <text-file> [--max-similes-per-1k 3] [--extra-cliches 词1,词2] [--workplace] [--genre g] [--novel <dir>] [--names 名1,名2] [--names-file <path>] [--final] [--chapter N] [--dialogue-mode normal|solo]");
  const maxSimiles = flags["max-similes-per-1k"] !== undefined ? Number(flags["max-similes-per-1k"]) : 3;
  const extraCliches = parseListFlag(flags["extra-cliches"]);
  const text = await readFile(path.resolve(positional[0]), "utf8");

  let state = null;
  let layout = null;
  let collected;
  if (typeof flags.novel === "string" && flags.novel) {
    const loaded = await loadState(path.resolve(flags.novel));
    state = loaded.state;
    layout = loaded.layout;
    collected = await collectEntityNames(path.resolve(flags.novel), loaded);
  }
  const names = await resolveNameList({
    namesFlag: flags.names,
    namesFile: flags["names-file"] ? String(flags["names-file"]) : null,
    baseNames: collected?.names,
  });
  const genre = resolveGenreFlag(flags, state);
  const workplace = isWorkplaceGenre(genre);
  const chapter = flags.chapter !== undefined ? Number(flags.chapter) : state?.nextChapter;
  if (chapter !== undefined && (!Number.isInteger(chapter) || chapter < 1)) throw new CliError("INVALID_ARGS", "--chapter 须为正整数");
  const dialogueMode = parseDialogueModeOverride(flags["dialogue-mode"])
    ?? (state && chapter ? await chapterDialogueModeResolver(path.resolve(flags.novel), state, layout)(chapter) : "normal");
  return analyzeProseStyle(text, maxSimiles, extraCliches, {
    workplace,
    names,
    characterNames: speakerNames(names, collected),
    chapter,
    dialogueMode,
    finalChapter: flags.final === true ? true : undefined,
    customStyleRules: state?.customStyleRules,
  });
}

async function cmdStyleRules(positional, flags) {
  const novelDir = positional[0];
  if (!novelDir) throw new CliError("INVALID_ARGS", "用法: style-rules <novel-dir> --list | --add <rule.yaml> | --remove <rule-id>");
  const absoluteDir = path.resolve(novelDir);
  if (flags.list === true) {
    const { state } = await loadState(absoluteDir);
    return { ok: true, rules: state.customStyleRules?.cooccurrenceRules ?? [] };
  }
  if (typeof flags.add === "string") {
    const raw = await readFile(path.resolve(String(flags.add)), "utf8");
    return setCooccurrenceRule(absoluteDir, parseJsonOrYaml(raw, String(flags.add)));
  }
  if (typeof flags.remove === "string") return removeCooccurrenceRule(absoluteDir, String(flags.remove));
  throw new CliError("INVALID_ARGS", "用法: style-rules <novel-dir> --list | --add <rule.yaml> | --remove <rule-id>");
}

function speakerNames(names, collected) {
  const nonCharacters = new Set([...(collected?.places ?? []), ...(collected?.terms ?? [])]);
  return names.filter((name) => !nonCharacters.has(name));
}

async function cmdAuditUpload(positional, flags) {
  if (!positional[0]) throw new CliError("INVALID_ARGS", "用法: audit-upload <novel-dir> [--dir <上传目录>] [--workplace] [--genre g] [--final] [--names 名1,名2] [--names-file <path>] [--dialogue-mode normal|solo]");
  const novelDir = path.resolve(positional[0]);
  const { state, layout } = await loadState(novelDir);
  const genre = resolveGenreFlag(flags, state);
  const collected = await collectEntityNames(novelDir, { state, layout });
  const names = await resolveNameList({
    namesFlag: flags.names,
    namesFile: flags["names-file"] ? String(flags["names-file"]) : null,
    baseNames: collected.names,
  });
  const dialogueMode = parseDialogueModeOverride(flags["dialogue-mode"]);
  return auditFanqieUpload(novelDir, {
    uploadDir: typeof flags.dir === "string" && flags.dir ? flags.dir : undefined,
    workplace: isWorkplaceGenre(genre),
    names,
    characterNames: speakerNames(names, collected),
    dialogueMode,
    dialogueModeForChapter: chapterDialogueModeResolver(novelDir, state, layout),
    customStyleRules: state.customStyleRules,
    final: flags.final === true,
  });
}

async function cmdCommitChapter(positional, flags) {
  const novelDir = path.resolve(positional[0] ?? "");
  const chapter = Number(flags.chapter);
  const textPath = flags.text ? path.resolve(String(flags.text)) : "";
  const criticPath = flags.critic ? path.resolve(String(flags.critic)) : "";
  const chapterTitle = typeof flags.title === "string" && flags.title.trim() ? flags.title.trim() : undefined;
  if (!positional[0] || !Number.isInteger(chapter) || chapter < 1 || !textPath || !criticPath) {
    throw new CliError("INVALID_ARGS", "用法: commit-chapter <novel-dir> --chapter <N> --text <draft-path> --critic <critic-json> [--title <章名>] [--final] [--overlap-window <N|all>] [--force-unconfirmed] [--dialogue-mode normal|solo]");
  }

  const { state, layout } = await loadState(novelDir);
  if (state.phase === "completed") throw new CliError("NOVEL_COMPLETED", "作品已标记为 completed，如需继续提交章节请先执行 set-phase --phase writing。");
  if (state.phase !== "writing") throw new CliError("BLUEPRINT_INCOMPLETE", "作品尚未进入 writing 阶段。");
  if (chapter !== state.nextChapter) throw new CliError("CHAPTER_SEQUENCE", `只能串行提交当前下一章：期望第 ${state.nextChapter} 章，收到第 ${chapter} 章。`);
  if (state.approvalMode === "autonomous_opening" && chapter > 3) {
    throw new CliError("AUTONOMOUS_OPENING_COMPLETE", "全自动开书仅授权完成第 1–3 章。");
  }

  const diskFiles = await listNovelDiskFiles(novelDir, layout);
  const existingCh = layout.findChapterRel(diskFiles, chapter);
  if (existingCh) throw new CliError("FILE_EXISTS", `${existingCh} 已存在，章节生产不能覆盖已有稳定正文。`);

  const chRel = layout.chapterRel(chapter, chapterTitle);
  const rawDraft = await readFile(textPath, "utf8");
  const draftCleaning = cleanDraft(rawDraft);
  const draft = draftCleaning.cleaned.trim();
  const cleanProse = stripFrontmatter(draft);
  if (!cleanProse) throw new CliError("CHAPTER_EMPTY", "章节正文不能为空。");
  const dialogueOverride = parseDialogueModeOverride(flags["dialogue-mode"]);
  const dialogueMode = dialogueOverride ?? await chapterDialogueModeResolver(novelDir, state, layout)(chapter);

  const criticRaw = await readFile(criticPath, "utf8");
  const criticBytes = Buffer.byteLength(criticRaw, "utf8");
  const review = criticPath.endsWith(".yaml") || criticPath.endsWith(".yml") ? parseYaml(criticRaw) : JSON.parse(criticRaw);
  if (review?.verdict !== "accepted") {
    throw new CliError("CHAPTER_NOT_ACCEPTED", `Critic 裁决为 "${review?.verdict}"，只有 accepted 的章节才能提交。`);
  }

  const vpRel = layout.volumePlanRel(state.currentVolume);
  const vcRel = layout.volumeCurveRel(state.currentVolume);
  const vpRaw = await readOptional(path.join(novelDir, vpRel));
  const vcRaw = await readOptional(path.join(novelDir, vcRel));
  const hasVolumePlan = Boolean(vpRaw && vcRaw);
  if (state.scope !== "short" && !hasVolumePlan) {
    throw new CliError("PRODUCTION_PLAN_INCOMPLETE", `缺少当前卷计划(${vpRel})或分卷张力曲线(${vcRel})。`);
  }
  const vc = vcRaw ? parseYaml(vcRaw) : null;
  if (hasVolumePlan && (!chapterPlanNumbers(vpRaw).includes(chapter) || !vc?.points?.some((p) => p.chapter === chapter))) {
    throw new CliError("PRODUCTION_PLAN_INCOMPLETE", `第 ${chapter} 章缺少章节卡或目标张力节点。`);
  }

  const warningList = [];
  if (state.scope !== "short" && state.approvalMode !== "autonomous_opening") {
    const confirmed = state.confirmedPlan;
    const validConfirm = Boolean(
      confirmed &&
      confirmed.volume === state.currentVolume &&
      confirmed.planSha256 === contentHash(vpRaw) &&
      confirmed.curveSha256 === contentHash(vcRaw),
    );
    if (!validConfirm) {
      if (flags["force-unconfirmed"]) warningList.push("已跳过 confirmedPlan 门禁（--force-unconfirmed）");
      else throw new CliError("PLAN_CONFIRMATION_REQUIRED", "当前卷计划与张力曲线尚未确认或确认后已变动，请先经作者确认并运行 sync-hashes --confirm-plan。");
    }
  }

  if (chapter > 1) {
    const prevRel = layout.findChapterRel(diskFiles, chapter - 1);
    const prevRaw = prevRel ? await readOptional(path.join(novelDir, prevRel)) : null;
    if (prevRaw === null) throw new CliError("CHAPTER_SEQUENCE", `上一章（第 ${chapter - 1} 章）缺失，禁止跳章提交。`);
    let windowSize = 1;
    const winRaw = flags["overlap-window"];
    if (winRaw === "all") windowSize = Infinity;
    else if (winRaw !== undefined && winRaw !== true) {
      const n = Math.floor(Number(winRaw));
      if (!Number.isFinite(n) || n < 1) throw new CliError("INVALID_ARGS", "--overlap-window 须为正整数或 all");
      windowSize = n;
    }
    const priorChapters = [];
    for (let k = chapter - 1; k >= 1 && priorChapters.length < windowSize; k -= 1) {
      const rel = layout.findChapterRel(diskFiles, k);
      if (rel) priorChapters.push({ chapter: k, rel });
    }
    for (const prior of priorChapters) {
      const priorRaw = await readOptional(path.join(novelDir, prior.rel));
      if (priorRaw === null) continue;
      const overlap = chapterOverlapRatio(priorRaw, draft);
      const replay = shingleContainmentRatio(priorRaw, draft, 12);
      if (overlap >= 0.6 || replay >= 0.6) {
        throw new CliError("CHAPTER_OVERLAP_EXCEEDED", `第 ${chapter} 章与第 ${prior.chapter} 章存在实质重叠（前缀 ${Math.round(overlap * 100)}%、12 字片段复演 ${Math.round(replay * 100)}%），禁止提交。`, {
          overlap,
          replay,
          againstChapter: prior.chapter,
          comparedChapters: priorChapters.length,
          repairInstructions: [{
            id: "O1",
            severity: "high",
            rule: "防复演/与前文重叠",
            quote: "",
            problem: `与第${prior.chapter}章实质重叠（前缀 ${Math.round(overlap * 100)}%、12 字片段复演 ${Math.round(replay * 100)}%）`,
            fixDirection: "从上一章结尾之后推进；重写重叠事件、段落与句式，不复述或近似改写前章主体，确保冲突、信息、行动都是新的。",
          }],
        }, 2);
      }
    }
  }

  // Hard gate: style / platform rules + chapter length (cannot be bypassed by critic verdict alone).
  const autoNames = (await collectEntityNames(novelDir, { state, layout })).names;
  const style = analyzeProseStyle(cleanProse, 3, [], {
    workplace: isWorkplaceGenre(state.genre),
    names: autoNames,
    chapter,
    title: chapterTitle,
    dialogueMode,
    finalChapter: flags.final === true ? true : undefined,
    customStyleRules: state.customStyleRules,
  });
  if (style.warnings.length > 0) {
      throw new CliError("CHAPTER_STYLE_REJECTED", `第 ${chapter} 章未通过去 AI 味/平台红线检查（共 ${style.warnings.length} 项）：${style.warnings[0]}`, {
        warnings: style.warnings,
        repairInstructions: style.repairInstructions,
        repairSummary: style.repairSummary,
        styleSummary: { charCount: style.charCount, dashHits: style.dashHits, dialogueRatio: style.dialogueRatio, dialogueTurns: style.dialogueTurns, maxConsecutiveBareDialogue: style.maxConsecutiveBareDialogue, longSpeechCount: style.longSpeechCount, platformRulesVersion: PLATFORM_RULES_VERSION },
      }, 2);
  }
  if (style.charCount < CHAPTER_LENGTH.hardMin || style.charCount > CHAPTER_LENGTH.hardMax) {
    throw new CliError("CHAPTER_LENGTH_OUT_OF_RANGE", `第 ${chapter} 章正文 ${style.charCount} 字，超出允许区间 ${CHAPTER_LENGTH.hardMin}–${CHAPTER_LENGTH.hardMax} 字（目标 ${CHAPTER_LENGTH.targetMin}–${CHAPTER_LENGTH.targetMax}）。`, {
      charCount: style.charCount,
      ...CHAPTER_LENGTH,
      repairInstructions: style.repairInstructions,
      repairSummary: style.repairSummary,
    }, 2);
  }
  if (style.lengthStatus === "below_target") {
    warningList.push(`第 ${chapter} 章正文 ${style.charCount} 字，低于目标下限 ${CHAPTER_LENGTH.targetMin}（未破硬下限 ${CHAPTER_LENGTH.hardMin}）。`);
  }

  const newProfiles = Array.isArray(review.newCharacterProfiles) ? review.newCharacterProfiles : [];
  if (newProfiles.length > 5) throw new CliError("CHARACTER_PROFILE_INVALID", "单章新增角色档案不得超过 5 份。");
  for (const profile of newProfiles) {
    if (!KEBAB_ID.test(profile?.id ?? "")) throw new CliError("CHARACTER_PROFILE_INVALID", `新角色 ID 非法：${profile?.id}`);
    if (typeof profile?.content !== "string" || profile.content.length < 80 || !hasDefinedCharacterAppearance(profile.content)) {
      throw new CliError("CHARACTER_PROFILE_INVALID", `新角色 ${profile?.id} 档案必须 >=80 字且包含具象非空的“外貌与辨识特征”。`);
    }
  }

  const obs = review.actualTension;
  let finalObservation = null;
  let evidenceVerified = false;
  if (obs || state.scope !== "short") {
    const obsErrors = validateTensionPoint({ ...obs, id: `chapter-${pad3(chapter)}`, chapter }, "actualTension", "actual");
    if (obsErrors.length || !Array.isArray(obs?.evidence) || obs.evidence.length < 1 || typeof obs.confidence !== "number" || obs.confidence < 0 || obs.confidence > 1) {
      throw new CliError("ACTUAL_TENSION_INVALID", "Critic 的 actualTension 结构无效。", { errors: obsErrors });
    }
    const normDraft = normalizedProse(cleanProse);
    const verifiedEvidence = obs.evidence.filter((q) => typeof q === "string" && q.trim() && normDraft.includes(normalizedProse(q)));
    evidenceVerified = verifiedEvidence.length > 0;
    finalObservation = evidenceVerified
      ? { tension: obs.tension, emotion: obs.emotion, function: obs.function, evidence: verifiedEvidence.slice(0, 5), confidence: obs.confidence }
      : { tension: obs.tension, emotion: obs.emotion, function: obs.function, evidence: ["正文证据未能精确定位；该观察仅供走势参考。"], confidence: Math.min(obs.confidence, 0.35) };
  }

  const ledgerRaw = await readOptional(path.join(novelDir, layout.ledgerRel));
  if (ledgerRaw === null) throw new CliError("FILE_NOT_FOUND", `缺少 ${layout.ledgerRel}。`);
  const ledgerMerge = mergeLedgerWithDiagnostics(parseYaml(ledgerRaw), chapter, review.continuityDelta ?? {});
  const nextLedger = ledgerMerge.ledger;
  const ledgerErrors = validateLedgerObject(nextLedger);
  if (ledgerErrors.length) throw new CliError("LEDGER_INVALID", "合并后的账本未通过结构校验。", { errors: ledgerErrors });

  const now = new Date().toISOString();
  const ledgerText = stringifyYaml(nextLedger);
  const actRel = layout.actualCurveRel(state.currentVolume);
  let diagnostics = [];
  let actualText = null;
  if (finalObservation) {
    const prevActualRaw = await readOptional(path.join(novelDir, actRel));
    const prevActual = prevActualRaw ? parseYaml(prevActualRaw) : null;
    const actualPoints = [
      ...(prevActual?.points ?? []).filter((p) => p.chapter !== chapter),
      { id: `chapter-${pad3(chapter)}`, chapter, ...finalObservation },
    ].sort((a, b) => a.chapter - b.chapter);
    diagnostics = diagnoseTension(actualPoints, vc?.points ?? []);
    actualText = stringifyYaml({
      schemaVersion: 1,
      kind: "actual",
      volume: state.currentVolume,
      basis: {
        targetCurveSha256: vcRaw ? contentHash(vcRaw) : "0".repeat(64),
        volumePlanSha256: vpRaw ? contentHash(vpRaw) : "0".repeat(64),
        chapterHashes: { ...(prevActual?.basis?.chapterHashes ?? {}), [String(chapter)]: contentHash(draft) },
        generatedAt: now,
      },
      points: actualPoints,
      diagnostics,
    });
  }

  const existingCharIds = new Set();
  for (const rel of diskFiles.filter((p) => p.startsWith(`${layout.charactersDir}/`) && p.endsWith(".md"))) {
    const cRaw = await readOptional(path.join(novelDir, rel));
    const cid = cRaw ? extractCharacterId(rel, cRaw, layout) : null;
    if (cid) existingCharIds.add(cid);
  }

  // Transactional multi-file commit with automatic rollback on any failure
  const tx = createTransaction();
  const txWriter = (filePath, content) => tx.write(filePath, content);
  const createdCharacters = [];
  let syncedObsidianFiles = [];
  let dashboardFile = null;
  try {
    await tx.write(path.join(novelDir, chRel), `${draft}\n`);
    await tx.write(path.join(novelDir, layout.ledgerRel), ledgerText);
    if (actualText) await tx.write(path.join(novelDir, actRel), actualText);

    for (const profile of newProfiles) {
      if (existingCharIds.has(profile.id)) continue;
      let rel;
      let content = profile.content;
      if (layout.name === "obsidian") {
        const displayName = sanitizeFileSegment(extractCharacterDisplayName(profile), profile.id);
        rel = `${layout.charactersDir}/${displayName}.md`;
        if (!parseFrontmatter(content).hasFrontmatter) {
          content = `---\nid: ${profile.id}\ntags: [人物]\n状态: 新登场\n---\n\n${content}`;
        }
      } else {
        rel = `${layout.charactersDir}/${profile.id}.md`;
      }
      if (await readOptional(path.join(novelDir, rel)) === null) {
        await tx.write(path.join(novelDir, rel), content);
        state.files[rel] = { sha256: contentHash(content), version: 1, source: "agent", protected: false, updatedAt: now };
        createdCharacters.push(rel);
        existingCharIds.add(profile.id);
      }
    }

    const bump = (rel, content) => {
      const prior = state.files[rel];
      state.files[rel] = { sha256: contentHash(content), version: (prior?.version ?? 0) + 1, source: prior?.source === "author" ? "author" : "agent", protected: Boolean(prior?.protected), updatedAt: now };
    };
    bump(chRel, `${draft}\n`);
    bump(layout.ledgerRel, ledgerText);
    if (actualText) bump(actRel, actualText);
    if (dialogueMode === "solo" || dialogueOverride !== undefined) {
      state.chapterDialogueModes ??= {};
      state.chapterDialogueModes[chapter] = dialogueMode;
    }
    await recordUsage({dir:novelDir,layout,state},chapter,cleanProse,flags["meme-used"],tx);
    state.nextChapter = chapter + 1;
    if (state.approvalMode === "autonomous_opening" && chapter >= 3) {
      state.approvalMode = "milestone";
    }

    if (layout.name === "obsidian") {
      const syncRes = await syncObsidianLedgers(novelDir, state, layout, txWriter);
      syncedObsidianFiles = syncRes.syncedFiles;
      dashboardFile = syncRes.dashboardFile;
    }
    await saveState(novelDir, state, layout, txWriter);
  } catch (err) {
    await tx.rollback();
    throw err;
  }

  return {
    ok: true,
    layout: layout.name,
    chapterPath: chRel,
    nextChapter: state.nextChapter,
    approvalMode: state.approvalMode,
    createdCharacters,
    syncedObsidianFiles,
    dashboardFile,
    evidenceVerified,
    actualConfidence: finalObservation?.confidence ?? null,
    tensionDiagnostics: diagnostics,
    dedupedCount: ledgerMerge.dedupedCount,
    ledgerMerge: { dedupedCount: ledgerMerge.dedupedCount },
    criticBloatWarning: evaluateCriticBloat(criticBytes, review.continuityDelta ?? {}, ledgerMerge.dedupedCount),
    draftCleaning: {
      skipped: draftCleaning.skipped,
      removedChars: draftCleaning.removedChars,
      changes: draftCleaning.changes,
    },
    style: {
      charCount: style.charCount,
      lengthStatus: style.lengthStatus,
      dashHits: style.dashHits,
      dialogueChars: style.dialogueChars,
      dialogueRatio: style.dialogueRatio,
      dialogueTurns: style.dialogueTurns,
      dialogueMode: style.dialogueMode,
      platformRulesVersion: PLATFORM_RULES_VERSION,
      repairSummary: style.repairSummary,
    },
    warnings: warningList,
  };
}

async function cmdAutoVolume(positional, flags) {
  const [sub, ...rest] = positional;
  const usage = "用法: auto-volume <preflight|start|next|precheck|submit|review|sync-upload|upload|close|status|pause|resume|abort> <novel-dir> [options]";
  if (!sub) throw new CliError("INVALID_ARGS", usage);
  const novelDir = path.resolve(rest[0] ?? "");
  if (!rest[0]) throw new CliError("INVALID_ARGS", usage);
  const deps = {
    commitChapter: (dir, commitFlags) => cmdCommitChapter([dir], commitFlags),
    syncHashes: (dir, syncFlags) => cmdSyncHashes([dir], syncFlags),
    checkOverlap: (args, overlapFlags) => cmdCheckOverlap(args, overlapFlags),
  };
  const run = async () => {
    switch (sub) {
      case "preflight": return autoPreflight(novelDir, flags);
      case "status": return autoStatus(novelDir, flags);
      case "start": return autoStart(novelDir, flags, deps);
      case "next": return autoNext(novelDir, flags);
      case "precheck": return autoPrecheck(novelDir, flags, deps);
      case "submit": return autoSubmit(novelDir, flags, deps);
      case "review": return autoReview(novelDir, flags, deps);
      case "sync-upload": return autoSyncUpload(novelDir, flags, deps);
      case "upload": return autoUpload(novelDir, flags, deps);
      case "close": return autoClose(novelDir, flags, deps);
      case "pause": return autoPause(novelDir, flags);
      case "resume": return autoResume(novelDir, flags);
      case "abort": return autoAbort(novelDir, flags);
      default: throw new CliError("INVALID_ARGS", `未知 auto-volume 子命令：${sub}。${usage}`);
    }
  };
  if (sub === "preflight" || sub === "status" || sub === "precheck") return run();
  await loadState(novelDir);
  return withAutoVolumeLock(novelDir, run);
}

async function cmdAdvanceVolume(positional, flags) {
  if (!positional[0]) throw new CliError("INVALID_ARGS", "用法: advance-volume <novel-dir> [--volume N]");
  return advanceVolume(path.resolve(positional[0]), flags.volume);
}

async function cmdSetPhase(positional, flags) {
  if (!positional[0] || !flags.phase) throw new CliError("INVALID_ARGS", "用法: set-phase <novel-dir> --phase discovery|writing|completed");
  return setNovelPhase(path.resolve(positional[0]), String(flags.phase));
}

async function cmdAssembleContext(positional, flags) {
  if (!positional[0]) throw new CliError("INVALID_ARGS", "用法: assemble-context <novel-dir> [--chapter N] [--role writer|critic] [--brief \"...\"] [--budget-chars N] [--full] [--pretty] [--final] [--out <path>]");
  let budgetChars;
  if (flags["budget-chars"] !== undefined) {
    budgetChars = Number(flags["budget-chars"]);
    if (!Number.isFinite(budgetChars) || budgetChars < 2000) throw new CliError("INVALID_ARGS", "--budget-chars 须为不小于 2000 的数字");
  }
  const result = await assembleChapterContext(path.resolve(positional[0]), {
    chapter: flags.chapter,
    role: flags.role,
    brief: flags.brief,
    budgetChars,
    full: flags.full === true,
    finalChapter: flags.final === true,
    delta: flags.delta === true,
    deltaBaselineDigest: flags["delta-baseline"],
  });
  if (flags.out) {
    const outPath = path.resolve(String(flags.out));
    await atomicWrite(outPath, flags.pretty === true ? JSON.stringify(result, null, 2) : JSON.stringify(result));
    return { ok: true, outPath, chapter: result.chapter, role: result.role, totalChars: result.totalChars, budget: result.budget };
  }
  return result;
}

async function cmdBuildPrompt(positional, flags) {
  const usage = "用法: build-prompt <novel-dir> [--role writer|critic|verifier] [--task write_chapter|critic|verify|repair|expand|trim] [--chapter N] [--brief \"...\"] [--draft <path>] [--preflight <path>] [--issues <path>] [--repairs <path>] [--out <path>] [--budget-chars N] [--final]";
  if (!positional[0]) throw new CliError("INVALID_ARGS", usage);
  const novelDir = path.resolve(positional[0]);
  const role = String(flags.role ?? "writer");
  if (!["writer", "critic", "verifier"].includes(role)) throw new CliError("INVALID_ARGS", "--role 仅支持 writer / critic / verifier");
  const defaultTask = role === "critic" ? "critic" : role === "verifier" ? "verify" : "write_chapter";
  const task = String(flags.task ?? defaultTask);
  const validTasks = role === "writer"
    ? ["write_chapter", "short_write", "repair", "expand", "trim"]
    : role === "critic" ? ["critic"] : ["verify"];
  if (!validTasks.includes(task)) throw new CliError("INVALID_ARGS", `role=${role} 时 --task 仅支持：${validTasks.join(" / ")}`);

  let budgetChars;
  if (flags["budget-chars"] !== undefined) {
    budgetChars = Number(flags["budget-chars"]);
    if (!Number.isFinite(budgetChars) || budgetChars < 2000) throw new CliError("INVALID_ARGS", "--budget-chars 须为不小于 2000 的数字");
  }
  const { state } = await loadState(novelDir);
  const chapter = flags.chapter !== undefined ? Number(flags.chapter) : state.nextChapter;
  if (!Number.isInteger(chapter) || chapter < 1) throw new CliError("INVALID_ARGS", "--chapter 须为正整数");
  const contextRole = role === "writer" ? "writer" : "critic";
  const ctx = await assembleChapterContext(novelDir, {
    chapter,
    role: contextRole,
    brief: flags.brief,
    budgetChars,
    full: flags.full === true,
    finalChapter: flags.final === true,
    delta: flags.delta === true,
    deltaBaselineDigest: flags["delta-baseline"],
  });

  const readOptionalText = async (value) => (typeof value === "string" && value ? readFile(path.resolve(value), "utf8") : null);
  const readOptionalStructured = async (value) => {
    const raw = await readOptionalText(value);
    if (raw === null) return null;
    const resolved = path.resolve(String(value));
    if (/\.(?:json|ya?ml)$/i.test(resolved)) return parseJsonOrYaml(raw, resolved);
    return raw;
  };
  const draft = await readOptionalText(flags.draft);
  const issues = await readOptionalStructured(flags.issues);
  const repairs = await readOptionalStructured(flags.repairs);
  const preflight = await readOptionalStructured(flags.preflight);
  const result = buildPromptContract({
    state,
    layers: ctx.layers,
    role,
    task,
    chapter,
    draft,
    issues,
    repairInstructions: repairs,
    extra: { preflight },
  });
  const payload = {
    ok: true,
    ...result,
    totalChars: ctx.totalChars,
    budget: ctx.budget,
  };
  if (flags.out) {
    const outPath = path.resolve(String(flags.out));
    await atomicWrite(outPath, result.prompt);
    return { ok: true, outPath, promptVersion: result.promptVersion, role: result.role, task: result.task, chapter: result.chapter, charCount: result.charCount, totalChars: ctx.totalChars, budget: { ...ctx.budget, trimmed: ctx.budget.trimmed, dropped: ctx.budget.dropped } };
  }
  return payload;
}

async function cmdCleanDraft(positional, flags) {
  if (!positional[0]) throw new CliError("INVALID_ARGS", "用法: clean-draft <draft-file> [--out <path>]");
  const inputPath = path.resolve(positional[0]);
  const raw = await readFile(inputPath, "utf8");
  const result = cleanDraft(raw);
  if (flags.out) {
    const outPath = path.resolve(String(flags.out));
    await atomicWrite(outPath, `${result.cleaned}\n`);
    return { ok: true, inputPath, outPath, ...result, cleaned: undefined };
  }
  return { ok: true, inputPath, ...result };
}

async function cmdApplyVerifier(positional, flags) {
  if (!positional[0] || !flags.critic || !flags.verifier) {
    throw new CliError("INVALID_ARGS", "用法: apply-verifier <novel-dir> --critic <critic.json> --verifier <verifier.json> [--out <merged-critic.json>]");
  }
  const criticPath = path.resolve(String(flags.critic));
  const verifierPath = path.resolve(String(flags.verifier));
  const criticRaw = await readFile(criticPath, "utf8");
  const verifierRaw = await readFile(verifierPath, "utf8");
  const reviewInput = parseJsonOrYaml(criticRaw, criticPath);
  const verifierInput = parseJsonOrYaml(verifierRaw, verifierPath);
  let merged;
  try {
    merged = applyVerifierToCritic(reviewInput, verifierInput);
  } catch (err) {
    if (err instanceof CliError) throw err;
    throw new CliError("VERIFIER_MERGE_FAILED", `Verifier 合并失败：${err?.message ?? err}`);
  }
  if (flags.out) {
    const outPath = path.resolve(String(flags.out));
    await atomicWrite(outPath, `${JSON.stringify(merged.review, null, 2)}\n`);
    return { ok: true, outPath, summary: merged.summary, review: { verdict: merged.review.verdict, issues: merged.review.issues } };
  }
  return { ok: true, summary: merged.summary, review: merged.review };
}

async function cmdGolden3Audit(positional, flags) {
  if (!positional[0]) throw new CliError("INVALID_ARGS", "用法: golden3-audit <novel-dir> [--chapters 1,2,3] [--brief \"...\"] [--synopsis \"...\"] [--out <golden3-prompt.md>]");
  const novelDir = path.resolve(positional[0]);
  const { state, layout } = await loadState(novelDir);
  const rawList = flags.chapters !== undefined && flags.chapters !== true ? String(flags.chapters) : "1,2,3";
  const wanted = [...new Set(rawList.split(",").map((x) => Number(x.trim())).filter((n) => Number.isInteger(n) && n >= 1 && n <= 3))].sort((a, b) => a - b);
  if (!wanted.length) throw new CliError("INVALID_ARGS", "--chapters 仅支持 1–3 章，例如 --chapters 1,2,3");
  const diskFiles = await listNovelDiskFiles(novelDir, layout);
  const collected = await collectEntityNames(novelDir, { state, layout });
  const names = await resolveNameList({
    namesFlag: flags.names,
    namesFile: flags["names-file"] ? String(flags["names-file"]) : null,
    baseNames: collected.names,
  });
  const genre = resolveGenreFlag(flags, state);
  const chapterItems = [];
  const dialogueModeForChapter = chapterDialogueModeResolver(novelDir, state, layout);
  const summaryInfo = [];
  const missing = [];
  for (const n of wanted) {
    const rel = layout.findChapterRel(diskFiles, n);
    const raw = rel ? await readOptional(path.join(novelDir, rel)) : null;
    if (raw === null) { missing.push(n); continue; }
    const body = stripFrontmatter(raw);
    const heading = (body.match(/^#{1,6}\s+([^\r\n]+)/)?.[1] ?? "").trim();
    const title = heading || `第${n}章`;
    const style = analyzeProseStyle(raw, 3, [], {
      workplace: isWorkplaceGenre(genre),
      names,
      chapter: n,
      title,
      dialogueMode: await dialogueModeForChapter(n),
      finalChapter: false,
    });
    const maxTextChars = 5000;
    const truncated = body.length > maxTextChars;
    chapterItems.push({
      chapter: n,
      title,
      text: truncated ? `${body.slice(0, maxTextChars)}\n……（正文超出送审节选上限，已截断）` : body,
      chars: style.charCount,
      truncated,
      style: {
        dashHits: style.dashHits,
        dialogueRatio: style.dialogueRatio,
        dialogueTurns: style.dialogueTurns,
        lengthStatus: style.lengthStatus,
        repairSummary: style.repairSummary,
      },
      repairInstructions: style.repairInstructions.slice(0, 16),
    });
    summaryInfo.push({
      chapter: n,
      title,
      path: rel,
      chars: style.charCount,
      dashHits: style.dashHits,
      dialogueRatio: style.dialogueRatio,
      dialogueTurns: style.dialogueTurns,
      lengthStatus: style.lengthStatus,
      warnings: style.warnings.length,
      repairSummary: style.repairSummary,
      truncated,
    });
  }
  if (!chapterItems.length) {
    throw new CliError("GOLDEN3_CHAPTERS_MISSING", `未找到已提交的第 ${wanted.join("、")} 章正文，无法生成黄金三章诊断提示词。`, { missing });
  }
  const bpRaw = await readOptional(path.join(novelDir, layout.blueprintRel));
  const worldRaw = layout.worldRel ? await readOptional(path.join(novelDir, layout.worldRel)) : null;
  const designPreview = [bpRaw, worldRaw].filter(Boolean).join("\n\n").slice(0, 1200);
  const synopsis = flags.synopsis !== undefined && flags.synopsis !== true ? String(flags.synopsis) : (state.synopsis ?? "");
  const built = buildGoldenThreeAuditPrompt({
    state,
    chapters: chapterItems,
    brief: flags.brief !== undefined && flags.brief !== true ? String(flags.brief) : null,
    synopsis,
    designPreview,
  });
  if (flags.out) {
    const outPath = path.resolve(String(flags.out));
    await atomicWrite(outPath, built.prompt);
    return { ok: true, outPath, promptVersion: built.promptVersion, chapterCount: chapterItems.length, missing, chapters: summaryInfo, charCount: built.charCount };
  }
  return { ok: true, promptVersion: built.promptVersion, chapterCount: chapterItems.length, missing, chapters: summaryInfo, charCount: built.charCount, prompt: built.prompt };
}

async function cmdSnapshotDraft(positional, flags) {
  if (!positional[0] || !flags.chapter || !flags.draft || flags.chapter === true || flags.draft === true) {
    throw new CliError("INVALID_ARGS", "用法: snapshot-draft <novel-dir> --chapter N --draft <path> [--reason <text>] [--failure-code <code>] [--source <name>] [--keep 10]");
  }
  const novelDir = path.resolve(positional[0]);
  const { layout } = await loadState(novelDir);
  const chapter = Number(flags.chapter);
  const draft = await readFile(path.resolve(String(flags.draft)), "utf8");
  return saveDraftSnapshot(novelDir, layout, {
    chapter,
    draft,
    reason: flags.reason !== undefined && flags.reason !== true ? String(flags.reason) : "manual",
    failureCode: flags["failure-code"] !== undefined && flags["failure-code"] !== true ? String(flags["failure-code"]) : null,
    source: flags.source !== undefined && flags.source !== true ? String(flags.source) : "manual",
    keep: flags.keep !== undefined && flags.keep !== true ? Number(flags.keep) : undefined,
  });
}

async function cmdListDrafts(positional, flags) {
  if (!positional[0]) throw new CliError("INVALID_ARGS", "用法: list-drafts <novel-dir> [--chapter N]");
  const novelDir = path.resolve(positional[0]);
  const { layout } = await loadState(novelDir);
  const chapter = flags.chapter !== undefined && flags.chapter !== true ? Number(flags.chapter) : null;
  return listDraftSnapshots(novelDir, layout, { chapter });
}

async function cmdShowDraft(positional, flags) {
  if (!positional[0] || !flags.chapter || flags.chapter === true) {
    throw new CliError("INVALID_ARGS", "用法: show-draft <novel-dir> --chapter N [--attempt K]");
  }
  const novelDir = path.resolve(positional[0]);
  const { layout } = await loadState(novelDir);
  const attempt = flags.attempt !== undefined && flags.attempt !== true ? Number(flags.attempt) : null;
  return getDraftSnapshot(novelDir, layout, { chapter: Number(flags.chapter), attempt });
}

async function cmdStyleSample(positional, flags) {
  if (!positional[0]) throw new CliError("INVALID_ARGS", "用法: style-sample <novel-dir> [--set \"<样章>\" | --file <path> | --clear | --show]");
  const novelDir = path.resolve(positional[0]);
  if (flags.clear === true) return setStyleSample(novelDir, { clear: true });
  if (flags.file !== undefined && flags.file !== true) {
    const text = await readFile(path.resolve(String(flags.file)), "utf8");
    return setStyleSample(novelDir, { text });
  }
  if (flags.set !== undefined && flags.set !== true) return setStyleSample(novelDir, { text: String(flags.set) });
  const { state, layout } = await loadState(novelDir);
  const sample = typeof state.styleSample === "string" && state.styleSample.trim() ? state.styleSample : null;
  return { ok: true, styleSample: sample, chars: sample ? Array.from(sample).length : 0, maxChars: 1600, statePath: layout.stateRel };
}

async function cmdGachaPrompt(positional, flags) {
  if (!positional[0]) throw new CliError("INVALID_ARGS", "用法: gacha-prompt <novel-dir> --chapter N [--focus opening|beats] [--brief \"...\"] [--budget-chars N] [--out-dir <dir>]");
  const novelDir = path.resolve(positional[0]);
  const { state } = await loadState(novelDir);
  const chapter = flags.chapter !== undefined && flags.chapter !== true ? Number(flags.chapter) : state.nextChapter;
  if (!Number.isInteger(chapter) || chapter < 1) throw new CliError("INVALID_ARGS", "--chapter 须为正整数");
  const focus = flags.focus !== undefined && flags.focus !== true ? String(flags.focus) : "opening";
  if (!["opening", "beats"].includes(focus)) throw new CliError("INVALID_ARGS", "--focus 仅支持 opening 或 beats");
  let budgetChars;
  if (flags["budget-chars"] !== undefined && flags["budget-chars"] !== true) {
    budgetChars = Number(flags["budget-chars"]);
    if (!Number.isFinite(budgetChars) || budgetChars < 2000) throw new CliError("INVALID_ARGS", "--budget-chars 须为不小于 2000 的数字");
  }
  const brief = flags.brief !== undefined && flags.brief !== true ? String(flags.brief) : null;
  const ctx = await assembleChapterContext(novelDir, { chapter, role: "writer", brief, budgetChars });
  const outDir = flags["out-dir"] !== undefined && flags["out-dir"] !== true ? path.resolve(String(flags["out-dir"])) : "";
  const variants = [];
  for (const v of ["A", "B"]) {
    const built = buildGachaPrompt({ state, layers: ctx.layers, chapter, focus, variant: v, brief });
    let outPath = null;
    if (outDir) {
      await mkdir(outDir, { recursive: true });
      outPath = path.join(outDir, `gacha-ch${pad3(chapter)}-${v}.md`);
      await atomicWrite(outPath, built.prompt);
    }
    variants.push({ id: v, label: built.label, charCount: built.charCount, ...(outPath ? { outPath } : { prompt: built.prompt }) });
  }
  return { ok: true, promptVersion: PROMPT_CONTRACT_VERSION, chapter, focus, totalChars: ctx.totalChars, budget: ctx.budget, variants };
}

async function cmdRuleCards(positional, flags) {
  if (!positional[0]) throw new CliError("INVALID_ARGS", "用法: rule-cards <novel-dir> [--list] [--preset female-core|female-nocp|core-lean|original-12|all|none] [--enable id1,id2] [--disable id1,id2] [--only id1,id2]");
  const novelDir = path.resolve(positional[0]);
  const { state, layout } = await loadState(novelDir);
  const hasValue = (k) => flags[k] !== undefined && flags[k] !== true;
  let enabled = getEnabledRuleCards(state).map((c) => c.id);
  let preset = state?.ruleCards?.preset ?? null;
  let changed = false;
  if (hasValue("preset")) {
    enabled = resolveRuleCardPreset(flags.preset);
    preset = String(flags.preset).trim();
    changed = true;
  }
  if (hasValue("only")) {
    enabled = parseRuleCardIdList(flags.only);
    preset = "custom";
    changed = true;
  }
  if (hasValue("enable")) {
    enabled = parseRuleCardIdList([...enabled, String(flags.enable)].join(","));
    preset = "custom";
    changed = true;
  }
  if (hasValue("disable")) {
    const remove = new Set(parseRuleCardIdList(flags.disable));
    enabled = enabled.filter((id) => !remove.has(id));
    preset = "custom";
    changed = true;
  }
  if (changed) {
    state.ruleCards = { preset, enabled };
    await saveState(novelDir, state, layout);
  }
  const result = describeRuleCards(state);
  return { ...result, changed, statePath: layout.stateRel };
}

async function cmdPref(positional, flags) {
  if (!positional[0]) throw new CliError("INVALID_ARGS", "用法: pref <novel-dir> (--add --kind choice|like|dislike --value \"...\" [--scope novel|global] [--excerpt \"...\"] | --list [--limit 20] [--scope all|novel|global])");
  const novelDir = path.resolve(positional[0]);
  if (flags.add) {
    return recordPreference(novelDir, {
      kind: flags.kind ? String(flags.kind) : "",
      value: flags.value !== undefined && flags.value !== true ? String(flags.value) : "",
      scope: flags.scope ? String(flags.scope) : "novel",
      excerpt: flags.excerpt !== undefined && flags.excerpt !== true ? String(flags.excerpt) : undefined,
    });
  }
  return listPreferences(novelDir, {
    limit: flags.limit ? Number(flags.limit) : 20,
    scope: flags.scope ? String(flags.scope) : "all",
  });
}

async function cmdAdaptProposal(positional, flags) {
  if (!positional[0] || !flags.input) throw new CliError("INVALID_ARGS", "用法: adapt-proposal <novel-dir> --input <json-or-yaml> [--from N] [--to M]");
  const inputPath = path.resolve(String(flags.input));
  const raw = await readFile(inputPath, "utf8");
  const parsed = parseJsonOrYaml(raw, inputPath);
  return createAdaptationProposal(path.resolve(positional[0]), parsed, { from: flags.from, to: flags.to });
}

async function cmdApproveAdaptation(positional, flags) {
  if (!positional[0] || !flags.id || !flags.action) throw new CliError("INVALID_ARGS", "用法: approve-adaptation <novel-dir> --id <id> --action approve|reject");
  return transitionAdaptationStatus(path.resolve(positional[0]), String(flags.id), String(flags.action));
}

async function cmdStats(positional) {
  if (!positional[0]) throw new CliError("INVALID_ARGS", "用法: stats <novel-dir>");
  return computeBookStats(path.resolve(positional[0]));
}

async function cmdDiagnoseTension(positional, flags) {
  if (!positional[0]) throw new CliError("INVALID_ARGS", "用法: diagnose-tension <actual-curve-yaml> [--target <volume-curve-yaml>]");
  const actual = parseYaml(await readFile(path.resolve(positional[0]), "utf8"));
  const target = flags.target ? parseYaml(await readFile(path.resolve(String(flags.target)), "utf8")) : null;
  const diagnostics = diagnoseTension(actual?.points ?? [], target?.points ?? []);
  return { ok: true, count: diagnostics.length, diagnostics };
}

async function cmdVerifyEvidence(positional, flags) {
  if (!positional[0] || !flags.input) throw new CliError("INVALID_ARGS", "用法: verify-evidence <novel-dir-or-source-file> --input <json-or-yaml>");
  return verifyEvidenceFile(path.resolve(positional[0]), path.resolve(String(flags.input)));
}

async function cmdSplitReference(positional, flags) {
  if (!positional[0] || !flags.out) throw new CliError("INVALID_ARGS", "用法: split-reference <source-file> --out <out-dir> [--pattern <re>] [--target-chars 8000] [--max-batch-chars 18000] [--preset quick|standard|complete] [--from N] [--to M]");
  return splitReferenceFile(path.resolve(positional[0]), path.resolve(String(flags.out)), {
    pattern: flags.pattern,
    targetChars: flags["target-chars"],
    maxBatchChars: flags["max-batch-chars"],
    preset: flags.preset,
    from: flags.from,
    to: flags.to,
  });
}

async function cmdRadarScore(positional, flags) {
  if (!positional[0]) throw new CliError("INVALID_ARGS", "用法: radar-score <observations-json> [--out <radar-yaml>]");
  return computeRadarScore(path.resolve(positional[0]), flags.out ? String(flags.out) : null);
}

async function cmdExportTxt(positional, flags) {
  const novelDir = path.resolve(positional[0] ?? "");
  if (!positional[0]) throw new CliError("INVALID_ARGS", "用法: export-txt <novel-dir> [--out <path>]");
  const { state, layout } = await loadState(novelDir);
  const count = state.nextChapter - 1;
  if (count < 1) throw new CliError("NO_CHAPTERS", "还没有可导出的稳定章节。");

  const diskFiles = await listNovelDiskFiles(novelDir, layout);
  const texts = [];
  for (let c = 1; c <= count; c += 1) {
    const rel = layout.findChapterRel(diskFiles, c);
    const raw = rel ? await readOptional(path.join(novelDir, rel)) : null;
    if (raw === null) throw new CliError("CHAPTER_MISSING", `缺少第 ${c} 章稳定正文，无法导出完整 TXT。`);
    texts.push(stripFrontmatter(raw));
  }
  const merged = `${texts.join("\n\n")}\n`;
  const safeName = sanitizeFileSegment(state.title, "novel");
  const outPath = flags.out ? path.resolve(String(flags.out)) : path.join(novelDir, layout.exportsDir, `${safeName}.txt`);
  await atomicWrite(outPath, merged);
  return { ok: true, layout: layout.name, exportPath: outPath, chapterCount: count, chars: merged.length };
}

async function cmdExportLaobaiJson(positional, flags) {
  if (positional.length !== 1) {
    throw new CliError("INVALID_ARGS", "用法: export-laobai-json <novel-dir> [--out <out.json>] [--channel male|female] [--mode 完本模式|连载模式|半连载模式|短篇模式]");
  }
  return exportLaobaiProject(path.resolve(positional[0]), {
    out: flags.out,
    channel: flags.channel,
    mode: flags.mode,
  });
}

async function cmdMarketScan(positional, flags) {
  if (!positional[0]) throw new CliError("INVALID_ARGS", "用法: market-scan <dir> [--platforms p1,p2] [--sources s1,s2] [--fanqie-scope full|quick] [--fanqie-channel all|male|female] [--fanqie-boards all|new|reading] [--fanqie-categories id1,名2] [--concurrency 4] [--refresh-cache] [--limit 30] [--timeout 15000] [--from-file <path>] [--html] [--in-place]");
  const paths = await resolveMarketPaths(path.resolve(positional[0]), { inPlace: Boolean(flags["in-place"]) });
  let importedData;
  if (flags["from-file"]) {
    const srcPath = path.resolve(String(flags["from-file"]));
    const raw = await readFile(srcPath, "utf8");
    importedData = srcPath.toLowerCase().endsWith(".yaml") || srcPath.toLowerCase().endsWith(".yml") ? parseYaml(raw) : JSON.parse(raw);
  }
  const previous = await getMarketSnapshot(paths.radarRoot);
  const existingSummary = await getMarketSummary(paths.radarRoot);
  const snapshot = await scanMarketRadar(paths.radarRoot, {
    platforms: parseListFlag(flags.platforms),
    sources: parseListFlag(flags.sources),
    fanqieScope: flags["fanqie-scope"] ? String(flags["fanqie-scope"]) : "full",
    fanqieChannel: flags["fanqie-channel"] ? String(flags["fanqie-channel"]) : "all",
    fanqieBoards: flags["fanqie-boards"] ? String(flags["fanqie-boards"]) : "all",
    fanqieCategories: parseListFlag(flags["fanqie-categories"]),
    concurrency: flags.concurrency ? Number(flags.concurrency) : 4,
    refreshCache: Boolean(flags["refresh-cache"]),
    limit: flags.limit ? Number(flags.limit) : 30,
    timeoutMs: flags.timeout ? Number(flags.timeout) : 15_000,
    importedData,
  });
  const history = await listMarketHistory(paths.radarRoot);
  const trends = summarizeMarketTrends(snapshot, history.length);
  const diffFromPrevious = diffSnapshots(previous, snapshot);
  const summaryCurrent = Boolean(existingSummary && existingSummary.snapshotCapturedAt === snapshot.capturedAt);
  const reports = await writeMarketReports(paths, snapshot, null, diffFromPrevious);
  let htmlPath = null;
  if (flags.html) {
    htmlPath = path.join(paths.reportDir, paths.htmlName);
    await atomicWrite(htmlPath, renderMarketRadarHtml(snapshot, existingSummary ?? null));
  }
  return {
    ok: true,
    mode: paths.mode,
    radarRoot: paths.radarRoot,
    reportDir: paths.reportDir,
    capturedAt: snapshot.capturedAt,
    sources: snapshot.sources,
    sourceCount: snapshot.sources.length,
    itemCount: snapshot.items.length,
    succeededSources: snapshot.sources.filter((s) => s.status === "succeeded").length,
    failedSources: snapshot.sources.filter((s) => s.status === "failed").length,
    summaryCurrent,
    diffFromPrevious,
    trends,
    reports: { ...reports, ...(htmlPath ? { html: htmlPath } : {}) },
  };
}

async function cmdMarketStatus(positional, flags) {
  if (!positional[0]) throw new CliError("INVALID_ARGS", "用法: market-status <dir> [--in-place]");
  const paths = await resolveMarketPaths(path.resolve(positional[0]), { inPlace: Boolean(flags["in-place"]) });
  return { ok: true, ...(await getMarketStatus(paths)) };
}

async function cmdMarketHistory(positional, flags) {
  if (!positional[0]) throw new CliError("INVALID_ARGS", "用法: market-history <dir> [--captured-at <iso>] [--in-place]");
  const paths = await resolveMarketPaths(path.resolve(positional[0]), { inPlace: Boolean(flags["in-place"]) });
  if (flags["captured-at"]) {
    const capturedAt = String(flags["captured-at"]);
    const snapshot = await getMarketSnapshot(paths.radarRoot, capturedAt);
    if (!snapshot) throw new CliError("MARKET_RADAR_SNAPSHOT_NOT_FOUND", `没有找到采集时间为 ${capturedAt} 的市场快照。`);
    const summary = await getMarketSummary(paths.radarRoot, capturedAt);
    return {
      ok: true,
      mode: paths.mode,
      capturedAt: snapshot.capturedAt,
      summaryCurrent: Boolean(summary && summary.snapshotCapturedAt === snapshot.capturedAt),
      snapshot,
      summary: summary ?? null,
    };
  }
  const history = await listMarketHistory(paths.radarRoot);
  return { ok: true, mode: paths.mode, radarRoot: paths.radarRoot, count: history.length, history };
}

async function cmdMarketContext(positional, flags) {
  if (!positional[0]) throw new CliError("INVALID_ARGS", "用法: market-context <dir> [--captured-at <iso>] [--preset full|balanced] [--platforms ...] [--sources ...] [--channel male|female|all] [--board new|reading|all] [--min-read-count N] [--tag ...] [--golden-title] [--sort rank|read|delta] [--dedupe-books] [--include-ids ...] [--exclude-ids ...] [--keyword ...] [--category ...] [--top <N>] [--in-place]");
  const paths = await resolveMarketPaths(path.resolve(positional[0]), { inPlace: Boolean(flags["in-place"]) });
  const snapshot = await getMarketSnapshot(paths.radarRoot, flags["captured-at"] ? String(flags["captured-at"]) : undefined);
  if (!snapshot) throw new CliError("MARKET_RADAR_SNAPSHOT_NOT_FOUND", "没有找到可用的市场快照，请先运行 market-scan。");
  const context = buildMarketContext(snapshot, {
    preset: flags.preset ? String(flags.preset) : "full",
    platforms: parseListFlag(flags.platforms),
    sources: parseListFlag(flags.sources),
    channels: parseListFlag(flags.channel),
    boards: parseListFlag(flags.board),
    minReadCount: flags["min-read-count"],
    tags: parseListFlag(flags.tag),
    goldenTitle: Boolean(flags["golden-title"]),
    sort: flags.sort ? String(flags.sort) : "rank",
    dedupeBooks: Boolean(flags["dedupe-books"]),
    includeIds: parseListFlag(flags["include-ids"]),
    excludeIds: parseListFlag(flags["exclude-ids"]),
    keywords: parseListFlag(flags.keyword),
    categories: parseListFlag(flags.category),
    top: flags.top,
  });
  return { ok: true, mode: paths.mode, ...context };
}

async function cmdMarketSaveSummary(positional, flags) {
  if (!positional[0] || !flags.input) throw new CliError("INVALID_ARGS", "用法: market-save-summary <dir> --input <json-path> [--captured-at <iso>] [--sources ...] [--selected-ids ...] [--no-strict-evidence] [--html] [--in-place]");
  const paths = await resolveMarketPaths(path.resolve(positional[0]), { inPlace: Boolean(flags["in-place"]) });
  const snapshot = await getMarketSnapshot(paths.radarRoot, flags["captured-at"] ? String(flags["captured-at"]) : undefined);
  if (!snapshot) throw new CliError("MARKET_RADAR_SNAPSHOT_NOT_FOUND", "没有找到对应的市场快照，请先运行 market-scan。");
  const inputPath = path.resolve(String(flags.input));
  const parsed = parseJsonOrYaml(await readFile(inputPath, "utf8"), inputPath);
  const { summary, warnings } = validateAndNormalizeSummary(parsed, snapshot, {
    sourceIds: parseListFlag(flags.sources),
    selectedIds: parseListFlag(flags["selected-ids"]),
    strictEvidence: !flags["no-strict-evidence"],
  });
  await saveMarketSummary(paths.radarRoot, summary);
  const reports = await writeMarketReports(paths, snapshot, summary);
  let htmlPath = null;
  if (flags.html) {
    htmlPath = path.join(paths.reportDir, paths.htmlName);
    await atomicWrite(htmlPath, renderMarketRadarHtml(snapshot, summary));
  }
  return {
    ok: true,
    mode: paths.mode,
    snapshotCapturedAt: summary.snapshotCapturedAt,
    selectedCount: summary.selectedCount,
    genreCount: summary.genres.length,
    feelCardCount: summary.feelCards.length,
    warnings,
    reports: { ...reports, ...(htmlPath ? { html: htmlPath } : {}) },
    summary,
    quickStartSeeds: buildQuickStartSeeds(summary),
  };
}

async function cmdMarketQuickstart(positional, flags) {
  if (!positional[0] || !flags.pick) throw new CliError("INVALID_ARGS", "用法: market-quickstart <dir> --pick <id|label|index> [--mode guided|autonomous_opening] [--captured-at <iso>] [--record-pref] [--in-place]");
  const paths = await resolveMarketPaths(path.resolve(positional[0]), { inPlace: Boolean(flags["in-place"]) });
  const summary = await getMarketSummary(paths.radarRoot, flags["captured-at"] ? String(flags["captured-at"]) : undefined);
  if (!summary) throw new CliError("MARKET_SUMMARY_NOT_FOUND", "当前项目尚未生成对应的题材分析，请先完成 AI 扫榜分析并运行 market-save-summary。");
  const picked = pickQuickStartSeed(summary, String(flags.pick), flags.mode ? String(flags.mode) : "guided");
  const preference = flags["record-pref"] ? await recordMarketPreference(paths, picked) : null;
  return { ok: true, mode: paths.mode, snapshotCapturedAt: summary.snapshotCapturedAt, picked, preference };
}

async function cmdMarketExportHtml(positional, flags) {
  if (!positional[0]) throw new CliError("INVALID_ARGS", "用法: market-export-html <dir> [--captured-at <iso>] [--out <path>] [--in-place]");
  const paths = await resolveMarketPaths(path.resolve(positional[0]), { inPlace: Boolean(flags["in-place"]) });
  const capturedAt = flags["captured-at"] ? String(flags["captured-at"]) : undefined;
  const snapshot = await getMarketSnapshot(paths.radarRoot, capturedAt);
  if (!snapshot) throw new CliError("MARKET_RADAR_SNAPSHOT_NOT_FOUND", "没有找到可用的市场快照，请先运行 market-scan。");
  const summary = await getMarketSummary(paths.radarRoot, capturedAt ? snapshot.capturedAt : undefined);
  const outPath = flags.out ? path.resolve(String(flags.out)) : path.join(paths.reportDir, paths.htmlName);
  await atomicWrite(outPath, renderMarketRadarHtml(snapshot, summary ?? null));
  return {
    ok: true,
    mode: paths.mode,
    capturedAt: snapshot.capturedAt,
    hasSummary: Boolean(summary && summary.snapshotCapturedAt === snapshot.capturedAt),
    htmlPath: outPath,
  };
}

const COMMANDS = {
  init: cmdInit,
  status: cmdStatus,
  "workflow-next": (positional) => {
    if (positional.length !== 1) throw new CliError("INVALID_ARGS", "用法: workflow-next <projectDir>");
    return workflowNext(path.resolve(positional[0]));
  },
  "sync-hashes": cmdSyncHashes,
  "sync-obsidian": cmdSyncObsidian,
  validate: cmdValidate,
  "set-genre": cmdSetGenre,
  "check-overlap": cmdCheckOverlap,
  "check-style": cmdCheckStyle,
  "read-dialogue": cmdReadDialogue,
  "commit-chapter": cmdCommitChapter,
  "audit-upload": cmdAuditUpload,
  "auto-volume": cmdAutoVolume,
  "advance-volume": cmdAdvanceVolume,
  "set-phase": cmdSetPhase,
  "assemble-context": cmdAssembleContext,
  "build-prompt": cmdBuildPrompt,
  "clean-draft": cmdCleanDraft,
  "apply-verifier": cmdApplyVerifier,
  "golden3-audit": cmdGolden3Audit,
  "snapshot-draft": cmdSnapshotDraft,
  "list-drafts": cmdListDrafts,
  "show-draft": cmdShowDraft,
  "style-sample": cmdStyleSample,
  "gacha-prompt": cmdGachaPrompt,
  "rule-cards": cmdRuleCards,
  "style-rules": cmdStyleRules,
  pref: cmdPref,
  "diagnose-tension": cmdDiagnoseTension,
  "verify-evidence": cmdVerifyEvidence,
  "split-reference": cmdSplitReference,
  "radar-score": cmdRadarScore,
  "adapt-proposal": cmdAdaptProposal,
  "approve-adaptation": cmdApproveAdaptation,
  stats: cmdStats,
  "export-txt": cmdExportTxt,
  "export-laobai-json": cmdExportLaobaiJson,
  "market-scan": cmdMarketScan,
  "market-status": cmdMarketStatus,
  "market-history": cmdMarketHistory,
  "market-context": cmdMarketContext,
  "market-save-summary": cmdMarketSaveSummary,
  "market-quickstart": cmdMarketQuickstart,
  "market-export-html": cmdMarketExportHtml,
  // 番茄发布桥接：审计上传版 → intent → fanqie-publisher agent 两阶段发布。
  // audit 复用 cmdAuditUpload，保证 genre/workplace/names/final 与手工审计同一口径。
  "fanqie-publish": (positional, flags) => fanqiePublishCommand(positional, flags, {
    audit: (novelDir, { final }) => cmdAuditUpload([novelDir], { final }),
  }),
};

async function main() {
  const [, , cmd, ...rest] = process.argv;
  const { positional, flags } = parseFlags(rest);
  const handler = COMMANDS[cmd];
  if (!handler) {
    throw new CliError("UNKNOWN_COMMAND", `未知命令：${cmd ?? "(空)"}。可用命令：${COMMAND_LIST}`);
  }
  const output = await handler(positional, flags);
  const compactStdout = (cmd === "assemble-context" || cmd === "build-prompt" || (cmd === "auto-volume" && positional[0] === "next" && flags["with-context"] === true)) && flags.pretty !== true;
  process.stdout.write(`${compactStdout ? JSON.stringify(output) : JSON.stringify(output, null, 2)}\n`);
}

function isEntryModule() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(path.resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

const isDirectRun = isEntryModule();
if (isDirectRun) {
  main().catch((err) => {
    const code = err instanceof CliError || err instanceof MarketRadarError ? err.code : (err instanceof RangeError ? "INVALID_CAPTURED_AT" : "CLI_ERROR");
    const exitCode = err instanceof CliError || err instanceof MarketRadarError ? err.exitCode : 1;
    const payload = { ok: false, code, message: err?.message ?? String(err), ...(err?.details ? { details: err.details } : {}) };
    process.stderr.write(`${JSON.stringify(payload, null, 2)}\n`);
    process.exit(exitCode);
  });
}
