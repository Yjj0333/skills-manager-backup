#!/usr/bin/env node
// Zero-dependency deterministic CLI distilled from ani-book-agent and fused with
// novel-writer & Obsidian vault workflows. Requires Node.js 20+ (no external packages).

import { randomUUID } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  CliError,
  atomicWrite,
  contentHash,
  normalizedProse,
  pad3,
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
  MARKET_SOURCES,
  MarketRadarError,
  buildMarketContext,
  buildQuickStartSeeds,
  diffSnapshots,
  getMarketSnapshot,
  getMarketStatus,
  getMarketSummary,
  hasPrivateUseCharacters,
  listMarketHistory,
  parseFanqieDetail,
  parseFanqieRanking,
  parseJinjiangRanking,
  parseQidianRanking,
  pickQuickStartSeed,
  recordMarketPreference,
  renderMarketRadarHtml,
  resolveMarketPaths,
  saveMarketSummary,
  scanMarketRadar,
  validateAndNormalizeSummary,
  writeMarketReports,
} from "./lib/market-radar.mjs";
import {
  KEBAB_ID,
  advanceVolume,
  assembleChapterContext,
  chapterPlanNumbers,
  chineseChapterNumber,
  computeBookStats,
  createTransaction,
  extractCharacterDisplayName,
  extractCharacterId,
  getLayout,
  hasDefinedCharacterAppearance,
  isAuthorityPlanPath,
  listNovelDiskFiles,
  listPreferences,
  loadState,
  mergeLedger,
  normalizeRelPath,
  recordPreference,
  runTransactionalWrites,
  saveState,
  setNovelPhase,
  syncObsidianLedgers,
  validateLedgerObject,
} from "./lib/novel-store.mjs";
import {
  analyzeProseStyle,
  chapterOverlapRatio,
  shingleContainmentRatio,
} from "./lib/prose-style.mjs";
import { parseYaml, stringifyYaml } from "./lib/simple-yaml.mjs";
import {
  diagnoseTension,
  markAuthorEdits,
  validateTargetCurve,
  validateTensionPoint,
} from "./lib/tension.mjs";

// Preserve all baseline exports + export new helpers
export {
  MARKET_SOURCES,
  analyzeProseStyle,
  assertSafeChapterPattern,
  assembleChapterContext,
  buildMarketContext,
  buildQuickStartSeeds,
  chapterOverlapRatio,
  chapterPlanNumbers,
  chineseChapterNumber,
  computeBookStats,
  contentHash,
  createAdaptationProposal,
  createTransaction,
  diagnoseTension,
  diffSnapshots,
  getLayout,
  getMarketStatus,
  hasDefinedCharacterAppearance,
  hasPrivateUseCharacters,
  listPreferences,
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
  renderMarketRadarHtml,
  runTransactionalWrites,
  scanMarketRadar,
  shingleContainmentRatio,
  stripFrontmatter,
  transitionAdaptationStatus,
  validateAdaptationObject,
  validateAndNormalizeSummary,
};

const COMMAND_LIST = [
  "init", "status", "sync-hashes", "sync-obsidian", "validate",
  "check-overlap", "check-style", "commit-chapter",
  "advance-volume", "set-phase", "assemble-context", "pref",
  "diagnose-tension", "verify-evidence", "split-reference", "radar-score",
  "adapt-proposal", "approve-adaptation", "stats", "export-txt",
  "market-scan", "market-status", "market-history", "market-context",
  "market-save-summary", "market-quickstart", "market-export-html",
].join(", ");

function parseFlags(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token.startsWith("--")) {
      const key = token.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith("--")) {
        if (key in flags) flags[key] = Array.isArray(flags[key]) ? [...flags[key], next] : [flags[key], next];
        else flags[key] = next;
        i += 1;
      } else {
        flags[key] = true;
      }
    } else {
      positional.push(token);
    }
  }
  return { positional, flags };
}

async function cmdInit(positional, flags) {
  const novelDir = path.resolve(positional[0] ?? "");
  if (!positional[0]) throw new CliError("INVALID_ARGS", "用法: init <novel-dir> --title <书名> [--layout obsidian|standard] [--scope long|short] [--mode milestone|autonomous_opening]");
  const title = String(flags.title ?? "未命名作品").trim() || "未命名作品";
  const layoutName = String(flags.layout ?? "obsidian");
  if (!["obsidian", "standard"].includes(layoutName)) throw new CliError("INVALID_LAYOUT", "layout 仅支持 obsidian 或 standard");
  const scope = String(flags.scope ?? "long");
  if (!["long", "short"].includes(scope)) throw new CliError("INVALID_SCOPE", "scope 仅支持 long 或 short");
  const mode = String(flags.mode ?? "milestone");
  if (!["milestone", "autonomous_opening"].includes(mode)) throw new CliError("INVALID_MODE", "mode 仅支持 milestone 或 autonomous_opening");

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
  return { ok: true, novelDir, layout: layoutName, scope, state };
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
    try { errors.push(...validateLedgerObject(parseYaml(ledgerRaw))); }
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

async function cmdCheckOverlap(positional, flags) {
  if (positional.length < 2) throw new CliError("INVALID_ARGS", "用法: check-overlap <prev-chapter-path> <candidate-chapter-path> [--threshold 0.6]");
  const threshold = flags.threshold !== undefined ? Number(flags.threshold) : 0.6;
  const prev = await readFile(path.resolve(positional[0]), "utf8");
  const candidate = await readFile(path.resolve(positional[1]), "utf8");
  const prefixOverlap = Number(chapterOverlapRatio(prev, candidate).toFixed(4));
  const shingleOverlap = Number(shingleContainmentRatio(prev, candidate, 12).toFixed(4));
  const blocked = prefixOverlap >= threshold;
  const result = {
    ok: !blocked,
    prefixOverlap,
    shingleOverlap,
    threshold,
    blocked,
    ...(blocked ? { code: "CHAPTER_OVERLAP_EXCEEDED", message: `候选章开头与上一章存在 ${Math.round(prefixOverlap * 100)}% 实质重叠（阈值 ${Math.round(threshold * 100)}%），禁止 accepted。` } : {}),
  };
  if (blocked) throw new CliError(result.code, result.message, result, 2);
  return result;
}

async function cmdCheckStyle(positional, flags) {
  if (!positional[0]) throw new CliError("INVALID_ARGS", "用法: check-style <text-file> [--max-similes-per-1k 3] [--extra-cliches 词1,词2]");
  const maxSimiles = flags["max-similes-per-1k"] !== undefined ? Number(flags["max-similes-per-1k"]) : 3;
  const extraCliches = parseListFlag(flags["extra-cliches"]);
  const text = await readFile(path.resolve(positional[0]), "utf8");
  return analyzeProseStyle(text, maxSimiles, extraCliches);
}

async function cmdCommitChapter(positional, flags) {
  const novelDir = path.resolve(positional[0] ?? "");
  const chapter = Number(flags.chapter);
  const textPath = flags.text ? path.resolve(String(flags.text)) : "";
  const criticPath = flags.critic ? path.resolve(String(flags.critic)) : "";
  const chapterTitle = typeof flags.title === "string" && flags.title.trim() ? flags.title.trim() : undefined;
  if (!positional[0] || !Number.isInteger(chapter) || chapter < 1 || !textPath || !criticPath) {
    throw new CliError("INVALID_ARGS", "用法: commit-chapter <novel-dir> --chapter <N> --text <draft-path> --critic <critic-json> [--title <章名>] [--force-unconfirmed]");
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
  const draft = (await readFile(textPath, "utf8")).trim();
  const cleanProse = stripFrontmatter(draft);
  if (!cleanProse) throw new CliError("CHAPTER_EMPTY", "章节正文不能为空。");

  const criticRaw = await readFile(criticPath, "utf8");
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
    const overlap = chapterOverlapRatio(prevRaw, draft);
    if (overlap >= 0.6) {
      throw new CliError("CHAPTER_OVERLAP_EXCEEDED", `第 ${chapter} 章开头与上一章存在 ${Math.round(overlap * 100)}% 实质重叠，禁止提交。`, { overlap }, 2);
    }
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
  const nextLedger = mergeLedger(parseYaml(ledgerRaw), chapter, review.continuityDelta ?? {});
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
    warnings: warningList,
  };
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
  if (!positional[0]) throw new CliError("INVALID_ARGS", "用法: assemble-context <novel-dir> [--chapter N] [--role writer|critic] [--brief \"...\"] [--out <path>]");
  const result = await assembleChapterContext(path.resolve(positional[0]), {
    chapter: flags.chapter,
    role: flags.role,
    brief: flags.brief,
  });
  if (flags.out) {
    const outPath = path.resolve(String(flags.out));
    await atomicWrite(outPath, JSON.stringify(result, null, 2));
    return { ok: true, outPath, chapter: result.chapter, role: result.role, totalChars: result.totalChars };
  }
  return result;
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

async function cmdMarketScan(positional, flags) {
  if (!positional[0]) throw new CliError("INVALID_ARGS", "用法: market-scan <dir> [--platforms p1,p2] [--sources s1,s2] [--limit 30] [--timeout 15000] [--from-file <path>] [--html] [--in-place]");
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
    limit: flags.limit ? Number(flags.limit) : 30,
    timeoutMs: flags.timeout ? Number(flags.timeout) : 15_000,
    importedData,
  });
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
    itemCount: snapshot.items.length,
    succeededSources: snapshot.sources.filter((s) => s.status === "succeeded").length,
    failedSources: snapshot.sources.filter((s) => s.status === "failed").length,
    summaryCurrent,
    diffFromPrevious,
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
  if (!positional[0]) throw new CliError("INVALID_ARGS", "用法: market-context <dir> [--captured-at <iso>] [--preset full|balanced] [--platforms ...] [--sources ...] [--include-ids ...] [--exclude-ids ...] [--keyword ...] [--category ...] [--top <N>] [--in-place]");
  const paths = await resolveMarketPaths(path.resolve(positional[0]), { inPlace: Boolean(flags["in-place"]) });
  const snapshot = await getMarketSnapshot(paths.radarRoot, flags["captured-at"] ? String(flags["captured-at"]) : undefined);
  if (!snapshot) throw new CliError("MARKET_RADAR_SNAPSHOT_NOT_FOUND", "没有找到可用的市场快照，请先运行 market-scan。");
  const context = buildMarketContext(snapshot, {
    preset: flags.preset ? String(flags.preset) : "full",
    platforms: parseListFlag(flags.platforms),
    sources: parseListFlag(flags.sources),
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
  "sync-hashes": cmdSyncHashes,
  "sync-obsidian": cmdSyncObsidian,
  validate: cmdValidate,
  "check-overlap": cmdCheckOverlap,
  "check-style": cmdCheckStyle,
  "commit-chapter": cmdCommitChapter,
  "advance-volume": cmdAdvanceVolume,
  "set-phase": cmdSetPhase,
  "assemble-context": cmdAssembleContext,
  pref: cmdPref,
  "diagnose-tension": cmdDiagnoseTension,
  "verify-evidence": cmdVerifyEvidence,
  "split-reference": cmdSplitReference,
  "radar-score": cmdRadarScore,
  "adapt-proposal": cmdAdaptProposal,
  "approve-adaptation": cmdApproveAdaptation,
  stats: cmdStats,
  "export-txt": cmdExportTxt,
  "market-scan": cmdMarketScan,
  "market-status": cmdMarketStatus,
  "market-history": cmdMarketHistory,
  "market-context": cmdMarketContext,
  "market-save-summary": cmdMarketSaveSummary,
  "market-quickstart": cmdMarketQuickstart,
  "market-export-html": cmdMarketExportHtml,
};

async function main() {
  const [, , cmd, ...rest] = process.argv;
  const { positional, flags } = parseFlags(rest);
  const handler = COMMANDS[cmd];
  if (!handler) {
    throw new CliError("UNKNOWN_COMMAND", `未知命令：${cmd ?? "(空)"}。可用命令：${COMMAND_LIST}`);
  }
  const output = await handler(positional, flags);
  process.stdout.write(`${JSON.stringify(output, null, 2)}\n`);
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  main().catch((err) => {
    const code = err instanceof CliError || err instanceof MarketRadarError ? err.code : (err instanceof RangeError ? "INVALID_CAPTURED_AT" : "CLI_ERROR");
    const exitCode = err instanceof CliError || err instanceof MarketRadarError ? err.exitCode : 1;
    const payload = { ok: false, code, message: err?.message ?? String(err), ...(err?.details ? { details: err.details } : {}) };
    process.stderr.write(`${JSON.stringify(payload, null, 2)}\n`);
    process.exit(exitCode);
  });
}
