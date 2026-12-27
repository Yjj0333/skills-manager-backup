#!/usr/bin/env node
// Zero-dependency Market Radar CLI (ani-market-radar). Requires Node.js 20+.

import { readFile } from "node:fs/promises";
import { realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CliError, atomicWrite, parseFlags, parseJsonOrYaml, parseListFlag } from "./lib/common.mjs";
import {
  MarketRadarError,
  buildMarketContext,
  buildQuickStartSeeds,
  diffSnapshots,
  getMarketSnapshot,
  getMarketStatus,
  getMarketSummary,
  listMarketHistory,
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
import { parseYaml } from "./lib/simple-yaml.mjs";

const COMMAND_LIST = [
  "market-scan", "market-status", "market-history", "market-context",
  "market-save-summary", "market-quickstart", "market-export-html",
].join(", ");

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
