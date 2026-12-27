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

export const FANQIE_CHANNEL_LABELS = {
  male: "男频",
  female: "女频",
};

export const FANQIE_BOARD_LABELS = {
  new: "新书榜",
  reading: "阅读榜",
};

export const FANQIE_GOLDEN_READ_MIN = 50_000;
const BOOK_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const FANQIE_STATUS_LABELS = new Set(["连载中", "已完结", "完结", "停更", "断更"]);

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

export function parseReadCount(value) {
  const raw = String(value ?? "").replace(/,/g, "").trim();
  if (!raw) return undefined;
  const m = raw.match(/(\d+(?:\.\d+)?)\s*([万亿])?/);
  if (!m) return undefined;
  const num = Number(m[1]);
  if (!Number.isFinite(num) || num < 0) return undefined;
  const unit = m[2];
  if (unit === "亿") return Math.round(num * 100_000_000);
  if (unit === "万") return Math.round(num * 10_000);
  return Math.round(num);
}

export function parseWordCount(value) {
  return parseReadCount(value);
}

export function isGoldenTitle(title) {
  const len = Array.from(String(title ?? "").trim()).length;
  return len >= 13 && len <= 15;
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
  if (item.channel === "male" || item.channel === "female") out.channel = item.channel;
  if (item.boardType === "new" || item.boardType === "reading") out.boardType = item.boardType;
  if (item.status) out.status = item.status;
  if (item.wordCount) out.wordCount = item.wordCount;
  if (Number.isFinite(item.readCount) && item.readCount >= 0) out.readCount = Math.round(item.readCount);
  if (Array.isArray(item.tags)) {
    const cleanTags = [...new Set(item.tags.map((t) => String(t ?? "").trim()).filter((t) => t && !hasPrivateUseCharacters(t)))].slice(0, 8);
    if (cleanTags.length) out.tags = cleanTags;
  }
  if (item.heatLabel) out.heatLabel = item.heatLabel;
  if (item.sourceUrl) out.sourceUrl = item.sourceUrl;
  if (Number.isFinite(item.rankDelta)) out.rankDelta = Math.trunc(item.rankDelta);
  if (item.isNew === true) out.isNew = true;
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

export function discoverFanqieCategorySources(indexHtml, options = {}) {
  const channelFilter = String(options.channel ?? "all").toLowerCase();
  const boardFilter = String(options.boards ?? "all").toLowerCase();
  const catFilters = Array.isArray(options.categories)
    ? options.categories.map((c) => String(c ?? "").trim().toLocaleLowerCase("zh-CN")).filter(Boolean)
    : [];
  const seen = new Set();
  const discovered = [];
  for (const match of String(indexHtml ?? "").matchAll(/href="(\/rank\/([01])_([12])_(\d+))"[^>]*>([^<]+)</g)) {
    const [, href, genderCode, typeCode, categoryId, rawLabel] = match;
    const category = plainText(rawLabel ?? "");
    if (!category || seen.has(href)) continue;
    seen.add(href);
    const channel = genderCode === "0" ? "female" : "male";
    const boardType = typeCode === "1" ? "new" : "reading";
    if (channelFilter !== "all" && channel !== channelFilter) continue;
    if (boardFilter !== "all" && boardType !== boardFilter) continue;
    if (catFilters.length) {
      const catLower = category.toLocaleLowerCase("zh-CN");
      const matched = catFilters.some((f) => f === categoryId || catLower.includes(f));
      if (!matched) continue;
    }
    discovered.push({
      id: `fanqie-${genderCode}-${typeCode}-${categoryId}`,
      platform: "fanqie",
      channel,
      boardType,
      categoryId,
      category,
      label: `番茄${FANQIE_CHANNEL_LABELS[channel]}${FANQIE_BOARD_LABELS[boardType]} · ${category}`,
      sourceUrl: absoluteUrl("https://fanqienovel.com/rank", href),
    });
  }
  return discovered;
}

export function parseFanqieRanking(html, source, limit = 30) {
  const blocks = String(html ?? "").match(/<div class="rank-book-item">[\s\S]*?(?=<div class="rank-book-item">|<\/main>|<footer|<\/body>|$)/g) ?? [];
  const rows = [];
  blocks.forEach((block, index) => {
    const titleMatch = block.match(/<div class="title">\s*<a href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/);
    if (!titleMatch) return;
    const title = plainText(titleMatch[2] ?? "");
    const author = plainText(block.match(/<div class="author">[\s\S]*?<span[^>]*>([\s\S]*?)<\/span>/)?.[1] ?? "");
    const rank = Number(block.match(/book-item-index"><h1>0?(\d+)<\/h1>/)?.[1] ?? index + 1);
    if (!title || !Number.isInteger(rank) || rank <= 0) return;
    const sourceUrl = absoluteUrl(source.sourceUrl, titleMatch[1] ?? "");
    const countText = plainText(block.match(/book-item-count[^>]*>([\s\S]*?)<\/span>/)?.[1] ?? "");
    const statusText = plainText(block.match(/book-item-footer-status[^>]*>([\s\S]*?)<\/span>/)?.[1] ?? "");
    const footerStart = block.indexOf('class="book-item-footer"');
    const footerFallback = footerStart >= 0 ? plainText(block.slice(footerStart)) : "";
    const heatLabel = (countText || footerFallback).match(/在读[：:]?\s*[\d.]+\s*[万亿]?|在读[^，。\s]*/)?.[0]?.replace(/\s+/g, "");
    const readCount = heatLabel ? parseReadCount(heatLabel) : undefined;
    const statusMatch = (statusText || footerFallback).match(/连载中|已完结|完结/);
    rows.push(stripOptionalEmpty({
      id: makeItemId(source.id, rank, sourceUrl),
      sourceId: source.id,
      platform: source.platform ?? "fanqie",
      rank,
      title,
      author: author || undefined,
      category: source.category || undefined,
      channel: source.channel || undefined,
      boardType: source.boardType || undefined,
      status: statusMatch ? (statusMatch[0] === "完结" ? "已完结" : statusMatch[0]) : undefined,
      readCount,
      heatLabel: heatLabel || undefined,
      sourceUrl,
    }));
  });
  return dedupeBySourceUrl(rows, limit);
}

export function parseFanqieDetail(html, item) {
  const source = String(html ?? "");
  if (source.includes("rank-book-item")) {
    throw new Error("响应为榜单页而非作品详情页");
  }
  const title = plainText(source.match(/<h1[^>]*>([\s\S]*?)<\/h1>/)?.[1] ?? "");
  const authorMatch = source.match(/<(?:a|span)[^>]*class="[^"]*author-name-text[^"]*"[^>]*>([\s\S]*?)<\/(?:a|span)>/);
  const authorFallback = authorMatch ? authorMatch[1] : (source.match(/author-name-text[^>]*>([^<]+)<\/(?:a|span)>/)?.[1] ?? "");
  const author = plainText(authorFallback);
  if (!title || hasPrivateUseCharacters(title) || /^\d{1,3}$/.test(title)) {
    throw new Error("作品详情页未提供可读书名");
  }
  const yellowLabels = [...source.matchAll(/<span[^>]*class="[^"]*info-label-yellow[^"]*"[^>]*>([\s\S]*?)<\/span>/g)]
    .map((m) => plainText(m[1] ?? ""))
    .filter((t) => t && !hasPrivateUseCharacters(t));
  const greyLabels = [...source.matchAll(/<span[^>]*class="[^"]*info-label-grey[^"]*"[^>]*>([\s\S]*?)<\/span>/g)]
    .map((m) => plainText(m[1] ?? ""))
    .filter((t) => t && !hasPrivateUseCharacters(t));
  const allLabels = [...yellowLabels, ...greyLabels];
  const statusLabel = allLabels.find((l) => FANQIE_STATUS_LABELS.has(l));
  const wordRaw = plainText(source.match(/<div[^>]*class="[^"]*info-count-word[^"]*"[^>]*>([\s\S]*?)<\/div>/)?.[1] ?? "");
  const categoryFromDetail = yellowLabels.find((l) => !FANQIE_STATUS_LABELS.has(l));
  const resolvedCategory = item.category || categoryFromDetail || undefined;
  const tags = [...new Set(greyLabels.filter((l) => !FANQIE_STATUS_LABELS.has(l) && l !== resolvedCategory))].slice(0, 8);
  return stripOptionalEmpty({
    ...item,
    title,
    author: author && !hasPrivateUseCharacters(author) ? author : (item.author && !hasPrivateUseCharacters(item.author) ? item.author : undefined),
    category: resolvedCategory,
    status: statusLabel || item.status || undefined,
    wordCount: wordRaw && !hasPrivateUseCharacters(wordRaw) ? wordRaw.replace(/\s+/g, "") : (item.wordCount || undefined),
    tags: tags.length ? tags : item.tags,
  });
}

async function loadBookCache(radarRoot) {
  if (!radarRoot) return {};
  const raw = await readOptional(path.join(radarRoot, "book-cache.json"));
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

async function saveBookCache(radarRoot, cache) {
  if (!radarRoot) return;
  const entries = Object.entries(cache).slice(-2500);
  await atomicWrite(path.join(radarRoot, "book-cache.json"), JSON.stringify(Object.fromEntries(entries)));
}

function applyCachedMeta(item, entry) {
  return stripOptionalEmpty({
    ...item,
    title: entry.title && !hasPrivateUseCharacters(entry.title) ? entry.title : item.title,
    author: entry.author && !hasPrivateUseCharacters(entry.author) ? entry.author : item.author,
    category: item.category || entry.category || undefined,
    status: item.status || entry.status || undefined,
    wordCount: entry.wordCount || item.wordCount || undefined,
    tags: Array.isArray(entry.tags) && entry.tags.length ? entry.tags : item.tags,
  });
}

export async function hydrateFanqieItems(items, fetcher = fetch, timeoutMs = 15_000, options = {}) {
  const concurrency = Math.max(1, Math.min(12, Number(options.concurrency) || 4));
  const delayMs = Math.max(0, Number(options.delayMs) || 0);
  const cache = options.cache && typeof options.cache === "object" ? options.cache : null;
  const inFlight = options.inFlight instanceof Map ? options.inFlight : new Map();
  const refreshCache = Boolean(options.refreshCache);
  const now = Date.now();
  const results = new Array(items.length).fill(null);

  const fetchMeta = (item) => {
    const key = item.sourceUrl;
    if (!key) return Promise.resolve(null);
    if (inFlight.has(key)) return inFlight.get(key);
    const p = (async () => {
      try {
        const response = await fetcher(key, {
          headers: { "user-agent": USER_AGENT },
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (!response.ok) return null;
        const detail = parseFanqieDetail(await response.text(), item);
        const meta = {
          title: detail.title,
          author: detail.author,
          category: detail.category,
          status: detail.status,
          wordCount: detail.wordCount,
          tags: detail.tags,
          cachedAt: now,
        };
        if (cache) cache[key] = meta;
        return meta;
      } catch {
        return null;
      }
    })();
    inFlight.set(key, p);
    return p;
  };

  for (let offset = 0; offset < items.length; offset += concurrency) {
    const slice = items.slice(offset, offset + concurrency);
    await Promise.all(
      slice.map(async (item, localIdx) => {
        const idx = offset + localIdx;
        const needsPuaFix = [item.title, item.author].some(hasPrivateUseCharacters);
        const cached = !refreshCache && cache && item.sourceUrl ? cache[item.sourceUrl] : null;
        const cacheFresh = Boolean(cached && Number.isFinite(cached.cachedAt) && (now - cached.cachedAt) < BOOK_CACHE_TTL_MS);
        if (cacheFresh && !hasPrivateUseCharacters(cached.title)) {
          results[idx] = applyCachedMeta(item, cached);
          return;
        }
        const meta = await fetchMeta(item);
        if (meta) {
          results[idx] = applyCachedMeta(item, meta);
          return;
        }
        // Only drop items whose title is still unreadable PUA after detail hydration fails.
        results[idx] = needsPuaFix && hasPrivateUseCharacters(item.title) ? null : item;
      }),
    );
    if (delayMs > 0 && offset + concurrency < items.length) {
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
  return results.filter((item) => item !== null);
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
    const channel = raw?.channel === "male" || raw?.channel === "female" ? raw.channel : sourceById.get(sourceId)?.channel;
    const boardType = raw?.boardType === "new" || raw?.boardType === "reading" ? raw.boardType : sourceById.get(sourceId)?.boardType;
    const status = raw?.status ? String(raw.status).trim() : undefined;
    const wordCount = raw?.wordCount ? String(raw.wordCount).trim() : undefined;
    const heatLabel = raw?.heatLabel ? String(raw.heatLabel).trim() : undefined;
    const readCount = Number.isFinite(raw?.readCount) ? Number(raw.readCount) : (heatLabel ? parseReadCount(heatLabel) : undefined);
    const tags = Array.isArray(raw?.tags) ? raw.tags.map((t) => String(t ?? "").trim()).filter(Boolean) : undefined;
    normalizedItems.push(stripOptionalEmpty({
      id: typeof raw?.id === "string" && raw.id.trim() ? raw.id.trim() : makeItemId(sourceId, rank, title || String(idx)),
      sourceId,
      platform,
      rank,
      title: title.slice(0, 240),
      author: author ? author.slice(0, 120) : undefined,
      category: category ? category.slice(0, 120) : undefined,
      channel,
      boardType,
      status: status ? status.slice(0, 40) : undefined,
      wordCount: wordCount ? wordCount.slice(0, 40) : undefined,
      readCount,
      tags,
      heatLabel: heatLabel ? heatLabel.slice(0, 120) : undefined,
      sourceUrl,
      rankDelta: Number.isFinite(raw?.rankDelta) ? Number(raw.rankDelta) : undefined,
      isNew: raw?.isNew === true ? true : undefined,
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
  const usingLiveFetch = !options.fetcher;
  const concurrency = Math.max(1, Math.min(12, Number(options.concurrency) || 4));
  const delayMs = options.delayMs !== undefined ? Math.max(0, Number(options.delayMs) || 0) : (usingLiveFetch ? 120 : 0);
  const fanqieScope = String(options.fanqieScope ?? "full").toLowerCase();
  const fanqieChannel = String(options.fanqieChannel ?? "all").toLowerCase();
  const fanqieBoards = String(options.fanqieBoards ?? "all").toLowerCase();
  const fanqieCategories = Array.isArray(options.fanqieCategories) ? options.fanqieCategories : [];
  const refreshCache = Boolean(options.refreshCache);
  const fetcher = options.fetcher ?? fetch;

  let snapshot;
  if (options.importedData) {
    snapshot = normalizeImportedSnapshot(options.importedData, limit);
  } else {
    const baseSources = selectSources({ platforms: options.platforms, sources: options.sources });
    const explicitSources = Boolean(options.sources?.length && !options.sources.includes("all"));
    const includesFanqie = baseSources.some((s) => s.platform === "fanqie");
    const shouldExpandFanqie = includesFanqie && fanqieScope !== "quick" && !explicitSources;

    let finalSources = baseSources;
    const preFetchedHtml = new Map();
    if (shouldExpandFanqie) {
      try {
        const indexUrl = "https://fanqienovel.com/rank";
        const idxResp = await fetcher(indexUrl, {
          headers: { "user-agent": USER_AGENT },
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (idxResp.ok) {
          const idxHtml = await idxResp.text();
          const discovered = discoverFanqieCategorySources(idxHtml, {
            channel: fanqieChannel,
            boards: fanqieBoards,
            categories: fanqieCategories,
          });
          if (discovered.length > 0) {
            finalSources = [
              ...discovered,
              ...baseSources.filter((s) => s.platform !== "fanqie"),
            ];
          } else {
            preFetchedHtml.set(indexUrl, idxHtml);
          }
        }
      } catch {
        // Fallback to legacy baseSources if discovery fails.
      }
    }

    const bookCache = includesFanqie ? await loadBookCache(radarRoot) : null;
    const inFlight = new Map();
    const results = new Array(finalSources.length);
    for (let offset = 0; offset < finalSources.length; offset += concurrency) {
      const batch = finalSources.slice(offset, offset + concurrency);
      await Promise.all(batch.map(async (source, localIdx) => {
        const idx = offset + localIdx;
        try {
          let html;
          if (preFetchedHtml.has(source.sourceUrl)) {
            html = preFetchedHtml.get(source.sourceUrl);
          } else {
            const response = await fetcher(source.sourceUrl, {
              headers: { "user-agent": USER_AGENT },
              signal: AbortSignal.timeout(timeoutMs),
            });
            if (!response.ok) throw new Error(`榜单页面返回 HTTP ${response.status}`);
            html = await readRankingPage(response, source);
          }
          const parsed = parseRankingByPlatform(html, source, limit);
          const items = source.platform === "fanqie"
            ? await hydrateFanqieItems(parsed, fetcher, timeoutMs, { concurrency, delayMs, cache: bookCache, inFlight, refreshCache })
            : parsed;
          if (!items.length) throw new Error("页面结构变化或需要浏览器渲染，未识别到公开作品元数据");
          const droppedPuaCount = source.platform === "fanqie" ? Math.max(0, parsed.length - items.length) : 0;
          results[idx] = { source: { ...source, status: "succeeded", itemCount: items.length, ...(droppedPuaCount ? { droppedPuaCount } : {}) }, items };
        } catch (err) {
          results[idx] = {
            source: {
              ...source,
              status: "failed",
              itemCount: 0,
              error: err instanceof Error ? err.message.slice(0, 500) : "榜单采集失败",
            },
            items: [],
          };
        }
      }));
      if (delayMs > 0 && offset + concurrency < finalSources.length) {
        await new Promise((r) => setTimeout(r, delayMs));
      }
    }
    if (bookCache && Object.keys(bookCache).length > 0) {
      await saveBookCache(radarRoot, bookCache);
    }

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
  if (snapshot.items.length === 0 && previous?.items?.length > 0) {
    const firstErr = snapshot.sources.find((s) => s.error)?.error ?? "全部榜单采集失败";
    throw new MarketRadarError(
      "MARKET_SCAN_ALL_FAILED",
      `本次全部榜单采集均失败（${firstErr}），已保留旧快照（${previous.capturedAt}，${previous.items.length} 条），未覆盖。`,
      { sources: snapshot.sources },
    );
  }
  if (previous?.capturedAt && Date.parse(snapshot.capturedAt) <= Date.parse(previous.capturedAt)) {
    if (!options.preserveCapturedAt) {
      snapshot.capturedAt = new Date(Date.parse(previous.capturedAt) + 1).toISOString();
    }
  }
  if (previous) {
    stampRankChanges(previous, snapshot);
  }

  await archiveLatest(radarRoot);
  await atomicWrite(path.join(snapshotDirFor(radarRoot, snapshot.capturedAt), "snapshot.yaml"), stringifyYaml(snapshot));
  await atomicWrite(path.join(radarRoot, "latest.yaml"), stringifyYaml(snapshot));
  return snapshot;
}

function stampRankChanges(previous, current) {
  if (!previous || !Array.isArray(previous.items)) return;
  const itemKey = (item) => `${item.sourceId}:${item.sourceUrl || item.title}`;
  const prevBySource = new Map();
  for (const item of previous.items) {
    let map = prevBySource.get(item.sourceId);
    if (!map) {
      map = new Map();
      prevBySource.set(item.sourceId, map);
    }
    map.set(itemKey(item), item);
  }
  for (const item of current.items ?? []) {
    const prevMap = prevBySource.get(item.sourceId);
    if (!prevMap) continue; // Do not mark everything as new when expanding scan scope.
    const prev = prevMap.get(itemKey(item));
    if (!prev) {
      item.isNew = true;
    } else if (Number.isInteger(prev.rank) && Number.isInteger(item.rank)) {
      const delta = prev.rank - item.rank;
      if (delta !== 0) item.rankDelta = delta;
    }
  }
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
  const risingEntries = [];
  let totalAdded = 0;
  let totalRemoved = 0;
  for (const sourceId of sourceIds) {
    const prevMap = prevBySource.get(sourceId) ?? new Map();
    const currMap = currBySource.get(sourceId) ?? new Map();
    let addedCount = 0;
    let removedCount = 0;
    for (const [k, item] of currMap.entries()) {
      const prev = prevMap.get(k);
      if (!prev) {
        addedCount += 1;
        if (newEntries.length < 15) {
          newEntries.push({ sourceId, rank: item.rank, title: item.title, category: item.category });
        }
      } else if (Number.isInteger(prev.rank) && Number.isInteger(item.rank) && prev.rank > item.rank) {
        risingEntries.push({
          sourceId,
          rank: item.rank,
          prevRank: prev.rank,
          delta: prev.rank - item.rank,
          title: item.title,
          category: item.category,
        });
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
  risingEntries.sort((a, b) => b.delta - a.delta);
  return {
    previousCapturedAt: previous.capturedAt ?? null,
    totalAdded,
    totalRemoved,
    bySource,
    newEntries,
    risingEntries: risingEntries.slice(0, 10),
  };
}

export function summarizeMarketTrends(snapshot, historyCount = 1) {
  if (!snapshot || !Array.isArray(snapshot.items)) return null;
  const uniqueMap = new Map();
  const categories = new Map();
  const tags = new Map();
  const byChannel = { male: 0, female: 0, unspecified: 0 };
  let newCount = 0;
  let risingCount = 0;

  for (const item of snapshot.items) {
    const key = item.sourceUrl || `${item.platform}:${item.title}`;
    const existing = uniqueMap.get(key);
    if (!existing || (item.readCount ?? -1) > (existing.readCount ?? -1)) {
      uniqueMap.set(key, item);
    }
    if (item.isNew) newCount += 1;
    if ((item.rankDelta ?? 0) > 0) risingCount += 1;

    if (item.category) {
      const catKey = `${item.channel ?? "all"}:${item.category}`;
      const catEntry = categories.get(catKey) ?? {
        category: item.category,
        channel: item.channel ?? null,
        bookCount: 0,
        goldenReadCount: 0,
        newCount: 0,
        risingCount: 0,
        totalReadCount: 0,
        maxReadCount: 0,
      };
      catEntry.bookCount += 1;
      if ((item.readCount ?? 0) >= FANQIE_GOLDEN_READ_MIN) catEntry.goldenReadCount += 1;
      if (item.isNew) catEntry.newCount += 1;
      if ((item.rankDelta ?? 0) > 0) catEntry.risingCount += 1;
      if (Number.isFinite(item.readCount)) {
        catEntry.totalReadCount += item.readCount;
        if (item.readCount > catEntry.maxReadCount) catEntry.maxReadCount = item.readCount;
      }
      categories.set(catKey, catEntry);
    }
  }

  let goldenReadCount = 0;
  let goldenTitleCount = 0;
  for (const item of uniqueMap.values()) {
    if (item.channel === "male") byChannel.male += 1;
    else if (item.channel === "female") byChannel.female += 1;
    else byChannel.unspecified += 1;
    if ((item.readCount ?? 0) >= FANQIE_GOLDEN_READ_MIN) goldenReadCount += 1;
    if (isGoldenTitle(item.title)) goldenTitleCount += 1;
    for (const tag of item.tags ?? []) {
      tags.set(tag, (tags.get(tag) ?? 0) + 1);
    }
  }

  const uniqueCount = uniqueMap.size;
  const topCategories = [...categories.values()]
    .sort((a, b) => (b.goldenReadCount - a.goldenReadCount) || (b.newCount + b.risingCount - a.newCount - a.risingCount) || (b.maxReadCount - a.maxReadCount))
    .slice(0, 10);
  const hotTags = [...tags.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "zh-CN"))
    .slice(0, 20)
    .map(([tag, count]) => ({ tag, count }));
  const topByReadCount = [...uniqueMap.values()]
    .filter((i) => Number.isFinite(i.readCount) && i.readCount > 0)
    .sort((a, b) => b.readCount - a.readCount)
    .slice(0, 10)
    .map((i) => ({
      id: i.id,
      title: i.title,
      author: i.author,
      category: i.category,
      channel: i.channel,
      heatLabel: i.heatLabel,
      readCount: i.readCount,
    }));

  return {
    snapshotCount: historyCount,
    totalItems: snapshot.items.length,
    uniqueBooks: uniqueCount,
    categoryCount: new Set([...categories.values()].map((c) => c.category)).size,
    byChannel,
    goldenReadCount,
    goldenTitleCount,
    goldenTitleRatio: uniqueCount ? Math.round((goldenTitleCount / uniqueCount) * 100) : 0,
    newCount,
    risingCount,
    topCategories,
    hotTags,
    topByReadCount,
  };
}

export async function getMarketStatus(paths) {
  const [latest, summary, history] = await Promise.all([
    getMarketSnapshot(paths.radarRoot),
    getMarketSummary(paths.radarRoot),
    listMarketHistory(paths.radarRoot),
  ]);
  const hasBookCache = await readOptional(path.join(paths.radarRoot, "book-cache.json")) !== null;
  const trends = latest ? summarizeMarketTrends(latest, history.length) : null;
  return {
    mode: paths.mode,
    radarRoot: paths.radarRoot,
    reportDir: paths.reportDir,
    hasSnapshot: Boolean(latest),
    latestCapturedAt: latest?.capturedAt ?? null,
    itemCount: latest?.items?.length ?? 0,
    sourceCount: latest?.sources?.length ?? 0,
    sources: latest?.sources ?? [],
    hasSummary: Boolean(summary),
    summaryCurrent: Boolean(summary && latest && summary.snapshotCapturedAt === latest.capturedAt),
    summaryGeneratedAt: summary?.generatedAt ?? null,
    summarySnapshotCapturedAt: summary?.snapshotCapturedAt ?? null,
    historyCount: history.length,
    hasBookCache,
    trends,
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
  const channelSet = options.channels?.length && !options.channels.includes("all")
    ? new Set(options.channels.map((c) => c.toLowerCase()))
    : null;
  const boardSet = options.boards?.length && !options.boards.includes("all")
    ? new Set(options.boards.map((b) => b.toLowerCase()))
    : null;
  const includeIds = options.includeIds?.length ? new Set(options.includeIds) : null;
  const excludeIds = options.excludeIds?.length ? new Set(options.excludeIds) : new Set();
  const minReadCount = options.minReadCount !== undefined && options.minReadCount !== null && options.minReadCount !== ""
    ? Math.max(0, Number(options.minReadCount) || 0)
    : 0;
  const goldenTitleOnly = Boolean(options.goldenTitle);
  const sortMode = String(options.sort ?? "rank").toLowerCase();
  const dedupeBooks = Boolean(options.dedupeBooks);
  const tagFilters = Array.isArray(options.tags)
    ? options.tags.map((t) => String(t).trim().toLocaleLowerCase("zh-CN")).filter(Boolean)
    : [];
  const keywords = Array.isArray(options.keywords)
    ? options.keywords.map((k) => String(k).trim().toLocaleLowerCase("zh-CN")).filter(Boolean)
    : [];
  const categories = Array.isArray(options.categories)
    ? options.categories.map((c) => String(c).trim().toLocaleLowerCase("zh-CN")).filter(Boolean)
    : [];

  const matchingSources = availableSources.filter((src) => {
    if (platformSet && !platformSet.has(src.platform)) return false;
    if (sourceFilter && !sourceFilter.has(src.id)) return false;
    if (channelSet && (!src.channel || !channelSet.has(src.channel))) return false;
    if (boardSet && (!src.boardType || !boardSet.has(src.boardType))) return false;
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
    : (preset === "balanced"
      ? (matchingSources.length > 24 ? 2 : matchingSources.length > 6 ? 3 : matchingSources.length > 1 ? 10 : 30)
      : 30);
  const sourceMap = new Map(matchingSources.map((s) => [s.id, s]));

  let selectedItems = [];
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
      if (minReadCount > 0 && (item.readCount ?? 0) < minReadCount) continue;
      if (goldenTitleOnly && !isGoldenTitle(item.title)) continue;
      if (categories.length) {
        const itemCat = String(item.category ?? "").toLocaleLowerCase("zh-CN");
        if (!categories.some((c) => itemCat.includes(c))) continue;
      }
      if (tagFilters.length) {
        const itemTags = (item.tags ?? []).map((t) => String(t).toLocaleLowerCase("zh-CN"));
        if (!tagFilters.some((tf) => itemTags.some((it) => it.includes(tf)))) continue;
      }
      if (keywords.length) {
        const hay = [item.title, item.author, item.category, item.heatLabel, item.wordCount, item.status, ...(item.tags ?? [])]
          .filter(Boolean)
          .join(" ")
          .toLocaleLowerCase("zh-CN");
        if (!keywords.some((k) => hay.includes(k))) continue;
      }
      rows.push(stripOptionalEmpty({
        ...item,
        platform: item.platform ?? src.platform,
        channel: item.channel ?? src.channel,
        boardType: item.boardType ?? src.boardType,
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

  if (dedupeBooks) {
    const best = new Map();
    for (const item of selectedItems) {
      const k = item.sourceUrl || `${item.platform}:${item.title}`;
      const prior = best.get(k);
      if (!prior || (item.readCount ?? -1) > (prior.readCount ?? -1) || ((item.readCount ?? -1) === (prior.readCount ?? -1) && item.rank < prior.rank)) {
        best.set(k, item);
      }
    }
    selectedItems = [...best.values()];
  }

  if (sortMode === "read") {
    selectedItems.sort((a, b) => (b.readCount ?? -1) - (a.readCount ?? -1) || a.rank - b.rank);
  } else if (sortMode === "delta") {
    selectedItems.sort((a, b) => (Number(Boolean(b.isNew)) - Number(Boolean(a.isNew))) || ((b.rankDelta ?? -999) - (a.rankDelta ?? -999)) || (b.readCount ?? -1) - (a.readCount ?? -1));
  }

  if (!selectedItems.length) {
    throw new MarketRadarError("MARKET_SELECTION_EMPTY", "筛选后没有任何入选作品，请放宽 --platforms / --sources / --channel / --board / --min-read-count / --tag / --include-ids / --exclude-ids 条件。");
  }

  return {
    snapshotCapturedAt: snapshot.capturedAt,
    preset,
    topPerSource,
    sort: sortMode,
    dedupeBooks,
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
      ...groundItems.flatMap((i) => [
        i.title,
        i.author,
        i.category,
        i.heatLabel,
        i.status,
        i.wordCount,
        i.channel ? FANQIE_CHANNEL_LABELS[i.channel] : null,
        i.boardType ? FANQIE_BOARD_LABELS[i.boardType] : null,
        ...(Array.isArray(i.tags) ? i.tags : []),
      ]),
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
  const trends = summarizeMarketTrends(snapshot);
  const lines = [
    `- **采集时间**：\`${snapshot.capturedAt}\``,
    `- **数据边界**：仅书名、作者、分类、标签、字数、在读与排名（严禁抓取作品正文）`,
    `- **公开记录数**：${(snapshot.items ?? []).length} 条（去重后 ${trends?.uniqueBooks ?? 0} 本，覆盖 ${trends?.categoryCount ?? 0} 个分类）`,
  ];
  if (diffFromPrevious) {
    lines.push(`- **较上次快照变动**（\`${diffFromPrevious.previousCapturedAt ?? "上一版"}\`）：新上榜 ${diffFromPrevious.totalAdded} 本，下榜 ${diffFromPrevious.totalRemoved} 本`);
  }
  if (trends && trends.uniqueBooks > 0) {
    lines.push("", "## 赛道与热词速览", "");
    const parts = [];
    if (trends.byChannel.female > 0) parts.push(`女频 ${trends.byChannel.female} 本`);
    if (trends.byChannel.male > 0) parts.push(`男频 ${trends.byChannel.male} 本`);
    if (trends.goldenReadCount > 0) parts.push(`5万+黄金在读 ${trends.goldenReadCount} 本`);
    parts.push(`13–15字黄金书名 ${trends.goldenTitleCount} 本（${trends.goldenTitleRatio}%）`);
    if (trends.newCount > 0 || trends.risingCount > 0) parts.push(`新上榜 ${trends.newCount} · 排名上升 ${trends.risingCount}`);
    lines.push(`- ${parts.join(" · ")}`);
    if (trends.hotTags.length) {
      lines.push(`- **高频卖点热词**：${trends.hotTags.slice(0, 15).map((t) => `${t.tag}(${t.count})`).join("、")}`);
    }
    if (trends.topCategories.length) {
      lines.push(`- **活跃赛道**：${trends.topCategories.slice(0, 8).map((c) => `${c.channel ? FANQIE_CHANNEL_LABELS[c.channel] : ""}${c.category}(5万+:${c.goldenReadCount}/新:${c.newCount})`).join("、")}`);
    }
  }
  lines.push("");
  const compactMode = (snapshot.sources ?? []).length > 12;
  for (const src of snapshot.sources ?? []) {
    const plat = PLATFORM_LABELS[src.platform] ?? src.platform;
    const items = (snapshot.items ?? []).filter((i) => i.sourceId === src.id);
    if (compactMode) {
      lines.push(`<details><summary><strong>${src.label}</strong>（${plat} · ${src.status === "failed" ? "失败" : `${items.length} 条`}）</summary>`, "");
    } else {
      lines.push(`## ${src.label}（${plat}）`);
    }
    if (src.status === "failed") {
      lines.push("", `> 采集失败：${src.error ?? "未知原因"}`, "");
      if (compactMode) lines.push("</details>", "");
      continue;
    }
    lines.push("", `本次识别 ${items.length} 条公开上榜记录（最多 30 条）。`, "");
    for (const item of items) {
      const badge = item.isNew ? " `[新]`" : (item.rankDelta > 0 ? ` \`[↑${item.rankDelta}]\`` : (item.rankDelta < 0 ? ` \`[↓${Math.abs(item.rankDelta)}]\`` : ""));
      const tagStr = item.tags?.length ? `标签:${item.tags.slice(0, 4).join("/")}` : null;
      const meta = [item.author || "作者未公开", item.category, item.heatLabel, item.wordCount, item.status, tagStr].filter(Boolean).join(" · ");
      const link = item.sourceUrl ? ` · [来源](${item.sourceUrl})` : "";
      lines.push(`- [x] #${item.rank}${badge} **${item.title}** — ${meta} \`id:${item.id}\`${link}`);
    }
    lines.push("");
    if (compactMode) lines.push("</details>", "");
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
  const channels = [...new Set((snapshot.sources ?? []).map((s) => s.channel).filter(Boolean))];
  const boardTypes = [...new Set((snapshot.sources ?? []).map((s) => s.boardType).filter(Boolean))];
  const trends = summarizeMarketTrends(snapshot);
  const defaultView = succeededSources.length > 6 ? "cards" : "boards";
  const snapshotDate = String(snapshot.capturedAt ?? "").slice(0, 10);
  const payload = {
    capturedAt: snapshot.capturedAt,
    snapshotDate,
    sources: snapshot.sources ?? [],
    items: snapshot.items ?? [],
    summary: isCurrentSummary ? summary : null,
    seeds,
    trends,
    defaultView,
  };

  return `<!doctype html>
<html lang="zh-CN" data-theme="light">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>热门题材雷达 · ${escapeHtml(snapshotDate || snapshot.capturedAt)}</title>
<style>
  :root, html[data-theme="light"] {
    color-scheme: light;
    --bg: #f6f4ed;
    --bg-canvas: #f7f4ee;
    --nav-bg: rgba(252, 250, 245, 0.9);
    --surface: #fffefa;
    --paper: #fffdf7;
    --surface-hover: #f6f3eb;
    --surface-soft: rgba(21, 89, 82, 0.045);
    --border: rgba(15, 23, 42, 0.11);
    --border-strong: rgba(15, 23, 42, 0.18);
    --text-primary: #1a3030;
    --text-secondary: #435353;
    --text-muted: #5b6d6d;
    --btn-bg: #155952;
    --btn-hover: #0d403d;
    --btn-text: #ffffff;
    --seal: #155952;
    --accent: #a5346b;
    --accent-soft: rgba(165, 52, 107, 0.09);
    --accent-border: rgba(165, 52, 107, 0.28);
    --emerald: #056548;
    --emerald-soft: rgba(16, 185, 129, 0.13);
    --amber: #905000;
    --amber-soft: rgba(245, 158, 11, 0.14);
    --sky: #075d8b;
    --sky-soft: rgba(56, 189, 248, 0.14);
    --danger: #ab2339;
    --danger-soft: rgba(225, 29, 72, 0.10);
    --dock-bg: rgba(255, 253, 247, 0.94);
    --shadow-card: 0 2px 6px rgba(21, 33, 50, 0.045);
    --shadow-float: 0 20px 50px -16px rgba(15, 23, 42, 0.26);
    --radius-lg: 14px;
    --radius-md: 10px;
    --radius-sm: 7px;
    --song: "Songti SC", "STSong", "Source Han Serif SC", "Noto Serif CJK SC", Georgia, serif;
    --sans: -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", Inter, system-ui, sans-serif;
  }
  html[data-theme="dark"] {
    color-scheme: dark;
    --bg: #0a141c;
    --bg-canvas: #091218;
    --nav-bg: rgba(10, 20, 28, 0.9);
    --surface: #11212a;
    --paper: #102029;
    --surface-hover: #182d36;
    --surface-soft: rgba(255, 255, 255, 0.05);
    --border: rgba(214, 229, 245, 0.12);
    --border-strong: rgba(214, 229, 245, 0.22);
    --text-primary: #f5f0e5;
    --text-secondary: #b8c8d0;
    --text-muted: #93a7b2;
    --btn-bg: #e6c889;
    --btn-hover: #f5dcb0;
    --btn-text: #102025;
    --seal: #e6c889;
    --accent: #f472b6;
    --accent-soft: rgba(244, 114, 182, 0.14);
    --accent-border: rgba(244, 114, 182, 0.32);
    --emerald: #36cf9e;
    --emerald-soft: rgba(16, 185, 129, 0.16);
    --amber: #f59e0b;
    --amber-soft: rgba(245, 158, 11, 0.16);
    --sky: #38bdf8;
    --sky-soft: rgba(56, 189, 248, 0.15);
    --danger: #fb7185;
    --danger-soft: rgba(251, 113, 133, 0.16);
    --dock-bg: rgba(16, 32, 41, 0.94);
    --shadow-card: 0 2px 6px rgba(0, 0, 0, 0.22);
    --shadow-float: 0 24px 56px -14px rgba(0, 0, 0, 0.62);
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    font-family: var(--sans);
    background: var(--bg);
    color: var(--text-primary);
    line-height: 1.5;
    -webkit-font-smoothing: antialiased;
  }
  .topbar {
    position: sticky;
    top: 0;
    z-index: 25;
    background: var(--nav-bg);
    backdrop-filter: blur(14px);
    -webkit-backdrop-filter: blur(14px);
    border-bottom: 1px solid var(--border);
  }
  .topbar-inner {
    max-width: 1400px;
    margin: 0 auto;
    padding: 10px 22px;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }
  .brand-group { display: flex; align-items: center; gap: 10px; min-width: 0; }
  .brand-mark {
    width: 34px;
    height: 34px;
    border-radius: 9px;
    background: var(--btn-bg);
    color: var(--btn-text);
    display: grid;
    place-items: center;
    font-family: var(--song);
    font-weight: 700;
    font-size: 17px;
    flex-shrink: 0;
    letter-spacing: 0;
  }
  .brand-title-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .brand-name { font-family: var(--song); font-weight: 700; font-size: 17px; letter-spacing: 0.02em; }
  .brand-badge {
    font-size: 10.5px;
    font-weight: 600;
    padding: 2px 7px;
    border-radius: 999px;
    background: var(--surface-soft);
    color: var(--seal);
    border: 1px solid var(--border);
  }
  .brand-sub { font-size: 11.5px; color: var(--text-muted); }
  .topbar-controls { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
  .seg-group {
    display: inline-flex;
    align-items: center;
    padding: 3px;
    border-radius: 9px;
    background: var(--surface-soft);
    border: 1px solid var(--border);
    gap: 2px;
  }
  .seg-btn {
    border: 0;
    background: transparent;
    color: var(--text-secondary);
    font-size: 12px;
    font-weight: 500;
    padding: 4px 10px;
    border-radius: 6px;
    cursor: pointer;
    white-space: nowrap;
    transition: background .15s, color .15s;
  }
  .seg-btn:hover { color: var(--text-primary); }
  .seg-btn.active {
    background: var(--btn-bg);
    color: var(--btn-text);
    font-weight: 600;
  }
  .icon-btn {
    border: 1px solid var(--border);
    background: var(--surface);
    color: var(--text-secondary);
    font-size: 12px;
    font-weight: 500;
    padding: 6px 11px;
    border-radius: 8px;
    cursor: pointer;
    white-space: nowrap;
  }
  .icon-btn:hover { border-color: var(--border-strong); color: var(--text-primary); background: var(--surface-hover); }

  .wrap { max-width: 1400px; margin: 0 auto; padding: 20px 22px 118px; }

  .page-head {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-end;
    justify-content: space-between;
    gap: 14px;
    margin-bottom: 16px;
  }
  .page-eyebrow { font-size: 11.5px; color: var(--seal); font-weight: 600; letter-spacing: 0.04em; margin-bottom: 4px; }
  .page-head h1 { margin: 0; font-family: var(--song); font-size: clamp(22px, 2.6vw, 30px); font-weight: 700; line-height: 1.25; }
  .page-desc { margin: 4px 0 0; font-size: 13px; color: var(--text-muted); }
  .date-badge {
    font-size: 12px;
    color: var(--text-secondary);
    background: var(--surface);
    border: 1px solid var(--border);
    padding: 6px 12px;
    border-radius: 999px;
    font-variant-numeric: tabular-nums;
    box-shadow: var(--shadow-card);
  }

  .kpi-strip { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(210px, 100%), 1fr)); gap: 12px; margin-bottom: 16px; }
  .kpi-card {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    padding: 15px 18px;
    box-shadow: var(--shadow-card);
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .kpi-label { font-size: 12px; color: var(--text-muted); font-weight: 500; }
  .kpi-value { font-family: var(--song); font-size: 28px; font-weight: 700; line-height: 1.15; font-variant-numeric: tabular-nums; color: var(--text-primary); }
  .kpi-value.gold { color: var(--amber); }
  .kpi-value.seal { color: var(--seal); }
  .kpi-value.hot { color: var(--danger); }
  .kpi-sub { font-size: 11.5px; color: var(--text-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

  .rail-panel {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    padding: 14px 16px;
    box-shadow: var(--shadow-card);
    margin-bottom: 14px;
  }
  .rail-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 10px;
  }
  .rail-title { font-size: 12.5px; font-weight: 700; color: var(--text-primary); }
  .rail-hint { font-size: 11.5px; color: var(--text-muted); }
  .pills { display: flex; flex-wrap: wrap; gap: 6px; }
  .cat-rail { display: flex; gap: 6px; overflow-x: auto; padding-bottom: 4px; scrollbar-width: thin; }
  .cat-rail::-webkit-scrollbar { height: 5px; }
  .cat-rail::-webkit-scrollbar-thumb { background: var(--border-strong); border-radius: 999px; }
  .pill {
    border: 1px solid var(--border);
    background: var(--paper);
    color: var(--text-secondary);
    padding: 5px 11px;
    border-radius: 999px;
    font-size: 12px;
    font-weight: 500;
    cursor: pointer;
    white-space: nowrap;
    line-height: 1.4;
    transition: all .14s;
  }
  .pill:hover { border-color: var(--border-strong); color: var(--text-primary); background: var(--surface-hover); }
  .pill.active { background: var(--btn-bg); color: var(--btn-text); border-color: var(--btn-bg); font-weight: 600; }
  .pill.kw-chip.active { background: var(--accent); border-color: var(--accent); color: #fff; }
  .pill .cnt { opacity: 0.72; margin-left: 4px; font-size: 11px; font-variant-numeric: tabular-nums; }
  .pill .plus { color: var(--danger); font-weight: 700; margin-left: 4px; font-size: 11px; }
  .pill.active .plus { color: inherit; opacity: 0.9; }

  .insight-grid {
    display: grid;
    grid-template-columns: minmax(0, 1.3fr) minmax(0, 1fr);
    gap: 12px;
    margin-bottom: 16px;
  }
  @media (max-width: 900px) { .insight-grid { grid-template-columns: 1fr; } }
  .insight-panel {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    padding: 15px 18px;
    box-shadow: var(--shadow-card);
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .insight-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
  .insight-head h2 { margin: 0; font-family: var(--song); font-size: 15.5px; font-weight: 700; }
  .insight-body { font-size: 12.8px; color: var(--text-secondary); line-height: 1.65; display: flex; flex-direction: column; gap: 6px; }
  .insight-body strong { color: var(--text-primary); }
  .kw-cloud { display: flex; flex-wrap: wrap; gap: 6px; }

  .workbench-toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 12px 14px;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    box-shadow: var(--shadow-card);
    margin-bottom: 14px;
  }
  .toolbar-left, .toolbar-right { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
  .search-input {
    border: 1px solid var(--border);
    border-radius: 999px;
    padding: 6px 13px;
    font-size: 12.5px;
    min-width: 190px;
    max-width: 260px;
    width: 100%;
    background: var(--paper);
    color: var(--text-primary);
    outline: none;
  }
  .search-input:focus { border-color: var(--seal); }
  .sort-select {
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 6px 10px;
    font-size: 12px;
    background: var(--paper);
    color: var(--text-primary);
  }
  .result-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin: 0 2px 12px;
    font-size: 12.5px;
    color: var(--text-muted);
  }

  .btn-primary {
    border: 0;
    background: var(--btn-bg);
    color: var(--btn-text);
    padding: 9px 16px;
    border-radius: 9px;
    font-size: 13px;
    font-weight: 600;
    cursor: pointer;
    white-space: nowrap;
    transition: background .15s;
  }
  .btn-primary:hover:not(:disabled) { background: var(--btn-hover); }
  .btn-primary:disabled { opacity: 0.45; cursor: not-allowed; }
  .btn-ghost {
    border: 1px solid var(--border);
    background: var(--paper);
    color: var(--text-secondary);
    padding: 5px 10px;
    border-radius: 8px;
    font-size: 12px;
    font-weight: 500;
    cursor: pointer;
    white-space: nowrap;
  }
  .btn-ghost:hover { border-color: var(--border-strong); color: var(--text-primary); background: var(--surface-hover); }
  .btn-ghost.active { background: var(--btn-bg); color: var(--btn-text); border-color: var(--btn-bg); }

  /* Card Grid (signature 老白 · 爆文雷达 book-card layout) */
  .books-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(315px, 100%), 1fr));
    gap: 14px;
  }
  .book-card {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    padding: 15px 16px 13px;
    box-shadow: var(--shadow-card);
    display: flex;
    flex-direction: column;
    gap: 10px;
    transition: border-color .16s, transform .16s, background .16s;
  }
  .book-card:hover { border-color: var(--border-strong); transform: translateY(-1px); }
  .book-card.selected { border-color: var(--seal); background: var(--paper); box-shadow: 0 0 0 1px var(--seal), var(--shadow-card); }
  .book-card-top { display: flex; align-items: flex-start; gap: 11px; }
  .rank-pill {
    min-width: 34px;
    height: 34px;
    padding: 0 6px;
    border-radius: 9px;
    background: var(--surface-soft);
    border: 1px solid var(--border);
    color: var(--text-secondary);
    font-weight: 700;
    font-size: 13px;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    line-height: 1.05;
    flex-shrink: 0;
    font-variant-numeric: tabular-nums;
  }
  .rank-pill.top-1 { background: #fef3c7; border-color: #f59e0b; color: #92400e; }
  .rank-pill.top-2 { background: #e2e8f0; border-color: #94a3b8; color: #334155; }
  .rank-pill.top-3 { background: #ffedd5; border-color: #fb923c; color: #9a3412; }
  html[data-theme="dark"] .rank-pill.top-1 { background: rgba(245, 158, 11, 0.2); border-color: rgba(245, 158, 11, 0.5); color: #fcd34d; }
  html[data-theme="dark"] .rank-pill.top-2 { background: rgba(148, 163, 184, 0.18); border-color: rgba(148, 163, 184, 0.45); color: #e2e8f0; }
  html[data-theme="dark"] .rank-pill.top-3 { background: rgba(251, 146, 60, 0.18); border-color: rgba(251, 146, 60, 0.45); color: #fdba74; }
  .delta-mini { font-size: 9.5px; font-weight: 700; margin-top: 1px; }
  .delta-new { color: var(--danger); }
  .delta-up { color: var(--emerald); }
  .delta-dn { color: var(--text-muted); }

  .book-head-info { flex: 1; min-width: 0; }
  .book-title-line { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; }
  .book-title { font-size: 14.5px; font-weight: 700; line-height: 1.38; color: var(--text-primary); word-break: break-word; }
  .reads-chip {
    flex-shrink: 0;
    font-size: 11.5px;
    font-weight: 700;
    color: var(--seal);
    background: var(--surface-soft);
    border: 1px solid var(--border);
    padding: 2px 8px;
    border-radius: 999px;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .reads-chip.hot { color: var(--danger); background: var(--danger-soft); border-color: transparent; }
  .book-meta-row { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-top: 5px; font-size: 11.5px; color: var(--text-muted); }
  .cat-mini-chip { padding: 1px 7px; border-radius: 6px; background: var(--sky-soft); color: var(--sky); font-weight: 600; font-size: 11px; }
  .signal-tags { display: flex; flex-wrap: wrap; gap: 4px; }
  .sig-tag { font-size: 11px; padding: 2px 7px; border-radius: 6px; background: var(--surface-soft); color: var(--text-secondary); }
  .sig-tag.good { background: var(--emerald-soft); color: var(--emerald); font-weight: 600; }
  .sig-tag.gold { background: var(--amber-soft); color: var(--amber); font-weight: 600; }
  .sig-tag.accent { background: var(--accent-soft); color: var(--accent); font-weight: 600; }
  .book-card-actions {
    margin-top: auto;
    padding-top: 8px;
    border-top: 1px dashed var(--border);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .card-btn {
    border: 1px solid var(--border);
    background: var(--paper);
    color: var(--text-secondary);
    padding: 5px 11px;
    border-radius: 8px;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
    text-decoration: none;
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
  .card-btn:hover { border-color: var(--border-strong); color: var(--text-primary); }
  .card-btn.primary { background: var(--btn-bg); color: var(--btn-text); border-color: transparent; }
  .card-btn.primary:hover { background: var(--btn-hover); }

  /* Table View */
  .table-wrap {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    overflow-x: auto;
    box-shadow: var(--shadow-card);
  }
  table.radar-table { width: 100%; border-collapse: collapse; font-size: 12.5px; min-width: 700px; }
  .radar-table th {
    text-align: left;
    padding: 11px 12px;
    font-size: 11.5px;
    font-weight: 600;
    color: var(--text-muted);
    background: var(--paper);
    border-bottom: 1px solid var(--border);
    white-space: nowrap;
  }
  .radar-table td { padding: 10px 12px; border-bottom: 1px solid var(--border); vertical-align: middle; }
  .radar-table tr:last-child td { border-bottom: 0; }
  .radar-table tr:hover td { background: var(--surface-hover); }
  .radar-table tr.selected td { background: var(--surface-soft); }
  .radar-table input[type="checkbox"] { width: 15px; height: 15px; accent-color: var(--seal); cursor: pointer; }

  /* Grouped Sub-boards View */
  .boards { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(340px, 100%), 1fr)); gap: 16px; }
  .board { background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius-lg); overflow: hidden; display: flex; flex-direction: column; box-shadow: var(--shadow-card); }
  .board-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; padding: 13px 16px; border-bottom: 1px solid var(--border); background: var(--paper); }
  .board-head h2 { margin: 0 0 2px; font-family: var(--song); font-size: 15px; }
  .board-head small { color: var(--text-muted); font-size: 11.5px; }
  .list { max-height: 520px; overflow-y: auto; }
  .row { display: grid; grid-template-columns: 20px 44px 1fr auto 22px; align-items: center; gap: 9px; padding: 9px 14px; border-bottom: 1px solid var(--border); cursor: pointer; }
  .row:last-child { border-bottom: 0; }
  .row:hover { background: var(--surface-hover); }
  .row input[type="checkbox"] { width: 15px; height: 15px; accent-color: var(--seal); cursor: pointer; }
  .rank { color: var(--text-muted); font-size: 12px; font-variant-numeric: tabular-nums; display: flex; flex-direction: column; line-height: 1.15; }
  .title { font-size: 13.5px; font-weight: 600; line-height: 1.35; }
  .meta { font-size: 11.5px; color: var(--text-muted); margin-top: 2px; }
  .read-col { font-size: 12px; font-weight: 700; color: var(--seal); white-space: nowrap; text-align: right; font-variant-numeric: tabular-nums; }
  .ext { color: var(--text-muted); text-decoration: none; font-size: 13px; text-align: center; }
  .ext:hover { color: var(--text-primary); }

  /* AI Summary Section */
  .summary-card { background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius-lg); padding: 18px 20px; margin-bottom: 16px; box-shadow: var(--shadow-card); }
  .summary-card h2 { margin: 0 0 8px; font-family: var(--song); font-size: 18px; }
  .summary-card p { margin: 0 0 12px; color: var(--text-secondary); line-height: 1.65; font-size: 13.5px; }
  .seed-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(240px, 100%), 1fr)); gap: 12px; margin-top: 8px; }
  .insight-card { border: 1px solid var(--border); background: var(--paper); border-radius: var(--radius-md); padding: 13px; display: flex; flex-direction: column; gap: 7px; }
  .insight-card h3 { margin: 0; font-size: 14px; font-family: var(--song); }
  .insight-card p { margin: 0; font-size: 12.5px; color: var(--text-secondary); line-height: 1.5; }
  .insight-card small { font-size: 11.5px; color: var(--text-muted); }
  .insight-actions { display: flex; gap: 6px; margin-top: auto; flex-wrap: wrap; }

  /* Floating Bottom Basket Dock */
  .basket-dock {
    position: fixed;
    left: 50%;
    transform: translateX(-50%);
    bottom: 14px;
    width: min(1160px, calc(100% - 28px));
    background: var(--dock-bg);
    backdrop-filter: blur(16px);
    -webkit-backdrop-filter: blur(16px);
    border: 1px solid var(--border-strong);
    border-radius: 14px;
    padding: 10px 14px;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    box-shadow: var(--shadow-float);
    z-index: 30;
  }
  .basket-left { display: flex; align-items: center; gap: 8px; flex: 1; min-width: 200px; overflow: hidden; }
  .basket-count { font-size: 12.5px; font-weight: 700; color: var(--text-primary); white-space: nowrap; }
  .basket-items { display: flex; gap: 5px; overflow-x: auto; scrollbar-width: none; padding: 2px 0; }
  .basket-items::-webkit-scrollbar { display: none; }
  .basket-chip {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: 11.5px;
    background: var(--surface-soft);
    border: 1px solid var(--border);
    color: var(--text-secondary);
    padding: 2px 8px;
    border-radius: 999px;
    white-space: nowrap;
    max-width: 150px;
  }
  .basket-chip span { overflow: hidden; text-overflow: ellipsis; }
  .basket-chip button { border: 0; background: transparent; color: var(--text-muted); cursor: pointer; padding: 0; font-size: 12px; line-height: 1; }
  .basket-chip button:hover { color: var(--danger); }
  .basket-actions { display: flex; align-items: center; gap: 8px; flex-shrink: 0; }

  .warn { margin: 10px 0 14px; padding: 10px 14px; border-radius: var(--radius-md); background: var(--amber-soft); border: 1px solid rgba(245, 158, 11, 0.35); color: var(--amber); font-size: 12.5px; }
  .empty { text-align: center; padding: 48px 16px; color: var(--text-muted); background: var(--surface); border: 1px dashed var(--border-strong); border-radius: var(--radius-lg); }
  .toast { position: fixed; right: 20px; bottom: 82px; background: var(--text-primary); color: var(--paper); padding: 9px 14px; border-radius: 10px; font-size: 12.5px; font-weight: 500; display: none; z-index: 45; box-shadow: var(--shadow-float); }
  .copy-modal-backdrop { position: fixed; inset: 0; background: rgba(9, 18, 24, 0.52); display: none; align-items: center; justify-content: center; padding: 16px; z-index: 50; }
  .copy-modal { background: var(--surface); border: 1px solid var(--border-strong); border-radius: 14px; max-width: 680px; width: 100%; padding: 16px; display: flex; flex-direction: column; gap: 10px; box-shadow: var(--shadow-float); }
  .copy-modal-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; font-size: 13.5px; font-weight: 600; }
  .copy-modal textarea { width: 100%; min-height: 190px; border: 1px solid var(--border); border-radius: 10px; padding: 10px; font-family: inherit; font-size: 12.5px; line-height: 1.55; resize: vertical; color: var(--text-primary); background: var(--paper); }
  .site-footer { margin-top: 26px; padding-top: 14px; border-top: 1px solid var(--border); font-size: 11.5px; color: var(--text-muted); display: flex; flex-wrap: wrap; justify-content: space-between; gap: 8px; }
</style>
</head>
<body>
<header class="topbar">
  <div class="topbar-inner">
    <div class="brand-group">
      <div class="brand-mark" aria-hidden="true">雷</div>
      <div>
        <div class="brand-title-row">
          <span class="brand-name">热门题材雷达</span>
          <span class="brand-badge">公开元数据 · 零正文</span>
        </div>
        <div class="brand-sub">ANI Market Radar · 离线单文件选材工作台</div>
      </div>
    </div>
    <div class="topbar-controls">
      <div class="seg-group" id="platformPills">
        ${platforms.map((p) => `<button type="button" class="seg-btn active" data-platform="${escapeHtml(p)}">${escapeHtml(PLATFORM_LABELS[p] ?? p)}</button>`).join("")}
      </div>
      ${channels.length > 0 ? `<div class="seg-group" id="channelPills"><button type="button" class="seg-btn active" data-channel="all">全部频道</button>${channels.map((c) => `<button type="button" class="seg-btn" data-channel="${escapeHtml(c)}">${escapeHtml(FANQIE_CHANNEL_LABELS[c] ?? c)}</button>`).join("")}</div>` : ""}
      ${boardTypes.length > 0 ? `<div class="seg-group" id="boardPills"><button type="button" class="seg-btn active" data-board="all">全部榜单</button>${boardTypes.map((b) => `<button type="button" class="seg-btn" data-board="${escapeHtml(b)}">${escapeHtml(FANQIE_BOARD_LABELS[b] ?? b)}</button>`).join("")}</div>` : ""}
      <button type="button" class="icon-btn" id="themeToggleBtn" aria-label="切换深浅色主题">☾ 深色</button>
      <button type="button" class="icon-btn" id="copyRescanBtn">↻ 重新扫榜</button>
    </div>
  </div>
</header>

<div class="wrap">
  <section class="page-head">
    <div>
      <div class="page-eyebrow">选题雷达 · 公开榜单快照</div>
      <h1>今天，哪些新书正在被推上来</h1>
      <p class="page-desc">按在读、升幅、黄金书名与高频卖点热词筛选对标作品，加入底部对标篮后一键复制 AI 分析指令（仅供参考，不构成成功保证）。</p>
    </div>
    <div class="date-badge">快照 ${escapeHtml(snapshotDate || snapshot.capturedAt)}</div>
  </section>

  ${isStaleSummary ? `<div class="warn" id="staleSummaryBanner">榜单已更新，当前分析基于旧快照（${escapeHtml(summary.snapshotCapturedAt)}），请重新勾选并开始 AI 分析。</div>` : ""}
  ${failedSources.length ? `<div class="warn">部分榜单本次采集失败（共 ${failedSources.length} 个）：${failedSources.slice(0, 6).map((s) => `${escapeHtml(s.label)}（${escapeHtml(s.error ?? "失败")}）`).join("；")}${failedSources.length > 6 ? "…" : ""}</div>` : ""}

  <section class="kpi-strip" id="kpiGrid"></section>

  <section class="rail-panel" id="categoryRow" style="display:none;">
    <div class="rail-head">
      <span class="rail-title">细分分类快速淘金</span>
      <span class="rail-hint">点击「全部分类」跨榜汇总去重，或点选单个分类下钻</span>
    </div>
    <div class="cat-rail" id="categoryPills"></div>
  </section>

  <section class="insight-grid">
    <div class="insight-panel">
      <div class="insight-head">
        <h2>本批赛道速览</h2>
        <span class="rail-hint" id="overviewMeta">实时统计</span>
      </div>
      <div class="insight-body" id="overviewBody"></div>
    </div>
    <div class="insight-panel" id="tagRow" style="display:none;">
      <div class="insight-head">
        <h2>高频卖点热词（点击即筛）</h2>
        <button type="button" class="btn-ghost" id="clearTagBtn" style="display:none;">清除热词</button>
      </div>
      <div class="kw-cloud" id="tagPills"></div>
    </div>
  </section>

  <section id="summarySection" ${isCurrentSummary ? "" : 'style="display:none"'}>
    ${isCurrentSummary ? `
    <div class="summary-card">
      <h2>AI 题材观察与开书方向</h2>
      <p>${escapeHtml(summary.overview)}</p>
      <div class="rail-hint" style="margin-bottom:6px;">题材信号（${summary.genres.length} 个方向）</div>
      <div class="seed-grid">
        ${summary.genres.map((g, idx) => `
          <article class="insight-card">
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
      <div class="rail-hint" style="margin:14px 0 6px;">阅读感觉卡（${summary.feelCards.length} 张）</div>
      <div class="seed-grid">
        ${summary.feelCards.map((c, idx) => `
          <article class="insight-card">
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

  <section class="workbench-toolbar">
    <div class="toolbar-left">
      <input type="search" id="searchBox" class="search-input" placeholder="搜索书名 / 作者 / 分类 / 标签…" aria-label="搜索书名、作者、分类或标签" />
      <div class="pills" id="quickChips">
        <button type="button" class="pill active" data-chip="all">全部</button>
        <button type="button" class="pill" data-chip="goldenRead">5万+黄金在读</button>
        <button type="button" class="pill" data-chip="goldenTitle">13–15字书名</button>
        <button type="button" class="pill" data-chip="isNew">今日新上榜</button>
        <button type="button" class="pill" data-chip="rising">排名飙升</button>
        <button type="button" class="pill" data-chip="serial">连载中</button>
      </div>
    </div>
    <div class="toolbar-right">
      <select id="sortSelect" class="sort-select" aria-label="排序方式">
        <option value="rank">按原榜排名</option>
        <option value="read">按实时在读 ↓</option>
        <option value="delta">按新上榜 / 升幅 ↓</option>
        <option value="word">按字数 ↑</option>
      </select>
      <div class="seg-group" id="viewToggle">
        <button type="button" class="seg-btn ${defaultView === "cards" ? "active" : ""}" id="viewCardsBtn">卡片</button>
        <button type="button" class="seg-btn" id="viewTableBtn">表格</button>
        <button type="button" class="seg-btn ${defaultView === "boards" ? "active" : ""}" id="viewBoardsBtn">分榜</button>
      </div>
      <button type="button" class="btn-ghost" id="selectAllVisibleBtn">全选当前</button>
      <button type="button" class="btn-ghost" id="clearAllVisibleBtn">清空</button>
    </div>
  </section>

  <div class="result-bar">
    <span id="selectionNote">已选 ${(snapshot.items ?? []).length} 本作品</span>
    <span id="tokenHint"></span>
  </div>

  ${succeededSources.length ? `<main id="boards"></main>` : `<div class="empty">当前快照暂无可用榜单数据。</div>`}

  <footer class="site-footer">
    <span>采集时间：${escapeHtml(snapshot.capturedAt)} · 仅含公开榜单元数据，严禁抓取或模仿作品正文</span>
    <span>零外部依赖 · 可离线打开 · 支持宣纸浅色 / 夜江深色双主题</span>
  </footer>
</div>

<div class="basket-dock" id="basketDock">
  <div class="basket-left">
    <span class="basket-count" id="basketCount">已选对标 0 本</span>
    <div class="basket-items" id="basketItems"></div>
  </div>
  <div class="basket-actions">
    <button type="button" class="btn-ghost" id="basketClearBtn">清空</button>
    <button type="button" class="btn-primary" id="copyAnalysisBtn">✦ 复制 AI 分析指令 (${(snapshot.items ?? []).length} 本)</button>
  </div>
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
const CHANNEL_LABELS = ${safeJsonForScript(FANQIE_CHANNEL_LABELS)};
const BOARD_LABELS = ${safeJsonForScript(FANQIE_BOARD_LABELS)};
const activePlatforms = new Set(DATA.sources.map((s) => s.platform));
let activeChannel = "all";
let activeBoard = "all";
let activeCategory = "all";
let activeTag = "all";
let activeChip = "all";
let sortMode = DATA.defaultView === "cards" ? "read" : "rank";
let viewMode = DATA.defaultView;
const selectedIds = new Set(DATA.items.map((i) => i.id));
const sourceById = new Map(DATA.sources.map((s) => [s.id, s]));

function applyTheme(theme) {
  const next = theme === "dark" ? "dark" : "light";
  document.documentElement.setAttribute("data-theme", next);
  const btn = document.getElementById("themeToggleBtn");
  if (btn) btn.textContent = next === "dark" ? "☀ 浅色" : "☾ 深色";
  try { localStorage.setItem("ani-radar-theme", next); } catch {}
}
(function initTheme() {
  let saved = "light";
  try { saved = localStorage.getItem("ani-radar-theme") || "light"; } catch {}
  applyTheme(saved);
})();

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
  if (copied) showToast(msg || "已复制到剪贴板");
  else openCopyFallback(text, msg);
}

function parseWordNum(w) {
  const m = String(w || "").match(/(\\d+(?:\\.\\d+)?)\\s*([万亿])?/);
  if (!m) return 999999999;
  const n = Number(m[1]);
  if (m[2] === "亿") return n * 100000000;
  if (m[2] === "万") return n * 10000;
  return n;
}

function formatRead(item) {
  if (item.readCount >= 100000000) return (item.readCount / 100000000).toFixed(1) + "亿 在读";
  if (item.readCount >= 10000) return (item.readCount / 10000).toFixed(1).replace(/\\.0$/, "") + "万 在读";
  if (item.readCount > 0) return item.readCount + " 在读";
  return item.heatLabel || "";
}

function isGoldenTitle(title) {
  const len = Array.from(String(title || "").trim()).length;
  return len >= 13 && len <= 15;
}

function visibleSources(ignoreCategory) {
  return DATA.sources.filter((s) => {
    if (s.status !== "succeeded" || !activePlatforms.has(s.platform)) return false;
    if (activeChannel !== "all" && s.channel !== activeChannel) return false;
    if (activeBoard !== "all" && s.boardType !== activeBoard) return false;
    if (!ignoreCategory && activeCategory !== "all" && s.category && s.category !== activeCategory) return false;
    return true;
  });
}

function currentQuery() {
  const el = document.getElementById("searchBox");
  return el ? el.value.trim().toLocaleLowerCase("zh-CN") : "";
}

function baseScopedItems() {
  const visIds = new Set(visibleSources(true).map((s) => s.id));
  return DATA.items.filter((i) => visIds.has(i.sourceId));
}

function matchesFilters(item, q) {
  if (activeCategory !== "all" && item.category !== activeCategory) return false;
  if (activeTag !== "all" && !(item.tags || []).includes(activeTag)) return false;
  if (activeChip === "goldenRead" && !(item.readCount >= 50000)) return false;
  if (activeChip === "goldenTitle" && !isGoldenTitle(item.title)) return false;
  if (activeChip === "isNew" && !item.isNew) return false;
  if (activeChip === "rising" && !(item.rankDelta > 0)) return false;
  if (activeChip === "serial" && item.status !== "连载中") return false;
  if (!q) return true;
  const hay = [item.title, item.author, item.category, item.heatLabel, item.wordCount, item.status, ...(item.tags || [])].filter(Boolean).join(" ").toLocaleLowerCase("zh-CN");
  return hay.includes(q);
}

function sortItems(items) {
  const arr = items.slice();
  if (sortMode === "read") {
    arr.sort((a, b) => (b.readCount || 0) - (a.readCount || 0) || a.rank - b.rank);
  } else if (sortMode === "delta") {
    arr.sort((a, b) => (Number(Boolean(b.isNew)) - Number(Boolean(a.isNew))) || ((b.rankDelta || -999) - (a.rankDelta || -999)) || (b.readCount || 0) - (a.readCount || 0));
  } else if (sortMode === "word") {
    arr.sort((a, b) => parseWordNum(a.wordCount) - parseWordNum(b.wordCount) || (b.readCount || 0) - (a.readCount || 0));
  } else {
    arr.sort((a, b) => a.rank - b.rank || (b.readCount || 0) - (a.readCount || 0));
  }
  return arr;
}

function dedupeByBook(items) {
  const best = new Map();
  for (const it of items) {
    const k = it.sourceUrl || (it.platform + ":" + it.title);
    const prev = best.get(k);
    if (!prev || (it.readCount || -1) > (prev.readCount || -1) || ((it.readCount || -1) === (prev.readCount || -1) && it.rank < prev.rank)) {
      best.set(k, it);
    }
  }
  return [...best.values()];
}

function filteredItems(dedupe) {
  const q = currentQuery();
  const base = baseScopedItems().filter((i) => matchesFilters(i, q));
  return sortItems(dedupe ? dedupeByBook(base) : base);
}

function renderKpis() {
  const el = document.getElementById("kpiGrid");
  if (!el) return;
  const scoped = dedupeByBook(baseScopedItems());
  const cats = new Set(scoped.map((i) => i.category).filter(Boolean));
  const golden = scoped.filter((i) => i.readCount >= 50000);
  const topBook = scoped.slice().sort((a, b) => (b.readCount || 0) - (a.readCount || 0))[0];
  const gTitleCount = scoped.filter((i) => isGoldenTitle(i.title)).length;
  const gTitlePct = scoped.length ? Math.round((gTitleCount / scoped.length) * 100) : 0;
  const movers = scoped.filter((i) => i.isNew || i.rankDelta > 0);
  const newOnly = scoped.filter((i) => i.isNew).length;
  el.innerHTML = "";
  const cards = [
    { label: "当前扫描样本", val: String(scoped.length), cls: "seal", sub: "覆盖 " + cats.size + " 个细分分类（" + visibleSources(true).length + " 张子榜）" },
    { label: "5万+ 黄金推流标的", val: String(golden.length), cls: "gold", sub: topBook && topBook.readCount ? ("最高 " + formatRead(topBook) + "《" + topBook.title.slice(0, 10) + "》") : "当前快照暂无数值在读" },
    { label: "13–15 字黄金书名", val: gTitlePct + "%", cls: "", sub: "命中 " + gTitleCount + " / " + scoped.length + " 本（番茄 15 字上限）" },
    { label: "新上榜 / 飙升黑马", val: String(movers.length), cls: "hot", sub: "含今日新上榜 " + newOnly + " 本" },
  ];
  for (const c of cards) {
    const box = document.createElement("article");
    box.className = "kpi-card";
    const l = document.createElement("div"); l.className = "kpi-label"; l.textContent = c.label;
    const v = document.createElement("div"); v.className = "kpi-value" + (c.cls ? " " + c.cls : ""); v.textContent = c.val;
    const s = document.createElement("div"); s.className = "kpi-sub"; s.textContent = c.sub;
    box.append(l, v, s);
    el.appendChild(box);
  }
}

function renderOverviewPanel() {
  const body = document.getElementById("overviewBody");
  const meta = document.getElementById("overviewMeta");
  if (!body) return;
  const scoped = dedupeByBook(baseScopedItems());
  const top3 = scoped.slice().sort((a, b) => (b.readCount || 0) - (a.readCount || 0)).filter((i) => i.readCount > 0).slice(0, 3);
  const gCount = scoped.filter((i) => isGoldenTitle(i.title)).length;
  const gPct = scoped.length ? Math.round((gCount / scoped.length) * 100) : 0;
  const catMap = new Map();
  for (const it of scoped) {
    if (!it.category) continue;
    const c = catMap.get(it.category) || { cat: it.category, golden: 0, count: 0 };
    c.count += 1;
    if (it.readCount >= 50000) c.golden += 1;
    catMap.set(it.category, c);
  }
  const topCats = [...catMap.values()].sort((a, b) => b.golden - a.golden || b.count - a.count).slice(0, 4);
  if (meta) meta.textContent = (activeChannel === "all" ? "全频道" : CHANNEL_LABELS[activeChannel]) + " · 去重 " + scoped.length + " 本";
  body.innerHTML = "";
  if (top3.length) {
    const p1 = document.createElement("div");
    const s1 = document.createElement("strong"); s1.textContent = "在读领跑：";
    p1.append(s1, document.createTextNode(top3.map((i) => "《" + i.title + "》（" + (i.category || PLATFORM_LABELS[i.platform] || "") + " · " + formatRead(i).replace(" 在读", "") + "）").join("、")));
    body.appendChild(p1);
  }
  if (topCats.length) {
    const p2 = document.createElement("div");
    const s2 = document.createElement("strong"); s2.textContent = "5万+ 聚集赛道：";
    p2.append(s2, document.createTextNode(topCats.map((c) => c.cat + "（" + c.golden + " 本）").join("、")));
    body.appendChild(p2);
  }
  const p3 = document.createElement("div");
  const s3 = document.createElement("strong"); s3.textContent = "书名结构观察：";
  p3.append(s3, document.createTextNode("当前样本中 " + gPct + "% 采用 13–15 字黄金长书名结构。建议点「5万+黄金在读」并叠加左侧分类或右侧热词，勾选 10–30 本后复制 AI 分析指令。"));
  body.appendChild(p3);
}

function renderCategoryPills() {
  const row = document.getElementById("categoryRow");
  const container = document.getElementById("categoryPills");
  if (!row || !container) return;
  const scoped = baseScopedItems();
  const map = new Map();
  for (const it of scoped) {
    if (!it.category) continue;
    const cur = map.get(it.category) || { count: 0, newCnt: 0 };
    cur.count += 1;
    if (it.isNew) cur.newCnt += 1;
    map.set(it.category, cur);
  }
  if (map.size <= 1) {
    row.style.display = "none";
    return;
  }
  row.style.display = "block";
  container.innerHTML = "";
  const allBtn = document.createElement("button");
  allBtn.type = "button";
  allBtn.className = "pill" + (activeCategory === "all" ? " active" : "");
  allBtn.textContent = "全频道跨榜汇总";
  const allCnt = document.createElement("span"); allCnt.className = "cnt"; allCnt.textContent = map.size + "类";
  allBtn.appendChild(allCnt);
  allBtn.addEventListener("click", () => { activeCategory = "all"; renderAll(); });
  container.appendChild(allBtn);
  const sorted = [...map.entries()].sort((a, b) => b[1].count - a[1].count || a[0].localeCompare(b[0], "zh-CN"));
  for (const [cat, info] of sorted) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "pill" + (activeCategory === cat ? " active" : "");
    btn.textContent = cat;
    const cnt = document.createElement("span"); cnt.className = "cnt"; cnt.textContent = String(info.count);
    btn.appendChild(cnt);
    if (info.newCnt > 0) {
      const plus = document.createElement("span"); plus.className = "plus"; plus.textContent = "+" + info.newCnt;
      btn.appendChild(plus);
    }
    btn.addEventListener("click", () => { activeCategory = (activeCategory === cat ? "all" : cat); renderAll(); });
    container.appendChild(btn);
  }
}

function renderTagPills() {
  const row = document.getElementById("tagRow");
  const container = document.getElementById("tagPills");
  const clr = document.getElementById("clearTagBtn");
  if (!row || !container) return;
  const counts = new Map();
  for (const it of dedupeByBook(baseScopedItems())) {
    for (const tag of (it.tags || [])) {
      counts.set(tag, (counts.get(tag) || 0) + 1);
    }
  }
  const top = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "zh-CN")).slice(0, 20);
  if (!top.length) {
    row.style.display = "none";
    return;
  }
  row.style.display = "flex";
  if (clr) clr.style.display = activeTag === "all" ? "none" : "inline-block";
  container.innerHTML = "";
  for (const [tag, count] of top) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "pill kw-chip" + (activeTag === tag ? " active" : "");
    btn.textContent = tag;
    const cnt = document.createElement("span"); cnt.className = "cnt"; cnt.textContent = String(count);
    btn.appendChild(cnt);
    btn.addEventListener("click", () => { activeTag = (activeTag === tag ? "all" : tag); renderAll(); });
    container.appendChild(btn);
  }
}

function toggleSelect(id) {
  if (selectedIds.has(id)) selectedIds.delete(id);
  else selectedIds.add(id);
  renderContent();
  updateSummaryBar();
}

function buildCard(item, displayRank, src) {
  const isSel = selectedIds.has(item.id);
  const card = document.createElement("article");
  card.className = "book-card" + (isSel ? " selected" : "");

  const top = document.createElement("div"); top.className = "book-card-top";
  const rank = document.createElement("div");
  rank.className = "rank-pill" + (displayRank === 1 ? " top-1" : displayRank === 2 ? " top-2" : displayRank === 3 ? " top-3" : "");
  const rMain = document.createElement("span"); rMain.textContent = String(displayRank);
  rank.appendChild(rMain);
  if (item.isNew) {
    const d = document.createElement("span"); d.className = "delta-mini delta-new"; d.textContent = "新"; rank.appendChild(d);
  } else if (item.rankDelta > 0) {
    const d = document.createElement("span"); d.className = "delta-mini delta-up"; d.textContent = "↑" + item.rankDelta; rank.appendChild(d);
  } else if (item.rankDelta < 0) {
    const d = document.createElement("span"); d.className = "delta-mini delta-dn"; d.textContent = "↓" + Math.abs(item.rankDelta); rank.appendChild(d);
  }

  const head = document.createElement("div"); head.className = "book-head-info";
  const tLine = document.createElement("div"); tLine.className = "book-title-line";
  const title = document.createElement("div"); title.className = "book-title"; title.textContent = item.title;
  tLine.appendChild(title);
  const rdText = formatRead(item);
  if (rdText) {
    const rc = document.createElement("span");
    rc.className = "reads-chip" + (item.readCount >= 50000 ? " hot" : "");
    rc.textContent = rdText.replace(" 在读", "") + (item.readCount ? " 在读" : "");
    tLine.appendChild(rc);
  }
  const meta = document.createElement("div"); meta.className = "book-meta-row";
  if (item.category) {
    const cChip = document.createElement("span"); cChip.className = "cat-mini-chip"; cChip.textContent = item.category;
    meta.appendChild(cChip);
  }
  const mText = [item.author || "作者未公开", item.channel ? CHANNEL_LABELS[item.channel] : null, item.boardType ? BOARD_LABELS[item.boardType] : null, item.wordCount, item.status].filter(Boolean).join(" · ");
  if (mText) meta.appendChild(document.createTextNode(mText));
  head.append(tLine, meta);
  top.append(rank, head);

  const sigs = document.createElement("div"); sigs.className = "signal-tags";
  if (item.readCount >= 50000) {
    const b = document.createElement("span"); b.className = "sig-tag good"; b.textContent = "5万+黄金推流"; sigs.appendChild(b);
  }
  if (isGoldenTitle(item.title)) {
    const b = document.createElement("span"); b.className = "sig-tag gold"; b.textContent = "黄金13-15字"; sigs.appendChild(b);
  }
  if (item.isNew) {
    const b = document.createElement("span"); b.className = "sig-tag accent"; b.textContent = "今日新上榜"; sigs.appendChild(b);
  }
  for (const tag of (item.tags || []).slice(0, 5)) {
    const b = document.createElement("span"); b.className = "sig-tag"; b.textContent = tag; sigs.appendChild(b);
  }

  const actions = document.createElement("div"); actions.className = "book-card-actions";
  const pickBtn = document.createElement("button");
  pickBtn.type = "button";
  pickBtn.className = "card-btn" + (isSel ? " primary" : "");
  pickBtn.textContent = isSel ? "✓ 已在对标篮" : "+ 加入对标";
  pickBtn.addEventListener("click", () => toggleSelect(item.id));
  const ext = document.createElement("a");
  ext.className = "card-btn";
  ext.href = item.sourceUrl || (src ? src.sourceUrl : "#");
  ext.target = "_blank";
  ext.rel = "noreferrer";
  ext.textContent = "来源 ↗";
  actions.append(pickBtn, ext);

  card.append(top);
  if (sigs.childNodes.length) card.appendChild(sigs);
  card.appendChild(actions);
  return card;
}

function buildRow(item, displayRank, src) {
  const row = document.createElement("label");
  row.className = "row";
  const cb = document.createElement("input");
  cb.type = "checkbox";
  cb.checked = selectedIds.has(item.id);
  cb.addEventListener("change", () => {
    if (cb.checked) selectedIds.add(item.id);
    else selectedIds.delete(item.id);
    updateSummaryBar();
  });
  const rank = document.createElement("span");
  rank.className = "rank";
  const rMain = document.createElement("span"); rMain.textContent = "#" + displayRank; rank.appendChild(rMain);
  if (item.isNew) {
    const d = document.createElement("span"); d.className = "delta-mini delta-new"; d.textContent = "新"; rank.appendChild(d);
  } else if (item.rankDelta > 0) {
    const d = document.createElement("span"); d.className = "delta-mini delta-up"; d.textContent = "↑" + item.rankDelta; rank.appendChild(d);
  } else if (item.rankDelta < 0) {
    const d = document.createElement("span"); d.className = "delta-mini delta-dn"; d.textContent = "↓" + Math.abs(item.rankDelta); rank.appendChild(d);
  }
  const body = document.createElement("div");
  const t = document.createElement("div"); t.className = "title"; t.textContent = item.title;
  const meta = document.createElement("div"); meta.className = "meta";
  meta.textContent = [item.author || "作者未公开", item.category, item.wordCount, item.status].filter(Boolean).join(" · ");
  body.append(t, meta);
  const readCol = document.createElement("div"); readCol.className = "read-col"; readCol.textContent = formatRead(item);
  const ext = document.createElement("a"); ext.className = "ext"; ext.href = item.sourceUrl || (src ? src.sourceUrl : "#"); ext.target = "_blank"; ext.rel = "noreferrer"; ext.title = "查看公开来源"; ext.textContent = "↗";
  ext.addEventListener("click", (e) => e.stopPropagation());
  row.append(cb, rank, body, readCol, ext);
  return row;
}

function renderTable(items, container) {
  const wrap = document.createElement("div"); wrap.className = "table-wrap";
  const table = document.createElement("table"); table.className = "radar-table";
  const thead = document.createElement("thead");
  const hrow = document.createElement("tr");
  ["选", "排名", "书名 / 作者", "分类", "实时在读", "字数 / 状态", "信号与热词", "来源"].forEach((lbl) => {
    const th = document.createElement("th"); th.textContent = lbl; hrow.appendChild(th);
  });
  thead.appendChild(hrow);
  const tbody = document.createElement("tbody");
  items.forEach((it, idx) => {
    const tr = document.createElement("tr");
    if (selectedIds.has(it.id)) tr.className = "selected";
    const tdCb = document.createElement("td");
    const cb = document.createElement("input"); cb.type = "checkbox"; cb.checked = selectedIds.has(it.id);
    cb.addEventListener("change", () => toggleSelect(it.id));
    tdCb.appendChild(cb);

    const tdRank = document.createElement("td"); tdRank.textContent = "#" + (idx + 1);
    if (it.isNew) { const s = document.createElement("span"); s.className = "delta-mini delta-new"; s.textContent = " 新"; tdRank.appendChild(s); }
    else if (it.rankDelta > 0) { const s = document.createElement("span"); s.className = "delta-mini delta-up"; s.textContent = " ↑" + it.rankDelta; tdRank.appendChild(s); }

    const tdTitle = document.createElement("td");
    const tv = document.createElement("div"); tv.className = "title"; tv.textContent = it.title;
    const av = document.createElement("div"); av.className = "meta"; av.textContent = it.author || "作者未公开";
    tdTitle.append(tv, av);

    const tdCat = document.createElement("td");
    if (it.category) { const c = document.createElement("span"); c.className = "cat-mini-chip"; c.textContent = it.category; tdCat.appendChild(c); }
    const tdRead = document.createElement("td"); tdRead.className = "read-col"; tdRead.style.textAlign = "left"; tdRead.textContent = formatRead(it) || "-";
    const tdWord = document.createElement("td"); tdWord.textContent = [it.wordCount, it.status].filter(Boolean).join(" · ") || "-";
    const tdTags = document.createElement("td");
    const box = document.createElement("div"); box.className = "signal-tags";
    if (it.readCount >= 50000) { const b = document.createElement("span"); b.className = "sig-tag good"; b.textContent = "5万+"; box.appendChild(b); }
    if (isGoldenTitle(it.title)) { const b = document.createElement("span"); b.className = "sig-tag gold"; b.textContent = "黄金名"; box.appendChild(b); }
    for (const tag of (it.tags || []).slice(0, 3)) { const b = document.createElement("span"); b.className = "sig-tag"; b.textContent = tag; box.appendChild(b); }
    tdTags.appendChild(box);
    const tdExt = document.createElement("td");
    const a = document.createElement("a"); a.className = "ext"; a.href = it.sourceUrl || "#"; a.target = "_blank"; a.rel = "noreferrer"; a.textContent = "↗"; tdExt.appendChild(a);
    tr.append(tdCb, tdRank, tdTitle, tdCat, tdRead, tdWord, tdTags, tdExt);
    tbody.appendChild(tr);
  });
  table.append(thead, tbody);
  wrap.appendChild(table);
  container.appendChild(wrap);
}

function updateBasketDock(chosen) {
  const cntEl = document.getElementById("basketCount");
  const listEl = document.getElementById("basketItems");
  if (cntEl) cntEl.textContent = "已选对标 " + chosen.length + " 本";
  if (!listEl) return;
  listEl.innerHTML = "";
  const preview = chosen.slice(0, 6);
  for (const it of preview) {
    const chip = document.createElement("span"); chip.className = "basket-chip";
    const t = document.createElement("span"); t.textContent = it.title;
    const x = document.createElement("button"); x.type = "button"; x.textContent = "×"; x.title = "移出对标篮";
    x.addEventListener("click", () => toggleSelect(it.id));
    chip.append(t, x);
    listEl.appendChild(chip);
  }
  if (chosen.length > preview.length) {
    const more = document.createElement("span"); more.className = "basket-chip"; more.textContent = "+" + (chosen.length - preview.length) + " 本";
    listEl.appendChild(more);
  }
}

function updateSummaryBar() {
  const shown = filteredItems(viewMode !== "boards");
  const chosen = shown.filter((i) => selectedIds.has(i.id));
  const note = document.getElementById("selectionNote");
  const hint = document.getElementById("tokenHint");
  if (note) note.textContent = "当前命中 " + shown.length + " 本 · 已选 " + chosen.length + " 本";
  if (hint) hint.textContent = chosen.length > 60 ? "提示：勾选超过 60 本时建议先按 5万+ 或分类精筛，以节省分析 Token" : "点击卡片「+ 加入对标」可增删分析样本";
  const btn = document.getElementById("copyAnalysisBtn");
  if (btn) {
    btn.textContent = "✦ 复制 AI 分析指令 (" + chosen.length + " 本)";
    btn.disabled = chosen.length === 0;
  }
  updateBasketDock(chosen);
}

function renderContent() {
  const container = document.getElementById("boards");
  if (!container) return;
  container.innerHTML = "";
  const q = currentQuery();
  if (viewMode === "cards") {
    const items = filteredItems(true);
    if (!items.length) {
      container.className = "empty"; container.textContent = "当前筛选条件下没有匹配作品。";
      return;
    }
    container.className = "books-grid";
    items.forEach((it, idx) => container.appendChild(buildCard(it, idx + 1, sourceById.get(it.sourceId))));
    return;
  }
  if (viewMode === "table") {
    container.className = "";
    const items = filteredItems(true);
    if (!items.length) {
      container.className = "empty"; container.textContent = "当前筛选条件下没有匹配作品。";
      return;
    }
    renderTable(items, container);
    return;
  }

  container.className = "boards";
  for (const src of visibleSources(false)) {
    const items = sortItems(DATA.items.filter((i) => i.sourceId === src.id && matchesFilters(i, q)));
    if (!items.length && (q || activeTag !== "all" || activeChip !== "all")) continue;
    const allSelected = items.length > 0 && items.every((i) => selectedIds.has(i.id));
    const card = document.createElement("section"); card.className = "board";
    const head = document.createElement("div"); head.className = "board-head";
    const info = document.createElement("div");
    const h2 = document.createElement("h2"); h2.textContent = src.label;
    const sm = document.createElement("small"); sm.textContent = "命中 " + items.length + " 条公开上榜记录";
    info.append(h2, sm);
    const toggleBtn = document.createElement("button"); toggleBtn.type = "button"; toggleBtn.className = "btn-ghost";
    toggleBtn.textContent = allSelected ? "取消全选" : "全选";
    toggleBtn.addEventListener("click", () => {
      for (const it of items) { if (allSelected) selectedIds.delete(it.id); else selectedIds.add(it.id); }
      renderContent(); updateSummaryBar();
    });
    head.append(info, toggleBtn);
    const list = document.createElement("div"); list.className = "list";
    for (const item of items) list.appendChild(buildRow(item, item.rank, src));
    card.append(head, list);
    container.appendChild(card);
  }
}

function renderAll() {
  renderKpis();
  renderOverviewPanel();
  renderCategoryPills();
  renderTagPills();
  renderContent();
  updateSummaryBar();
}

function setViewMode(mode) {
  viewMode = mode;
  document.getElementById("viewCardsBtn").classList.toggle("active", mode === "cards");
  document.getElementById("viewTableBtn").classList.toggle("active", mode === "table");
  document.getElementById("viewBoardsBtn").classList.toggle("active", mode === "boards");
  renderContent();
  updateSummaryBar();
}

document.getElementById("themeToggleBtn").addEventListener("click", () => {
  const cur = document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
  applyTheme(cur === "dark" ? "light" : "dark");
});

const clearTagBtn = document.getElementById("clearTagBtn");
if (clearTagBtn) clearTagBtn.addEventListener("click", () => { activeTag = "all"; renderAll(); });

const sortSel = document.getElementById("sortSelect");
if (sortSel) {
  sortSel.value = sortMode;
  sortSel.addEventListener("change", () => { sortMode = sortSel.value; renderContent(); });
}

document.querySelectorAll("#platformPills .seg-btn[data-platform]").forEach((pill) => {
  pill.addEventListener("click", () => {
    const p = pill.dataset.platform;
    if (activePlatforms.has(p)) {
      if (activePlatforms.size > 1) activePlatforms.delete(p);
      else { showToast("至少保留 1 个平台"); return; }
    } else activePlatforms.add(p);
    pill.classList.toggle("active", activePlatforms.has(p));
    renderAll();
  });
});

document.querySelectorAll("#channelPills .seg-btn[data-channel]").forEach((pill) => {
  pill.addEventListener("click", () => {
    activeChannel = pill.dataset.channel;
    activeCategory = "all";
    activeTag = "all";
    document.querySelectorAll("#channelPills .seg-btn").forEach((b) => b.classList.toggle("active", b === pill));
    renderAll();
  });
});

document.querySelectorAll("#boardPills .seg-btn[data-board]").forEach((pill) => {
  pill.addEventListener("click", () => {
    activeBoard = pill.dataset.board;
    document.querySelectorAll("#boardPills .seg-btn").forEach((b) => b.classList.toggle("active", b === pill));
    renderAll();
  });
});

document.querySelectorAll("#quickChips .pill[data-chip]").forEach((pill) => {
  pill.addEventListener("click", () => {
    activeChip = pill.dataset.chip;
    document.querySelectorAll("#quickChips .pill").forEach((b) => b.classList.toggle("active", b === pill));
    renderContent(); updateSummaryBar();
  });
});

document.getElementById("viewCardsBtn").addEventListener("click", () => setViewMode("cards"));
document.getElementById("viewTableBtn").addEventListener("click", () => setViewMode("table"));
document.getElementById("viewBoardsBtn").addEventListener("click", () => setViewMode("boards"));

document.getElementById("selectAllVisibleBtn").addEventListener("click", () => {
  for (const it of filteredItems(viewMode !== "boards")) selectedIds.add(it.id);
  renderContent(); updateSummaryBar();
});

const clearAllFn = () => {
  for (const it of filteredItems(viewMode !== "boards")) selectedIds.delete(it.id);
  renderContent(); updateSummaryBar();
};
document.getElementById("clearAllVisibleBtn").addEventListener("click", clearAllFn);
document.getElementById("basketClearBtn").addEventListener("click", clearAllFn);

document.getElementById("copyModalCloseBtn").addEventListener("click", () => {
  document.getElementById("copyModalBackdrop").style.display = "none";
});
document.getElementById("copyModalBackdrop").addEventListener("click", (e) => {
  if (e.target === e.currentTarget) e.currentTarget.style.display = "none";
});
document.getElementById("searchBox").addEventListener("input", () => {
  renderContent(); updateSummaryBar();
});
document.getElementById("copyRescanBtn").addEventListener("click", () => {
  copyText("更新榜单：请执行 ani-market-radar 的 market-scan --html（覆盖番茄全 74 分类子榜与起点、晋江），汇报各榜结果与趋势后待我选择分析范围。", "已复制重新扫榜指令");
});
document.getElementById("copyAnalysisBtn").addEventListener("click", () => {
  const chosen = filteredItems(viewMode !== "boards").filter((i) => selectedIds.has(i.id));
  const ids = chosen.map((i) => i.id).join(",");
  const text = [
    "请基于以下我勾选的 " + chosen.length + " 本公开榜单作品（快照 " + DATA.capturedAt + "），执行 ani-market-radar 的扫榜分析（输出 overview、2–4 个 genres 与恰好 4 张 feelCards 的严格 JSON，并注明不是成功保证、绝不模仿榜单作品）：",
    "",
    ...chosen.map((i) => "- [" + (PLATFORM_LABELS[i.platform] || i.platform) + (i.channel ? "·" + CHANNEL_LABELS[i.channel] : "") + "] #" + i.rank + " 《" + i.title + "》 / " + [i.author || "作者未公开", i.category, formatRead(i), i.wordCount, i.tags && i.tags.length ? "标签:" + i.tags.slice(0, 4).join("/") : null].filter(Boolean).join(" · ")),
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

renderAll();
</script>
</body>
</html>
`;
}
