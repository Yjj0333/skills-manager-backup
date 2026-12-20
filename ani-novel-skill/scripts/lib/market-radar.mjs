// Zero-dependency public ranking radar (市场趋势 / 热门题材雷达) module.
// Strict boundary: collects public ranking metadata ONLY (rank, title, author,
// category, heatLabel, sourceUrl). Never fetches or stores chapters or prose.

import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, rename, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseYaml, stringifyYaml } from "./simple-yaml.mjs";

const SYNC_START = "<!-- ani-sync:start -->";
const SYNC_END = "<!-- ani-sync:end -->";
const USER_AGENT = "ANI-Novel-Skill/1.0 public-ranking-metadata-only";
const HYPE_WORDS = ["必火", "稳火", "爆款保证", "必爆", "稳赚"];
const DISCLAIMER_RE = /(?:不是|不代表|并非|不能视为|不构成)[^。；\n]{0,12}(?:成功)?保证|仅供参考/;

export const PLATFORM_LABELS = {
  fanqie: "番茄小说",
  qidian: "起点中文网",
  jinjiang: "晋江文学城",
};

export const MARKET_SOURCES = [
  { id: "fanqie-reading", platform: "fanqie", label: "番茄小说 · 阅读榜", sourceUrl: "https://fanqienovel.com/rank" },
  { id: "fanqie-new", platform: "fanqie", label: "番茄小说 · 新书榜", sourceUrl: "https://fanqienovel.com/rank/1_1" },
  { id: "qidian-new", platform: "qidian", label: "起点中文网 · 新书榜", sourceUrl: "https://m.qidian.com/rank/" },
  { id: "qidian-hot", platform: "qidian", label: "起点中文网 · 畅销榜", sourceUrl: "https://m.qidian.com/rank/hotsales/" },
  { id: "jinjiang-monthly", platform: "jinjiang", label: "晋江文学城 · 月度榜", sourceUrl: "https://m.jjwxc.net/rank/naturalmore/5" },
  { id: "jinjiang-new-author", platform: "jinjiang", label: "晋江文学城 · 新晋作者榜", sourceUrl: "https://m.jjwxc.net/rank/naturalmore/29" },
];

export class MarketRadarError extends Error {
  constructor(code, message, details = undefined, exitCode = 1) {
    super(message);
    this.code = code;
    this.details = details;
    this.exitCode = exitCode;
  }
}

export function plainText(html) {
  return String(html ?? "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&#x27;/gi, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function absoluteUrl(base, value) {
  try {
    return new URL(value, base).toString();
  } catch {
    return String(value ?? "");
  }
}

function makeItemId(sourceId, rank, key) {
  return createHash("sha256").update(`${sourceId}:${rank}:${key}`, "utf8").digest("hex").slice(0, 24);
}

function stripOptionalEmpty(item) {
  const out = {
    id: item.id,
    sourceId: item.sourceId,
    platform: item.platform,
    rank: item.rank,
    title: item.title,
  };
  if (item.author) out.author = item.author;
  if (item.category) out.category = item.category;
  if (item.heatLabel) out.heatLabel = item.heatLabel;
  if (item.sourceUrl) out.sourceUrl = item.sourceUrl;
  return out;
}

function dedupeBySourceUrl(items, limit) {
  const seen = new Set();
  const result = [];
  for (const item of items) {
    const key = item.sourceUrl || `${item.sourceId}:${item.rank}:${item.title}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(item);
    if (result.length >= limit) break;
  }
  return result;
}

export function hasPrivateUseCharacters(value) {
  return /[\uE000-\uF8FF]/u.test(String(value ?? ""));
}

export function parseQidianRanking(html, source, limit = 30) {
  const rankLabel = source.label.split("·").at(-1)?.trim() ?? source.label;
  const escapedLabel = rankLabel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(
    `<a[^>]+href="([^"]*\\/book\\/[^"?]+)[^"]*"[^>]*>[\\s\\S]*?<h2[^>]+title="${escapedLabel}第(\\d+)位"[^>]*>([\\s\\S]*?)<\\/h2>[\\s\\S]*?<p[^>]*class="[^"]*subTitle[^"]*"[^>]*>([\\s\\S]*?)<\\/p>[\\s\\S]*?<\\/a>`,
    "g",
  );
  const rows = [];
  for (const match of String(html ?? "").matchAll(re)) {
    const rank = Number(match[2]);
    const title = plainText(match[3] ?? "");
    if (!title || !Number.isInteger(rank) || rank <= 0) continue;
    const parts = plainText(match[4] ?? "").split("·").map((p) => p.trim()).filter(Boolean);
    const sourceUrl = absoluteUrl(source.sourceUrl, match[1] ?? "");
    rows.push(stripOptionalEmpty({
      id: makeItemId(source.id, rank, title),
      sourceId: source.id,
      platform: source.platform ?? "qidian",
      rank,
      title,
      author: parts[0] || undefined,
      category: parts[1] || undefined,
      heatLabel: parts[2] || undefined,
      sourceUrl,
    }));
  }
  return dedupeBySourceUrl(rows, limit);
}

export function parseJinjiangRanking(html, source, limit = 30) {
  const re = /<li[^>]*>\s*<a[^>]+href="((?:https?:)?\/\/[^"]*\/book2\/\d+|\/book2\/\d+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?<\/li>/g;
  const rows = [];
  let seq = 0;
  for (const match of String(html ?? "").matchAll(re)) {
    const title = plainText(match[2] ?? "");
    if (!title) continue;
    seq += 1;
    const sourceUrl = absoluteUrl(source.sourceUrl, match[1] ?? "");
    rows.push(stripOptionalEmpty({
      id: makeItemId(source.id, seq, title),
      sourceId: source.id,
      platform: source.platform ?? "jinjiang",
      rank: seq,
      title,
      sourceUrl,
    }));
  }
  return dedupeBySourceUrl(rows, limit);
}

export function parseFanqieRanking(html, source, limit = 30) {
  const blocks = String(html ?? "").match(/<div class="rank-book-item">[\s\S]*?(?=<div class="rank-book-item">|<\/main>|<footer|<\/body>|$)/g) ?? [];
  const rows = [];
  blocks.forEach((block, index) => {
    const titleMatch = block.match(/<div class="title">\s*<a href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/);
    if (!titleMatch) return;
    const title = plainText(titleMatch[2] ?? "");
    const author = plainText(block.match(/<div class="author">[\s\S]*?<span[^>]*>([\s\S]*?)<\/span>/)?.[1] ?? "");
    const footer = plainText(block.match(/<div class="book-item-footer">([\s\S]*?)<\/div>/)?.[1] ?? "");
    const rank = Number(block.match(/book-item-index"><h1>0?(\d+)<\/h1>/)?.[1] ?? index + 1);
    if (!title || !Number.isInteger(rank) || rank <= 0) return;
    const sourceUrl = absoluteUrl(source.sourceUrl, titleMatch[1] ?? "");
    const heatLabel = footer.match(/在读[^，。]*/)?.[0];
    rows.push(stripOptionalEmpty({
      id: makeItemId(source.id, rank, sourceUrl),
      sourceId: source.id,
      platform: source.platform ?? "fanqie",
      rank,
      title,
      author: author || undefined,
      heatLabel: heatLabel || undefined,
      sourceUrl,
    }));
  });
  return dedupeBySourceUrl(rows, limit);
}

export function parseFanqieDetail(html, item) {
  const title = plainText(String(html ?? "").match(/<h1[^>]*>([\s\S]*?)<\/h1>/)?.[1] ?? "");
  const author = plainText(String(html ?? "").match(/author-name-text[^>]*>([\s\S]*?)<\/a>/)?.[1] ?? "");
  if (!title || hasPrivateUseCharacters(title)) {
    throw new Error("作品详情页未提供可读书名");
  }
  return stripOptionalEmpty({
    ...item,
    title,
    author: author && !hasPrivateUseCharacters(author) ? author : undefined,
  });
}

export async function hydrateFanqieItems(items, fetcher = fetch, timeoutMs = 15_000) {
  const hydrated = [];
  for (let offset = 0; offset < items.length; offset += 4) {
    const batch = await Promise.all(
      items.slice(offset, offset + 4).map(async (item) => {
        if (![item.title, item.author].some(hasPrivateUseCharacters)) return item;
        try {
          const response = await fetcher(item.sourceUrl, {
            headers: { "user-agent": USER_AGENT },
            signal: AbortSignal.timeout(timeoutMs),
          });
          if (!response.ok) return null;
          return parseFanqieDetail(await response.text(), item);
        } catch {
          return null;
        }
      }),
    );
    hydrated.push(...batch.filter((item) => item !== null));
  }
  return hydrated;
}

function parseRankingByPlatform(html, source, limit) {
  if (source.platform === "fanqie") return parseFanqieRanking(html, source, limit);
  if (source.platform === "jinjiang") return parseJinjiangRanking(html, source, limit);
  return parseQidianRanking(html, source, limit);
}

async function readRankingPage(response, source) {
  if (source.platform !== "jinjiang") return response.text();
  return new TextDecoder("gb18030").decode(await response.arrayBuffer());
}

async function atomicWrite(filePath, content) {
  await mkdir(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${randomUUID()}.tmp`;
  try {
    await writeFile(tmp, content, { encoding: "utf8", flag: "wx" });
    await rename(tmp, filePath);
  } finally {
    await unlink(tmp).catch(() => undefined);
  }
}

async function readOptional(filePath) {
  try { return await readFile(filePath, "utf8"); }
  catch (err) { if (err?.code === "ENOENT") return null; throw err; }
}

function upsertSyncBlock(existing, defaultHeader, syncedBody) {
  const block = `${SYNC_START}\n${syncedBody.trimEnd()}\n${SYNC_END}`;
  if (existing === null) return `${defaultHeader.trimEnd()}\n\n${block}\n`;
  const startIdx = existing.indexOf(SYNC_START);
  const endIdx = existing.indexOf(SYNC_END);
  if (startIdx >= 0 && endIdx > startIdx) {
    return `${existing.slice(0, startIdx)}${block}${existing.slice(endIdx + SYNC_END.length)}`;
  }
  return `${existing.trimEnd()}\n\n${block}\n`;
}

export function validateCapturedAt(capturedAt) {
  const raw = String(capturedAt ?? "").trim();
  if (!raw || raw.includes("/") || raw.includes("\\") || raw.includes("..")) {
    throw new RangeError(`非法的采集时间戳：${raw}`);
  }
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(raw)) {
    throw new RangeError(`采集时间戳必须为 ISO 8601 UTC 格式：${raw}`);
  }
  const ms = Date.parse(raw);
  if (!Number.isFinite(ms)) {
    throw new RangeError(`无法解析的采集时间戳：${raw}`);
  }
  return new Date(ms).toISOString();
}

export function snapshotDirFor(radarRoot, capturedAt) {
  const iso = validateCapturedAt(capturedAt);
  return path.join(radarRoot, "history", iso.replaceAll(":", "-"));
}

async function existsDir(dirPath) {
  try {
    return (await stat(dirPath)).isDirectory();
  } catch (err) {
    if (err?.code === "ENOENT" || err?.code === "ENOTDIR") return false;
    throw err;
  }
}

async function resolveObsidianReportDir(baseDir) {
  for (const name of ["00_市场雷达", "市场雷达", "market-radar"]) {
    if (await existsDir(path.join(baseDir, name))) return path.join(baseDir, name);
  }
  return path.join(baseDir, "00_市场雷达");
}

export async function resolveMarketPaths(targetDir, options = {}) {
  const abs = path.resolve(targetDir);
  const inPlace = Boolean(options?.inPlace);
  const hasOwnObsidianState = await readOptional(path.join(abs, ".ani-novel/novel-state.yaml")) !== null;

  // 1. Multi-novel Obsidian vault: first-level novel folder inside a vault whose parent has .obsidian/
  //    Hoist market radar to the outermost vault root; keep per-book preferences in the novel folder if initialized.
  const parent = path.dirname(abs);
  if (!inPlace && parent !== abs && await existsDir(path.join(parent, ".obsidian"))) {
    return {
      mode: "obsidian-vault",
      vaultRoot: parent,
      novelRoot: abs,
      initializedNovel: hasOwnObsidianState,
      radarRoot: path.join(parent, ".ani-novel/market-radar"),
      reportDir: await resolveObsidianReportDir(parent),
      preferencesPath: hasOwnObsidianState
        ? path.join(abs, ".ani-novel/author-preferences.yaml")
        : path.join(parent, ".ani-novel/author-preferences.yaml"),
      snapshotMdName: "最新榜单快照.md",
      summaryMdName: "最新题材分析.md",
      htmlName: "热门题材雷达.html",
    };
  }

  // 2. Outermost Obsidian vault root (has .obsidian/)
  if (!inPlace && await existsDir(path.join(abs, ".obsidian"))) {
    return {
      mode: "obsidian-vault",
      vaultRoot: abs,
      initializedNovel: hasOwnObsidianState,
      radarRoot: path.join(abs, ".ani-novel/market-radar"),
      reportDir: await resolveObsidianReportDir(abs),
      preferencesPath: path.join(abs, ".ani-novel/author-preferences.yaml"),
      snapshotMdName: "最新榜单快照.md",
      summaryMdName: "最新题材分析.md",
      htmlName: "热门题材雷达.html",
    };
  }

  // 3. Standalone Obsidian-layout novel folder (no .obsidian/ in abs or parent)
  const hasObsidianNovelMarkers = hasOwnObsidianState
    || await existsDir(path.join(abs, "00_设定"))
    || await existsDir(path.join(abs, "04_资料与审查"));
  if (!inPlace && hasObsidianNovelMarkers) {
    return {
      mode: "obsidian",
      vaultRoot: abs,
      initializedNovel: hasOwnObsidianState,
      radarRoot: path.join(abs, ".ani-novel/market-radar"),
      reportDir: await resolveObsidianReportDir(abs),
      preferencesPath: path.join(abs, ".ani-novel/author-preferences.yaml"),
      snapshotMdName: "最新榜单快照.md",
      summaryMdName: "最新题材分析.md",
      htmlName: "热门题材雷达.html",
    };
  }
  if (await readOptional(path.join(abs, "novel-state.yaml")) !== null) {
    return {
      mode: "standard",
      initializedNovel: true,
      radarRoot: path.join(abs, "workspace/market-radar"),
      reportDir: path.join(abs, "workspace/market-radar"),
      preferencesPath: path.join(abs, "workspace/author-preferences.yaml"),
      snapshotMdName: "latest-snapshot.md",
      summaryMdName: "latest-summary.md",
      htmlName: "market-radar.html",
    };
  }
  if (!inPlace && path.basename(abs).toLowerCase() !== "market-radar") {
    const projectRadar = path.join(abs, "market-radar");
    return {
      mode: "project",
      initializedNovel: false,
      radarRoot: projectRadar,
      reportDir: projectRadar,
      preferencesPath: path.join(projectRadar, "author-preferences.yaml"),
      snapshotMdName: "latest-snapshot.md",
      summaryMdName: "latest-summary.md",
      htmlName: "market-radar.html",
    };
  }
  return {
    mode: "standalone",
    initializedNovel: false,
    radarRoot: abs,
    reportDir: abs,
    preferencesPath: path.join(abs, "author-preferences.yaml"),
    snapshotMdName: "latest-snapshot.md",
    summaryMdName: "latest-summary.md",
    htmlName: "market-radar.html",
  };
}

function selectSources({ platforms, sources } = {}) {
  const platformSet = platforms?.length ? new Set(platforms.map((p) => p.toLowerCase())) : null;
  const sourceSet = sources?.length && !sources.includes("all") ? new Set(sources) : null;
  const selected = MARKET_SOURCES.filter((src) => {
    if (platformSet && !platformSet.has(src.platform)) return false;
    if (sourceSet && !sourceSet.has(src.id)) return false;
    return true;
  });
  if (!selected.length) {
    throw new MarketRadarError("INVALID_SOURCE_FILTER", "未匹配到任何可用榜单源；可用平台：fanqie, qidian, jinjiang。");
  }
  return selected;
}

function defaultSourceForPlatform(platform) {
  return MARKET_SOURCES.find((s) => s.platform === platform) ?? MARKET_SOURCES[0];
}

export function normalizeImportedSnapshot(rawData, limit = 30) {
  if (!rawData || typeof rawData !== "object") {
    throw new MarketRadarError("INVALID_SNAPSHOT", "导入文件必须是 JSON/YAML 对象。");
  }
  const sourceById = new Map(MARKET_SOURCES.map((s) => [s.id, s]));
  const rawSources = Array.isArray(rawData.sources) ? rawData.sources : [];
  const rawItems = Array.isArray(rawData.items) ? rawData.items : [];
  if (!rawItems.length) {
    throw new MarketRadarError("INVALID_SNAPSHOT", "导入快照中未包含任何 items 记录。");
  }

  for (const s of rawSources) {
    if (s?.id && !sourceById.has(s.id)) {
      const platform = ["fanqie", "qidian", "jinjiang"].includes(s.platform) ? s.platform : "qidian";
      sourceById.set(s.id, {
        id: String(s.id),
        platform,
        label: String(s.label || `${PLATFORM_LABELS[platform]} · ${s.id}`),
        sourceUrl: typeof s.sourceUrl === "string" && /^https?:\/\//i.test(s.sourceUrl) ? s.sourceUrl : defaultSourceForPlatform(platform).sourceUrl,
      });
    }
  }

  const rankCounter = new Map();
  const normalizedItems = [];
  for (const [idx, raw] of rawItems.entries()) {
    const title = String(raw?.title ?? "").trim();
    if (!title) continue;
    const rawPlatform = ["fanqie", "qidian", "jinjiang"].includes(raw?.platform) ? raw.platform : null;
    const inferredSource = raw?.sourceId && sourceById.has(raw.sourceId)
      ? sourceById.get(raw.sourceId)
      : defaultSourceForPlatform(rawPlatform ?? "fanqie");
    const sourceId = raw?.sourceId ? String(raw.sourceId) : inferredSource.id;
    const platform = rawPlatform ?? inferredSource.platform;
    if (!sourceById.has(sourceId)) {
      sourceById.set(sourceId, {
        id: sourceId,
        platform,
        label: `${PLATFORM_LABELS[platform]} · ${sourceId}`,
        sourceUrl: inferredSource.sourceUrl,
      });
    }
    const nextRank = (rankCounter.get(sourceId) ?? 0) + 1;
    rankCounter.set(sourceId, nextRank);
    const rank = Number.isInteger(raw?.rank) && raw.rank > 0 ? raw.rank : nextRank;
    const sourceUrl = typeof raw?.sourceUrl === "string" && /^https?:\/\//i.test(raw.sourceUrl)
      ? raw.sourceUrl
      : sourceById.get(sourceId).sourceUrl;
    const author = raw?.author ? String(raw.author).trim() : undefined;
    const category = raw?.category ? String(raw.category).trim() : undefined;
    const heatLabel = raw?.heatLabel ? String(raw.heatLabel).trim() : undefined;
    normalizedItems.push(stripOptionalEmpty({
      id: typeof raw?.id === "string" && raw.id.trim() ? raw.id.trim() : makeItemId(sourceId, rank, title || String(idx)),
      sourceId,
      platform,
      rank,
      title: title.slice(0, 240),
      author: author ? author.slice(0, 120) : undefined,
      category: category ? category.slice(0, 120) : undefined,
      heatLabel: heatLabel ? heatLabel.slice(0, 120) : undefined,
      sourceUrl,
    }));
  }

  // Cap per source while preserving order
  const cappedBySource = new Map();
  const cappedItems = [];
  for (const item of normalizedItems) {
    const arr = cappedBySource.get(item.sourceId) ?? [];
    if (arr.length >= limit) continue;
    arr.push(item);
    cappedBySource.set(item.sourceId, arr);
    cappedItems.push(item);
  }
  if (!cappedItems.length) {
    throw new MarketRadarError("INVALID_SNAPSHOT", "导入快照中没有有效书名记录。");
  }

  const usedSourceIds = new Set([...rawSources.map((s) => s?.id).filter(Boolean), ...cappedItems.map((i) => i.sourceId)]);
  const sources = [...usedSourceIds].map((id) => {
    const meta = sourceById.get(id);
    const rawMeta = rawSources.find((s) => s?.id === id);
    const count = cappedItems.filter((i) => i.sourceId === id).length;
    const failed = rawMeta?.status === "failed" && count === 0;
    return {
      id: meta.id,
      platform: meta.platform,
      label: meta.label,
      sourceUrl: meta.sourceUrl,
      status: failed ? "failed" : "succeeded",
      itemCount: count,
      ...(failed && rawMeta?.error ? { error: String(rawMeta.error).slice(0, 500) } : {}),
    };
  });

  const capturedAt = (() => {
    if (rawData.capturedAt) {
      try { return validateCapturedAt(rawData.capturedAt); } catch { /* fallback below */ }
    }
    return new Date().toISOString();
  })();

  return {
    schemaVersion: 1,
    capturedAt,
    sources,
    items: cappedItems,
  };
}

export async function getMarketSnapshot(radarRoot, capturedAt = undefined) {
  const filePath = capturedAt
    ? path.join(snapshotDirFor(radarRoot, capturedAt), "snapshot.yaml")
    : path.join(radarRoot, "latest.yaml");
  const raw = await readOptional(filePath);
  if (raw !== null) {
    const parsed = parseYaml(raw);
    return parsed && typeof parsed === "object" ? parsed : undefined;
  }
  if (capturedAt) {
    const latest = await getMarketSnapshot(radarRoot);
    return latest?.capturedAt === validateCapturedAt(capturedAt) ? latest : undefined;
  }
  return undefined;
}

export async function getMarketSummary(radarRoot, capturedAt = undefined) {
  const filePath = capturedAt
    ? path.join(snapshotDirFor(radarRoot, capturedAt), "summary.yaml")
    : path.join(radarRoot, "genre-summary.yaml");
  const raw = await readOptional(filePath);
  if (raw !== null) {
    const parsed = parseYaml(raw);
    return parsed && typeof parsed === "object" ? parsed : undefined;
  }
  if (capturedAt) {
    const latest = await getMarketSummary(radarRoot);
    return latest?.snapshotCapturedAt === validateCapturedAt(capturedAt) ? latest : undefined;
  }
  return undefined;
}

export async function listMarketHistory(radarRoot) {
  const historyDir = path.join(radarRoot, "history");
  let entries = [];
  try { entries = await readdir(historyDir); }
  catch (err) { if (err?.code !== "ENOENT") throw err; }
  const snapshots = [];
  for (const entry of entries) {
    const raw = await readOptional(path.join(historyDir, entry, "snapshot.yaml"));
    if (raw === null) continue;
    const snap = parseYaml(raw);
    if (snap?.capturedAt && Array.isArray(snap.items)) snapshots.push(snap);
  }
  const latest = await getMarketSnapshot(radarRoot);
  if (latest?.capturedAt && !snapshots.some((s) => s.capturedAt === latest.capturedAt)) {
    snapshots.push(latest);
  }
  return snapshots
    .sort((a, b) => String(b.capturedAt).localeCompare(String(a.capturedAt)))
    .map((s) => ({
      capturedAt: s.capturedAt,
      itemCount: s.items.length,
      succeededSources: (s.sources ?? []).filter((src) => src.status === "succeeded").length,
      totalSources: (s.sources ?? []).length,
    }));
}

async function archiveLatest(radarRoot) {
  const latestSnap = await getMarketSnapshot(radarRoot);
  if (latestSnap?.capturedAt) {
    await atomicWrite(path.join(snapshotDirFor(radarRoot, latestSnap.capturedAt), "snapshot.yaml"), stringifyYaml(latestSnap));
  }
  const latestSummary = await getMarketSummary(radarRoot);
  if (latestSummary?.snapshotCapturedAt) {
    await atomicWrite(path.join(snapshotDirFor(radarRoot, latestSummary.snapshotCapturedAt), "summary.yaml"), stringifyYaml(latestSummary));
  }
}

export async function scanMarketRadar(radarRoot, options = {}) {
  const limit = Math.max(1, Math.min(30, Number(options.limit) || 30));
  const timeoutMs = Math.max(1000, Math.min(60_000, Number(options.timeoutMs) || 15_000));
  const fetcher = options.fetcher ?? fetch;

  let snapshot;
  if (options.importedData) {
    snapshot = normalizeImportedSnapshot(options.importedData, limit);
  } else {
    const chosenSources = selectSources({ platforms: options.platforms, sources: options.sources });
    const results = await Promise.all(
      chosenSources.map(async (source) => {
        try {
          const response = await fetcher(source.sourceUrl, {
            headers: { "user-agent": USER_AGENT },
            signal: AbortSignal.timeout(timeoutMs),
          });
          if (!response.ok) throw new Error(`榜单页面返回 HTTP ${response.status}`);
          const html = await readRankingPage(response, source);
          const parsed = parseRankingByPlatform(html, source, limit);
          const items = source.platform === "fanqie"
            ? await hydrateFanqieItems(parsed, fetcher, timeoutMs)
            : parsed;
          if (!items.length) throw new Error("页面结构变化或需要浏览器渲染，未识别到公开作品元数据");
          return { source: { ...source, status: "succeeded", itemCount: items.length }, items };
        } catch (err) {
          return {
            source: {
              ...source,
              status: "failed",
              itemCount: 0,
              error: err instanceof Error ? err.message.slice(0, 500) : "榜单采集失败",
            },
            items: [],
          };
        }
      }),
    );

    const previous = await getMarketSnapshot(radarRoot);
    const prevMs = previous?.capturedAt ? Date.parse(previous.capturedAt) : 0;
    const capturedAt = new Date(Math.max(Date.now(), prevMs ? prevMs + 1 : 0)).toISOString();
    snapshot = {
      schemaVersion: 1,
      capturedAt,
      sources: results.map((r) => r.source),
      items: results.flatMap((r) => r.items),
    };
  }

  // Ensure monotonic capturedAt when importing older/same-ms snapshots too
  const previous = await getMarketSnapshot(radarRoot);
  if (previous?.capturedAt && Date.parse(snapshot.capturedAt) <= Date.parse(previous.capturedAt)) {
    if (!options.preserveCapturedAt) {
      snapshot.capturedAt = new Date(Date.parse(previous.capturedAt) + 1).toISOString();
    }
  }

  await archiveLatest(radarRoot);
  await atomicWrite(path.join(snapshotDirFor(radarRoot, snapshot.capturedAt), "snapshot.yaml"), stringifyYaml(snapshot));
  await atomicWrite(path.join(radarRoot, "latest.yaml"), stringifyYaml(snapshot));
  return snapshot;
}

export function diffSnapshots(previous, current) {
  if (!previous || !Array.isArray(previous.items)) return null;
  const itemKey = (item) => `${item.sourceId}:${item.sourceUrl || item.title}`;
  const prevBySource = new Map();
  const currBySource = new Map();
  for (const item of previous.items) {
    const map = prevBySource.get(item.sourceId) ?? new Map();
    map.set(itemKey(item), item);
    prevBySource.set(item.sourceId, map);
  }
  for (const item of current.items ?? []) {
    const map = currBySource.get(item.sourceId) ?? new Map();
    map.set(itemKey(item), item);
    currBySource.set(item.sourceId, map);
  }
  const sourceIds = [...new Set([...prevBySource.keys(), ...currBySource.keys()])];
  const bySource = [];
  const newEntries = [];
  let totalAdded = 0;
  let totalRemoved = 0;
  for (const sourceId of sourceIds) {
    const prevMap = prevBySource.get(sourceId) ?? new Map();
    const currMap = currBySource.get(sourceId) ?? new Map();
    let addedCount = 0;
    let removedCount = 0;
    for (const [k, item] of currMap.entries()) {
      if (!prevMap.has(k)) {
        addedCount += 1;
        if (newEntries.length < 10) {
          newEntries.push({ sourceId, rank: item.rank, title: item.title });
        }
      }
    }
    for (const k of prevMap.keys()) {
      if (!currMap.has(k)) removedCount += 1;
    }
    totalAdded += addedCount;
    totalRemoved += removedCount;
    const label = (current.sources ?? []).find((s) => s.id === sourceId)?.label
      ?? (previous.sources ?? []).find((s) => s.id === sourceId)?.label
      ?? sourceId;
    bySource.push({ sourceId, label, addedCount, removedCount });
  }
  return {
    previousCapturedAt: previous.capturedAt ?? null,
    totalAdded,
    totalRemoved,
    bySource,
    newEntries,
  };
}

export async function getMarketStatus(paths) {
  const [latest, summary, history] = await Promise.all([
    getMarketSnapshot(paths.radarRoot),
    getMarketSummary(paths.radarRoot),
    listMarketHistory(paths.radarRoot),
  ]);
  return {
    mode: paths.mode,
    radarRoot: paths.radarRoot,
    reportDir: paths.reportDir,
    hasSnapshot: Boolean(latest),
    latestCapturedAt: latest?.capturedAt ?? null,
    itemCount: latest?.items?.length ?? 0,
    sources: latest?.sources ?? [],
    hasSummary: Boolean(summary),
    summaryCurrent: Boolean(summary && latest && summary.snapshotCapturedAt === latest.capturedAt),
    summaryGeneratedAt: summary?.generatedAt ?? null,
    summarySnapshotCapturedAt: summary?.snapshotCapturedAt ?? null,
    historyCount: history.length,
    reports: {
      snapshotMd: path.join(paths.reportDir, paths.snapshotMdName),
      summaryMd: path.join(paths.reportDir, paths.summaryMdName),
      html: path.join(paths.reportDir, paths.htmlName),
    },
  };
}

export async function saveMarketSummary(radarRoot, summary) {
  validateCapturedAt(summary.snapshotCapturedAt);
  await archiveLatest(radarRoot);
  await atomicWrite(path.join(snapshotDirFor(radarRoot, summary.snapshotCapturedAt), "summary.yaml"), stringifyYaml(summary));
  const latest = await getMarketSnapshot(radarRoot);
  if (!latest || latest.capturedAt === summary.snapshotCapturedAt) {
    await atomicWrite(path.join(radarRoot, "genre-summary.yaml"), stringifyYaml(summary));
  }
  return summary;
}

export function buildMarketContext(snapshot, options = {}) {
  if (!snapshot || !Array.isArray(snapshot.items) || !snapshot.items.length) {
    throw new MarketRadarError("MARKET_SNAPSHOT_EMPTY", "当前快照没有可用公开榜单数据，请先执行 market-scan。");
  }
  const availableSources = (snapshot.sources ?? []).filter((s) => s.status === "succeeded");
  const platformSet = options.platforms?.length ? new Set(options.platforms.map((p) => p.toLowerCase())) : null;
  const sourceFilter = options.sources?.length && !options.sources.includes("all") ? new Set(options.sources) : null;
  const includeIds = options.includeIds?.length ? new Set(options.includeIds) : null;
  const excludeIds = options.excludeIds?.length ? new Set(options.excludeIds) : new Set();
  const keywords = Array.isArray(options.keywords)
    ? options.keywords.map((k) => String(k).trim().toLocaleLowerCase("zh-CN")).filter(Boolean)
    : [];
  const categories = Array.isArray(options.categories)
    ? options.categories.map((c) => String(c).trim().toLocaleLowerCase("zh-CN")).filter(Boolean)
    : [];

  const matchingSources = availableSources.filter((src) => {
    if (platformSet && !platformSet.has(src.platform)) return false;
    if (sourceFilter && !sourceFilter.has(src.id)) return false;
    return true;
  });
  if (!matchingSources.length) {
    throw new MarketRadarError("INVALID_SOURCE_FILTER", "当前快照中没有符合筛选条件的可用榜单。");
  }

  const preset = String(options.preset || "full").toLowerCase();
  if (preset !== "full" && preset !== "balanced") {
    throw new MarketRadarError("INVALID_PRESET", `不支持的 preset：${preset}；可选值：full, balanced。`);
  }
  const hasExplicitTop = options.top !== undefined && options.top !== null && options.top !== "";
  const topPerSource = hasExplicitTop
    ? Math.max(1, Math.min(30, Number(options.top)))
    : (preset === "balanced" ? (matchingSources.length > 1 ? 10 : 30) : 30);
  const sourceMap = new Map(matchingSources.map((s) => [s.id, s]));

  const selectedItems = [];
  const bySource = [];
  for (const src of matchingSources) {
    const seen = new Set();
    const rows = [];
    for (const item of snapshot.items) {
      if (item.sourceId !== src.id) continue;
      const dedupeKey = item.sourceUrl || `${item.sourceId}:${item.rank}:${item.title}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      if (includeIds && !includeIds.has(item.id)) continue;
      if (excludeIds.has(item.id)) continue;
      if (categories.length) {
        const itemCat = String(item.category ?? "").toLocaleLowerCase("zh-CN");
        if (!categories.some((c) => itemCat.includes(c))) continue;
      }
      if (keywords.length) {
        const hay = [item.title, item.author, item.category, item.heatLabel]
          .filter(Boolean)
          .join(" ")
          .toLocaleLowerCase("zh-CN");
        if (!keywords.some((k) => hay.includes(k))) continue;
      }
      rows.push(stripOptionalEmpty({
        id: item.id,
        sourceId: item.sourceId,
        platform: item.platform ?? src.platform,
        rank: item.rank,
        title: item.title,
        author: item.author,
        category: item.category,
        heatLabel: item.heatLabel,
        sourceUrl: item.sourceUrl,
      }));
      if (rows.length >= topPerSource) break;
    }
    if (rows.length > 0) {
      bySource.push({
        sourceId: src.id,
        platform: src.platform,
        label: src.label,
        count: rows.length,
      });
      selectedItems.push(...rows);
    }
  }

  if (!selectedItems.length) {
    throw new MarketRadarError("MARKET_SELECTION_EMPTY", "筛选后没有任何入选作品，请放宽 --platforms / --sources / --include-ids / --exclude-ids 条件。");
  }

  return {
    snapshotCapturedAt: snapshot.capturedAt,
    preset,
    topPerSource,
    sourceIds: bySource.map((s) => s.sourceId),
    selectedItemIds: selectedItems.map((i) => i.id),
    selectedCount: selectedItems.length,
    totalAvailableCount: snapshot.items.filter((i) => sourceMap.has(i.sourceId)).length,
    bySource,
    items: selectedItems,
  };
}

function extractJsonObject(raw) {
  if (raw && typeof raw === "object" && !Array.isArray(raw)) return raw;
  const text = String(raw ?? "");
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const parsed = JSON.parse(text.slice(start, end + 1));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function compactNormalize(str) {
  return String(str ?? "").toLocaleLowerCase("zh-CN").replace(/[\s\p{P}\p{S}]+/gu, "");
}

export function validateAndNormalizeSummary(rawInput, snapshot, options = {}) {
  const obj = extractJsonObject(rawInput);
  if (!obj) {
    throw new MarketRadarError("INVALID_SUMMARY_JSON", "未能从输入中解析出合法 JSON 对象。");
  }
  if (!snapshot || !Array.isArray(snapshot.items)) {
    throw new MarketRadarError("MARKET_SNAPSHOT_EMPTY", "缺少对应的榜单快照，无法校验题材分析。");
  }

  const errors = [];
  const warnings = [];

  const overview = String(obj.overview ?? "").trim();
  if (overview.length < 20 || overview.length > 800) {
    errors.push("overview 长度必须为 20–800 字。");
  }
  if (overview && !DISCLAIMER_RE.test(overview)) {
    warnings.push("overview 未明确声明“不是成功保证 / 仅供参考”，建议补齐边界提示。");
  }

  const rawGenres = Array.isArray(obj.genres) ? obj.genres : [];
  if (rawGenres.length < 2 || rawGenres.length > 8) {
    errors.push(`genres 数量必须为 2–8 项（当前 ${rawGenres.length}）。`);
  }
  const genres = rawGenres.map((g, i) => {
    const name = String(g?.name ?? "").trim();
    const observation = String(g?.observation ?? "").trim();
    const evidence = Array.isArray(g?.evidence) ? g.evidence.map((e) => String(e ?? "").trim()).filter(Boolean) : [];
    if (name.length < 2 || name.length > 40) errors.push(`genres[${i}].name 长度必须为 2–40 字。`);
    if (observation.length < 8 || observation.length > 240) errors.push(`genres[${i}].observation 长度必须为 8–240 字。`);
    if (evidence.length < 1 || evidence.length > 5) errors.push(`genres[${i}].evidence 必须有 1–5 条证据。`);
    evidence.forEach((ev, j) => {
      if (ev.length < 1 || ev.length > 120) errors.push(`genres[${i}].evidence[${j}] 长度必须为 1–120 字。`);
    });
    return { name, observation, evidence };
  });

  const rawFeelCards = Array.isArray(obj.feelCards) ? obj.feelCards : [];
  if (rawFeelCards.length < 4 || rawFeelCards.length > 8) {
    errors.push(`feelCards 数量必须为 4–8 张（当前 ${rawFeelCards.length}）。`);
  }
  const seenCardIds = new Set();
  const feelCards = rawFeelCards.map((c, i) => {
    const id = String(c?.id ?? "").trim();
    const label = String(c?.label ?? "").trim();
    const prompt = String(c?.prompt ?? "").trim();
    const reason = String(c?.reason ?? "").trim();
    if (id.length < 1 || id.length > 80) errors.push(`feelCards[${i}].id 长度必须为 1–80 字符。`);
    if (seenCardIds.has(id)) errors.push(`feelCards[${i}].id 重复：${id}`);
    seenCardIds.add(id);
    if (label.length < 2 || label.length > 24) errors.push(`feelCards[${i}].label 长度必须为 2–24 字。`);
    if (prompt.length < 16 || prompt.length > 400) errors.push(`feelCards[${i}].prompt 长度必须为 16–400 字。`);
    if (reason.length < 8 || reason.length > 160) errors.push(`feelCards[${i}].reason 长度必须为 8–160 字。`);
    for (const word of HYPE_WORDS) {
      if (`${label} ${prompt} ${reason}`.includes(word)) {
        warnings.push(`feelCards[${i}]（${label}）含夸张承诺词“${word}”，建议改为中性信号表达。`);
        break;
      }
    }
    return { id, label, prompt, reason };
  });

  if (errors.length) {
    throw new MarketRadarError("INVALID_SUMMARY_SCHEMA", `题材分析未通过结构校验：${errors.join("；")}`, { errors });
  }

  const sourceIds = options.sourceIds?.length && !options.sourceIds.includes("all")
    ? [...new Set(options.sourceIds)]
    : (snapshot.sources ?? []).filter((s) => s.status === "succeeded").map((s) => s.id);
  const selectedIdSet = options.selectedIds?.length ? new Set(options.selectedIds) : null;
  const sourceIdSet = new Set(sourceIds);

  const groundItems = snapshot.items.filter((item) => {
    if (selectedIdSet) return selectedIdSet.has(item.id);
    return sourceIdSet.has(item.sourceId);
  });

  const strictEvidence = options.strictEvidence !== false;
  if (strictEvidence) {
    const sourceLabels = (snapshot.sources ?? [])
      .filter((s) => sourceIdSet.has(s.id))
      .map((s) => s.label);
    const corpusParts = [
      ...sourceLabels,
      ...groundItems.flatMap((i) => [i.title, i.author, i.category, i.heatLabel]),
    ].filter(Boolean);
    const rawHaystack = corpusParts.join("\n").toLocaleLowerCase("zh-CN");
    const compactHaystack = corpusParts.map(compactNormalize).join("\n");

    const ungrounded = [];
    for (const g of genres) {
      for (const ev of g.evidence) {
        const lowerEv = ev.toLocaleLowerCase("zh-CN");
        const compactEv = compactNormalize(ev);
        const found = rawHaystack.includes(lowerEv) || (compactEv.length >= 2 && compactHaystack.includes(compactEv));
        if (!found) {
          ungrounded.push({ genre: g.name, evidence: ev });
        }
      }
    }
    if (ungrounded.length) {
      throw new MarketRadarError(
        "MARKET_EVIDENCE_NOT_FOUND",
        `发现 ${ungrounded.length} 条未出现在所选榜单元数据中的证据：${ungrounded.map((u) => `「${u.genre}」→「${u.evidence}」`).join("、")}`,
        { ungrounded },
      );
    }
  }

  const summary = {
    schemaVersion: 1,
    snapshotCapturedAt: snapshot.capturedAt,
    sourceIds: sourceIds.length ? sourceIds : ["all"],
    selectedItemIds: selectedIdSet ? groundItems.map((i) => i.id) : groundItems.map((i) => i.id),
    selectedCount: groundItems.length,
    generatedAt: new Date().toISOString(),
    overview,
    genres,
    feelCards,
  };

  return { summary, warnings };
}

const AUTONOMOUS_INSTRUCTION = [
  "这是一次全自动开书授权。请先读取当前作品状态，在内部生成并比较候选方向，直接选择最适合中文网文连载的原创方案，不要向我展示候选或等待确认。",
  "随后一次性创建完整开书资产：作品蓝图/总纲、连续性账本、全书张力曲线和核心角色档案；全部通过校验后依次完成第 1—3 章（Writer → 独立 Critic 验收 → 原子提交）。",
  "不得模仿或复制榜单作品的专有名字、设定、情节组合或表达。除非任务失败或我主动停止，否则中途不要请求确认；完成第 3 章后立即停止，不要继续生成第 4 章，并切回 milestone 模式。",
].join("\n\n");

const GUIDED_INSTRUCTION = "请直接进入开书构思，给我三个差异明显的原创故事种子。每个种子都要包含一句话卖点、核心优势与限制、前三章兑现、连载循环和稳定回报。现在不要创建蓝图或正文，等我选择。";

export function buildQuickStartSeeds(summary) {
  const fromGenres = (summary.genres ?? []).map((genre) => ({
    id: `genre:${genre.name}`,
    kind: "genre",
    label: genre.name,
    guidedTitle: `未命名 · ${genre.name}`.slice(0, 80),
    guidedPrompt: [
      `我想以“${genre.name}”为主要题材快速开书。`,
      `市场题材观察：${genre.observation}`,
      `公开榜单信号：${genre.evidence.join("、")}。`,
      "这些信号只用于确认题材方向，不代表成功保证；不要模仿或复制榜单作品的专有名字、设定、情节组合或表达。",
      GUIDED_INSTRUCTION,
    ].join("\n\n"),
    autonomousPrompt: [
      `我想以“${genre.name}”为主要题材快速开书。`,
      `市场题材观察：${genre.observation}`,
      `公开榜单信号：${genre.evidence.join("、")}。`,
      "这些信号只用于确认题材方向，不代表成功保证；不要模仿或复制榜单作品的专有名字、设定、情节组合或表达。",
      AUTONOMOUS_INSTRUCTION,
    ].join("\n\n"),
  }));

  const fromFeelCards = (summary.feelCards ?? []).map((card) => ({
    id: `feel:${card.id}`,
    kind: "feel",
    label: card.label,
    guidedTitle: `未命名 · ${card.label}`.slice(0, 80),
    guidedPrompt: [
      card.prompt,
      `这次快速开书来自“${card.label}”感觉卡：${card.reason}`,
      "把它当作题材与阅读感觉信号，不要模仿或复制榜单作品的专有名字、设定、情节组合或表达。",
      GUIDED_INSTRUCTION,
    ].join("\n\n"),
    autonomousPrompt: [
      card.prompt,
      `这次快速开书来自“${card.label}”感觉卡：${card.reason}`,
      "把它当作题材与阅读感觉信号，不要模仿或复制榜单作品的专有名字、设定、情节组合或表达。",
      AUTONOMOUS_INSTRUCTION,
    ].join("\n\n"),
  }));

  return { genres: fromGenres, feelCards: fromFeelCards };
}

export function pickQuickStartSeed(summary, pick, mode = "guided") {
  if (mode !== "guided" && mode !== "autonomous_opening") {
    throw new MarketRadarError("INVALID_MODE", `mode 仅支持 guided 或 autonomous_opening（收到：${mode}）。`);
  }
  const all = [...buildQuickStartSeeds(summary).genres, ...buildQuickStartSeeds(summary).feelCards];
  if (!all.length) {
    throw new MarketRadarError("QUICKSTART_EMPTY", "当前题材分析中没有可用开书种子。");
  }
  const rawPick = String(pick ?? "").trim();
  if (!rawPick) {
    throw new MarketRadarError("QUICKSTART_PICK_NOT_FOUND", "请通过 --pick 指定题材/感觉卡 ID、名称或编号（1 起）。");
  }
  let chosen = all.find((s) => s.id === rawPick || s.label === rawPick || s.id === `feel:${rawPick}` || s.id === `genre:${rawPick}`);
  if (!chosen && /^\d+$/.test(rawPick)) {
    const idx = Number(rawPick);
    if (idx >= 1 && idx <= all.length) chosen = all[idx - 1];
  }
  if (!chosen) {
    const options = all.map((s, i) => `${i + 1}. ${s.label} (${s.id})`).join("；");
    throw new MarketRadarError("QUICKSTART_PICK_NOT_FOUND", `未找到对应的题材或感觉卡：${rawPick}。可选项：${options}`);
  }
  return {
    id: chosen.id,
    kind: chosen.kind,
    label: chosen.label,
    mode,
    title: chosen.guidedTitle,
    prompt: mode === "autonomous_opening" ? chosen.autonomousPrompt : chosen.guidedPrompt,
  };
}

export async function recordMarketPreference(paths, pickedSeed) {
  const existingRaw = await readOptional(paths.preferencesPath);
  const existing = existingRaw ? parseYaml(existingRaw) : null;
  const priorSignals = Array.isArray(existing?.signals) ? existing.signals : [];
  const nextSignal = {
    id: `market-${pickedSeed.mode}:${pickedSeed.id}`,
    kind: "choice",
    scope: "novel",
    value: pickedSeed.label,
    excerpt: pickedSeed.kind === "genre" ? "市场题材信号" : "市场阅读感觉卡",
    createdAt: new Date().toISOString(),
  };
  const signals = [...priorSignals, nextSignal].slice(-200);
  await atomicWrite(paths.preferencesPath, stringifyYaml({ signals }));
  return { preferencesPath: paths.preferencesPath, totalSignals: signals.length, recorded: nextSignal };
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function safeJsonForScript(value) {
  return JSON.stringify(value)
    .replaceAll("<", "\\u003c")
    .replaceAll(">", "\\u003e")
    .replaceAll("&", "\\u0026")
    .replaceAll("\u2028", "\\u2028")
    .replaceAll("\u2029", "\\u2029");
}

export function renderSnapshotMarkdown(snapshot, existing = null, isObsidian = false, diffFromPrevious = null) {
  const header = isObsidian
    ? "---\ntags: [市场雷达, 榜单快照]\n---\n\n# 热门题材雷达 · 最新榜单快照"
    : "# 热门题材雷达 · 最新榜单快照";
  const lines = [
    `- **采集时间**：\`${snapshot.capturedAt}\``,
    `- **数据边界**：仅书名、作者、分类、热度标签与排名（严禁抓取作品正文）`,
    `- **公开记录数**：${(snapshot.items ?? []).length} 条`,
  ];
  if (diffFromPrevious) {
    lines.push(`- **较上次快照变动**（\`${diffFromPrevious.previousCapturedAt ?? "上一版"}\`）：新上榜 ${diffFromPrevious.totalAdded} 本，下榜 ${diffFromPrevious.totalRemoved} 本`);
  }
  lines.push("");
  for (const src of snapshot.sources ?? []) {
    const plat = PLATFORM_LABELS[src.platform] ?? src.platform;
    lines.push(`## ${src.label}（${plat}）`);
    if (src.status === "failed") {
      lines.push("", `> 采集失败：${src.error ?? "未知原因"}`, "");
      continue;
    }
    const items = (snapshot.items ?? []).filter((i) => i.sourceId === src.id);
    lines.push("", `本次识别 ${items.length} 条公开上榜记录（最多 30 条）。`, "");
    for (const item of items) {
      const meta = [item.author || "作者未公开", item.category, item.heatLabel].filter(Boolean).join(" · ");
      const link = item.sourceUrl ? ` · [来源](${item.sourceUrl})` : "";
      lines.push(`- [x] #${item.rank} **${item.title}** — ${meta} \`id:${item.id}\`${link}`);
    }
    lines.push("");
  }
  return upsertSyncBlock(existing, header, lines.join("\n"));
}

export function renderSummaryMarkdown(snapshot, summary, seeds, existing = null, isObsidian = false) {
  const header = isObsidian
    ? "---\ntags: [市场雷达, 扫榜分析]\n---\n\n# 热门题材雷达 · 题材观察与开书方向"
    : "# 热门题材雷达 · 题材观察与开书方向";
  const sourceLabels = (summary.sourceIds ?? []).map((id) => (snapshot?.sources ?? []).find((s) => s.id === id)?.label ?? id);
  const lines = [
    `- **对应快照**：\`${summary.snapshotCapturedAt}\``,
    `- **生成时间**：\`${summary.generatedAt}\``,
    `- **分析范围**：${sourceLabels.join("、")}（共 ${summary.selectedCount ?? summary.selectedItemIds?.length ?? 0} 本）`,
    "",
    "## 本次观察",
    "",
    summary.overview,
    "",
    "## 题材信号",
    "",
  ];
  for (const g of summary.genres ?? []) {
    lines.push(`### ${g.name}`);
    lines.push(`- **观察**：${g.observation}`);
    lines.push(`- **证据**：${g.evidence.join(" · ")}`);
    lines.push("");
  }
  lines.push("## 阅读感觉卡", "");
  for (const c of summary.feelCards ?? []) {
    lines.push(`### ${c.label}（\`${c.id}\`）`);
    lines.push(`- **来源理由**：${c.reason}`);
    lines.push(`- **开书提示词**：${c.prompt}`);
    lines.push("");
  }
  lines.push("## 快速开书指令（已含原创声明）", "");
  for (const s of [...seeds.genres, ...seeds.feelCards]) {
    lines.push(`### ${s.kind === "genre" ? "题材" : "感觉卡"}：${s.label}`);
    lines.push("", "**引导开书（先给 3 个原创候选）**：", "```text", s.guidedPrompt, "```", "");
    lines.push("**全自动前三章开书**：", "```text", s.autonomousPrompt, "```", "");
  }
  return upsertSyncBlock(existing, header, lines.join("\n"));
}

export async function writeMarketReports(paths, snapshot, summary = null, diffFromPrevious = null) {
  const isObsidian = paths.mode === "obsidian" || paths.mode === "obsidian-vault";
  const snapPath = path.join(paths.reportDir, paths.snapshotMdName);
  const snapExisting = await readOptional(snapPath);
  await atomicWrite(snapPath, renderSnapshotMarkdown(snapshot, snapExisting, isObsidian, diffFromPrevious));
  const written = { snapshotMd: snapPath };

  if (summary) {
    const seeds = buildQuickStartSeeds(summary);
    const sumPath = path.join(paths.reportDir, paths.summaryMdName);
    const sumExisting = await readOptional(sumPath);
    await atomicWrite(sumPath, renderSummaryMarkdown(snapshot, summary, seeds, sumExisting, isObsidian));
    written.summaryMd = sumPath;
  }
  return written;
}

export function renderMarketRadarHtml(snapshot, summary = null) {
  const isCurrentSummary = Boolean(summary && summary.snapshotCapturedAt === snapshot.capturedAt);
  const isStaleSummary = Boolean(summary && !isCurrentSummary);
  const seeds = isCurrentSummary ? buildQuickStartSeeds(summary) : null;
  const succeededSources = (snapshot.sources ?? []).filter((s) => s.status === "succeeded");
  const failedSources = (snapshot.sources ?? []).filter((s) => s.status === "failed");
  const platforms = [...new Set((snapshot.sources ?? []).map((s) => s.platform))];
  const payload = {
    capturedAt: snapshot.capturedAt,
    sources: snapshot.sources ?? [],
    items: snapshot.items ?? [],
    summary: isCurrentSummary ? summary : null,
    seeds,
  };

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>热门题材雷达 · ${escapeHtml(snapshot.capturedAt)}</title>
<style>
  :root { color-scheme: light; --bg: #f8fafc; --card: #ffffff; --border: #e2e8f0; --text: #0f172a; --muted: #64748b; --accent: #0f172a; --accent-fg: #ffffff; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; background: var(--bg); color: var(--text); }
  .wrap { max-width: 1280px; margin: 0 auto; padding: 24px; }
  .top { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 16px; margin-bottom: 16px; }
  .top h1 { margin: 0; font-size: 22px; }
  .pills { display: flex; flex-wrap: wrap; gap: 8px; }
  .pill { border: 1px solid #cbd5e1; background: #fff; color: var(--text); padding: 7px 14px; border-radius: 999px; font-size: 13px; cursor: pointer; }
  .pill.active { background: var(--accent); color: var(--accent-fg); border-color: var(--accent); }
  .toolbar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; padding: 14px 0 18px; border-bottom: 1px solid var(--border); margin-bottom: 20px; }
  .toolbar-left { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; flex: 1; min-width: 260px; }
  .search-input { border: 1px solid #cbd5e1; border-radius: 999px; padding: 7px 14px; font-size: 13px; min-width: 220px; max-width: 320px; width: 100%; background: #fff; color: var(--text); }
  .toolbar-note { font-size: 14px; color: var(--muted); }
  .btn-primary { border: 0; background: var(--accent); color: var(--accent-fg); padding: 10px 18px; border-radius: 10px; font-size: 14px; font-weight: 600; cursor: pointer; }
  .btn-primary:disabled { opacity: .45; cursor: not-allowed; }
  .btn-ghost { border: 1px solid var(--border); background: #fff; color: var(--text); padding: 6px 10px; border-radius: 8px; font-size: 12px; cursor: pointer; }
  .boards { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(340px, 100%), 1fr)); gap: 20px; }
  .board { background: var(--card); border: 1px solid var(--border); border-radius: 14px; overflow: hidden; display: flex; flex-direction: column; }
  .board-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; padding: 16px 18px; border-bottom: 1px solid var(--border); }
  .board-head h2 { margin: 0 0 4px; font-size: 16px; }
  .board-head small { color: var(--muted); font-size: 12px; }
  .list { max-height: 520px; overflow-y: auto; }
  .row { display: grid; grid-template-columns: 24px 36px 1fr 24px; align-items: center; gap: 10px; padding: 11px 16px; border-bottom: 1px solid #f1f5f9; }
  .row:last-child { border-bottom: 0; }
  .row input[type="checkbox"] { width: 16px; height: 16px; accent-color: #0f172a; cursor: pointer; }
  .rank { color: var(--muted); font-size: 12px; font-variant-numeric: tabular-nums; }
  .title { font-size: 14px; font-weight: 600; line-height: 1.35; }
  .meta { font-size: 12px; color: var(--muted); margin-top: 2px; }
  .ext { color: var(--muted); text-decoration: none; font-size: 14px; text-align: center; }
  .ext:hover { color: var(--text); }
  .summary-card { background: #fff; border: 1px solid var(--border); border-radius: 14px; padding: 20px; margin-bottom: 24px; }
  .summary-card h2 { margin: 0 0 8px; font-size: 18px; }
  .summary-card p { margin: 0 0 14px; color: #334155; line-height: 1.6; }
  .insight-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 14px; margin-top: 12px; }
  .insight { border: 1px solid var(--border); border-radius: 12px; padding: 14px; display: flex; flex-direction: column; gap: 8px; }
  .insight h3 { margin: 0; font-size: 15px; }
  .insight p { margin: 0; font-size: 13px; color: #475569; line-height: 1.5; }
  .insight small { font-size: 12px; color: var(--muted); }
  .insight-actions { display: flex; gap: 8px; margin-top: auto; flex-wrap: wrap; }
  .toast { position: fixed; right: 20px; bottom: 20px; background: #0f172a; color: #fff; padding: 10px 14px; border-radius: 10px; font-size: 13px; display: none; z-index: 30; }
  .copy-modal-backdrop { position: fixed; inset: 0; background: rgba(15, 23, 42, .45); display: none; align-items: center; justify-content: center; padding: 16px; z-index: 40; }
  .copy-modal { background: #fff; border: 1px solid var(--border); border-radius: 14px; max-width: 680px; width: 100%; padding: 16px; display: flex; flex-direction: column; gap: 10px; box-shadow: 0 20px 40px rgba(15, 23, 42, .18); }
  .copy-modal-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; font-size: 14px; font-weight: 600; }
  .copy-modal textarea { width: 100%; min-height: 180px; border: 1px solid var(--border); border-radius: 10px; padding: 10px; font-family: inherit; font-size: 13px; line-height: 1.5; resize: vertical; color: var(--text); }
  .warn { margin: 12px 0; padding: 10px 14px; border-radius: 10px; background: #fff7ed; border: 1px solid #fed7aa; color: #9a3412; font-size: 13px; }
  .empty { text-align: center; padding: 48px 16px; color: var(--muted); }
</style>
</head>
<body>
<div class="wrap">
  <header class="top">
    <div>
      <h1>热门题材雷达</h1>
      <div style="font-size:12px;color:#64748b;margin-top:4px;">采集时间：${escapeHtml(snapshot.capturedAt)} · 仅书名、作者、分类、热度标签与排名</div>
    </div>
    <div class="pills" id="platformPills">
      ${platforms.map((p) => `<button type="button" class="pill active" data-platform="${escapeHtml(p)}">${escapeHtml(PLATFORM_LABELS[p] ?? p)}</button>`).join("")}
      <button type="button" class="pill" id="copyRescanBtn">↻ 复制重新扫榜指令</button>
    </div>
  </header>

  <section class="toolbar">
    <div class="toolbar-left">
      <input type="search" id="searchBox" class="search-input" placeholder="搜索书名 / 作者 / 分类" aria-label="搜索书名、作者或分类" />
      <button type="button" class="btn-ghost" id="selectAllVisibleBtn">全选当前</button>
      <button type="button" class="btn-ghost" id="clearAllVisibleBtn">清空已选</button>
      <div class="toolbar-note" id="selectionNote">已选 ${(snapshot.items ?? []).length} 本作品，可在各榜单右上角全选或逐本调整。</div>
    </div>
    <button type="button" class="btn-primary" id="copyAnalysisBtn">✦ 复制 AI 分析指令 (${(snapshot.items ?? []).length} 本)</button>
  </section>

  ${isStaleSummary ? `<div class="warn" id="staleSummaryBanner">榜单已更新，当前分析基于旧快照（${escapeHtml(summary.snapshotCapturedAt)}），请重新勾选并开始 AI 分析。</div>` : ""}
  ${failedSources.length ? `<div class="warn">部分榜单本次采集失败：${failedSources.map((s) => `${escapeHtml(s.label)}（${escapeHtml(s.error ?? "失败")}）`).join("；")}</div>` : ""}

  <section id="summarySection" ${isCurrentSummary ? "" : 'style="display:none"'}>
    ${isCurrentSummary ? `
    <div class="summary-card">
      <h2>题材观察与开书方向</h2>
      <p>${escapeHtml(summary.overview)}</p>
      <div style="font-size:12px;color:#64748b;margin-bottom:6px;">题材信号（${summary.genres.length} 个方向）</div>
      <div class="insight-grid">
        ${summary.genres.map((g, idx) => `
          <article class="insight">
            <h3>${escapeHtml(g.name)}</h3>
            <p>${escapeHtml(g.observation)}</p>
            <small>${escapeHtml(g.evidence.join(" · "))}</small>
            <div class="insight-actions">
              <button type="button" class="btn-ghost" data-seed-kind="genre" data-seed-idx="${idx}" data-seed-mode="guided">复制快速开书</button>
              <button type="button" class="btn-ghost" data-seed-kind="genre" data-seed-idx="${idx}" data-seed-mode="autonomous">复制全自动开书</button>
            </div>
          </article>
        `).join("")}
      </div>
      <div style="font-size:12px;color:#64748b;margin:18px 0 6px;">阅读感觉卡（${summary.feelCards.length} 张）</div>
      <div class="insight-grid">
        ${summary.feelCards.map((c, idx) => `
          <article class="insight">
            <h3>${escapeHtml(c.label)}</h3>
            <p>${escapeHtml(c.reason)}</p>
            <div class="insight-actions">
              <button type="button" class="btn-ghost" data-seed-kind="feel" data-seed-idx="${idx}" data-seed-mode="guided">复制快速开书</button>
              <button type="button" class="btn-ghost" data-seed-kind="feel" data-seed-idx="${idx}" data-seed-mode="autonomous">复制全自动开书</button>
            </div>
          </article>
        `).join("")}
      </div>
    </div>` : ""}
  </section>

  ${succeededSources.length ? `<main class="boards" id="boards"></main>` : `<div class="empty">当前快照暂无可用榜单数据。</div>`}
</div>
<div class="toast" id="toast">已复制到剪贴板</div>
<div class="copy-modal-backdrop" id="copyModalBackdrop">
  <div class="copy-modal" role="dialog" aria-modal="true" aria-label="手动复制指令">
    <div class="copy-modal-head">
      <span id="copyModalTitle">当前预览环境限制了自动剪贴板，请直接按 Ctrl+C 复制：</span>
      <button type="button" class="btn-ghost" id="copyModalCloseBtn">关闭</button>
    </div>
    <textarea id="copyModalText" readonly></textarea>
  </div>
</div>
<script>
const DATA = ${safeJsonForScript(payload)};
const PLATFORM_LABELS = ${safeJsonForScript(PLATFORM_LABELS)};
const activePlatforms = new Set(DATA.sources.map((s) => s.platform));
const selectedIds = new Set(DATA.items.map((i) => i.id));

function showToast(msg) {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.style.display = "block";
  clearTimeout(window.__aniToastTimer);
  window.__aniToastTimer = setTimeout(() => { el.style.display = "none"; }, 2200);
}

function openCopyFallback(text, msg) {
  const backdrop = document.getElementById("copyModalBackdrop");
  const ta = document.getElementById("copyModalText");
  const title = document.getElementById("copyModalTitle");
  if (!backdrop || !ta) return;
  if (title) title.textContent = (msg ? msg + " — " : "") + "请直接按 Ctrl+C 复制下方指令：";
  ta.value = text;
  backdrop.style.display = "flex";
  ta.focus();
  ta.select();
}

async function copyText(text, msg) {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      await navigator.clipboard.writeText(text);
      showToast(msg || "已复制到剪贴板");
      return;
    }
  } catch {}
  let copied = false;
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    copied = Boolean(document.execCommand && document.execCommand("copy"));
    ta.remove();
  } catch {
    copied = false;
  }
  if (copied) {
    showToast(msg || "已复制到剪贴板");
  } else {
    openCopyFallback(text, msg);
  }
}

function visibleSources() {
  return DATA.sources.filter((s) => s.status === "succeeded" && activePlatforms.has(s.platform));
}

function currentQuery() {
  const el = document.getElementById("searchBox");
  return el ? el.value.trim().toLocaleLowerCase("zh-CN") : "";
}

function matchesQuery(item, q) {
  if (!q) return true;
  const hay = [item.title, item.author, item.category, item.heatLabel].filter(Boolean).join(" ").toLocaleLowerCase("zh-CN");
  return hay.includes(q);
}

function visibleItemsForSource(srcId, q) {
  return DATA.items.filter((i) => i.sourceId === srcId && matchesQuery(i, q));
}

function updateSummaryBar() {
  const vis = new Set(visibleSources().map((s) => s.id));
  const q = currentQuery();
  const count = DATA.items.filter((i) => vis.has(i.sourceId) && matchesQuery(i, q) && selectedIds.has(i.id)).length;
  document.getElementById("selectionNote").textContent = "已选 " + count + " 本作品，可在各榜单右上角全选或逐本调整。";
  const btn = document.getElementById("copyAnalysisBtn");
  btn.textContent = "✦ 复制 AI 分析指令 (" + count + " 本)";
  btn.disabled = count === 0;
}

function renderBoards() {
  const container = document.getElementById("boards");
  if (!container) return;
  container.innerHTML = "";
  const q = currentQuery();
  for (const src of visibleSources()) {
    const items = visibleItemsForSource(src.id, q);
    const allSelected = items.length > 0 && items.every((i) => selectedIds.has(i.id));
    const card = document.createElement("section");
    card.className = "board";
    const head = document.createElement("div");
    head.className = "board-head";
    const info = document.createElement("div");
    const h2 = document.createElement("h2");
    h2.textContent = src.label;
    const sm = document.createElement("small");
    sm.textContent = q ? ("筛选命中 " + items.length + " 条公开上榜记录") : ("本次识别 " + items.length + " 条公开上榜记录（最多 30 条）");
    info.append(h2, sm);
    const toggleBtn = document.createElement("button");
    toggleBtn.type = "button";
    toggleBtn.className = "btn-ghost";
    toggleBtn.textContent = allSelected ? "取消全选" : "全选";
    toggleBtn.addEventListener("click", () => {
      for (const it of items) {
        if (allSelected) selectedIds.delete(it.id);
        else selectedIds.add(it.id);
      }
      renderBoards();
      updateSummaryBar();
    });
    head.append(info, toggleBtn);
    const list = document.createElement("div");
    list.className = "list";
    for (const item of items) {
      const row = document.createElement("label");
      row.className = "row";
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = selectedIds.has(item.id);
      cb.addEventListener("change", () => {
        if (cb.checked) selectedIds.add(item.id);
        else selectedIds.delete(item.id);
        updateSummaryBar();
        const stillAll = items.every((i) => selectedIds.has(i.id));
        toggleBtn.textContent = stillAll ? "取消全选" : "全选";
      });
      const rank = document.createElement("span");
      rank.className = "rank";
      rank.textContent = "#" + item.rank;
      const body = document.createElement("div");
      const t = document.createElement("div");
      t.className = "title";
      t.textContent = item.title;
      const meta = document.createElement("div");
      meta.className = "meta";
      meta.textContent = [item.author || "作者未公开", item.category, item.heatLabel].filter(Boolean).join(" · ");
      body.append(t, meta);
      const ext = document.createElement("a");
      ext.className = "ext";
      ext.href = item.sourceUrl || src.sourceUrl;
      ext.target = "_blank";
      ext.rel = "noreferrer";
      ext.title = "查看公开来源";
      ext.textContent = "↗";
      ext.addEventListener("click", (e) => e.stopPropagation());
      row.append(cb, rank, body, ext);
      list.appendChild(row);
    }
    card.append(head, list);
    container.appendChild(card);
  }
}

document.querySelectorAll("#platformPills .pill[data-platform]").forEach((pill) => {
  pill.addEventListener("click", () => {
    const p = pill.dataset.platform;
    if (activePlatforms.has(p)) {
      if (activePlatforms.size > 1) {
        activePlatforms.delete(p);
      } else {
        showToast("至少保留 1 个平台");
        return;
      }
    } else {
      activePlatforms.add(p);
    }
    pill.classList.toggle("active", activePlatforms.has(p));
    renderBoards();
    updateSummaryBar();
  });
});

document.getElementById("selectAllVisibleBtn").addEventListener("click", () => {
  const q = currentQuery();
  for (const src of visibleSources()) {
    for (const it of visibleItemsForSource(src.id, q)) selectedIds.add(it.id);
  }
  renderBoards();
  updateSummaryBar();
});

document.getElementById("clearAllVisibleBtn").addEventListener("click", () => {
  const q = currentQuery();
  for (const src of visibleSources()) {
    for (const it of visibleItemsForSource(src.id, q)) selectedIds.delete(it.id);
  }
  renderBoards();
  updateSummaryBar();
});

document.getElementById("copyModalCloseBtn").addEventListener("click", () => {
  document.getElementById("copyModalBackdrop").style.display = "none";
});

document.getElementById("copyModalBackdrop").addEventListener("click", (e) => {
  if (e.target === e.currentTarget) e.currentTarget.style.display = "none";
});

document.getElementById("searchBox").addEventListener("input", () => {
  renderBoards();
  updateSummaryBar();
});

document.getElementById("copyRescanBtn").addEventListener("click", () => {
  copyText("更新榜单：请执行 ani-novel-skill 的 market-scan，把最新公开榜单快照写入当前项目的市场雷达目录，并汇报各榜结果待我选择分析范围。", "已复制重新扫榜指令");
});

document.getElementById("copyAnalysisBtn").addEventListener("click", () => {
  const vis = new Set(visibleSources().map((s) => s.id));
  const q = currentQuery();
  const chosen = DATA.items.filter((i) => vis.has(i.sourceId) && matchesQuery(i, q) && selectedIds.has(i.id));
  const ids = chosen.map((i) => i.id).join(",");
  const text = [
    "请基于以下我勾选的 " + chosen.length + " 本公开榜单作品（快照 " + DATA.capturedAt + "），执行 ani-novel-skill 的扫榜分析（输出 overview、2–4 个 genres 与恰好 4 张 feelCards 的严格 JSON，并注明不是成功保证、绝不模仿榜单作品）：",
    "",
    ...chosen.map((i) => "- [" + (PLATFORM_LABELS[i.platform] || i.platform) + "] #" + i.rank + " 《" + i.title + "》 / " + [i.author || "作者未公开", i.category, i.heatLabel].filter(Boolean).join(" · ")),
    "",
    "CLI 复现筛选参数：--include-ids " + ids,
  ].join("\\n");
  copyText(text, "已复制 " + chosen.length + " 本作品的 AI 分析指令");
});

document.querySelectorAll("[data-seed-kind]").forEach((btn) => {
  btn.addEventListener("click", () => {
    if (!DATA.seeds) return;
    const list = btn.dataset.seedKind === "genre" ? DATA.seeds.genres : DATA.seeds.feelCards;
    const seed = list[Number(btn.dataset.seedIdx)];
    if (!seed) return;
    const prompt = btn.dataset.seedMode === "autonomous" ? seed.autonomousPrompt : seed.guidedPrompt;
    copyText(prompt, "已复制「" + seed.label + "」开书指令");
  });
});

renderBoards();
updateSummaryBar();
</script>
</body>
</html>
`;
}
