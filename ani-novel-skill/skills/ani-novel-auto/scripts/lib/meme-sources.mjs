// Bounded public metadata only. No cookies, post bodies, comments or book data.
import { readFile, stat } from "node:fs/promises";
import { CliError } from "./common.mjs";

export const PLATFORMS = {
  douyin: "douyin.com",
  xiaohongshu: "xiaohongshu.com",
  weibo: "weibo.com",
};
const LATEST = "https://solarhell.github.io/hot-search-crawler/latest.json";
const ARCHIVE = "https://raw.githubusercontent.com/solarhell/hot-search-crawler/main/data";
const MAX_BYTES = 2_000_000;
const DAY = 86400000;

function chinaDate(time) {
  return new Date(time + 8 * 3600000).toISOString().slice(0, 10);
}

// Calendar days inclusive of today, China Standard Time.
export function windowStart(now, days) {
  return Date.parse(chinaDate(now - (days - 1) * DAY) + "T00:00:00+08:00");
}

async function getJson(url, timeout, fetcher) {
  const res = await fetcher(url, {
    headers: { accept: "application/json" }, redirect: "error", signal: AbortSignal.timeout(timeout),
  });
  if (!res.ok) throw new Error("HTTP_" + res.status);
  if (!res.body || Number(res.headers.get("content-length")) > MAX_BYTES) throw new Error("BAD_SIZE");
  const chunks = [];
  let size = 0;
  for await (const chunk of res.body) {
    size += chunk.length;
    if (size > MAX_BYTES) throw new Error("BAD_SIZE");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8").replace(/^\uFEFF/, ""));
}

function searchUrl(instance, platform, query, days) {
  let url;
  try { url = new URL(instance); } catch { /* handle below */ }
  if (!url || !["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new CliError("INVALID_ARGS", "请指定可信 SearXNG 服务的 HTTP(S) 地址，不带凭据、参数或片段。");
  }
  url.pathname = url.pathname.replace(/\/(?:search\/?)?$/, "") + "/search";
  url.search = new URLSearchParams({
    q: "site:" + PLATFORMS[platform] + " " + (query || "热梗 流行语"),
    format: "json", language: "zh-CN", time_range: days === 1 ? "day" : "week",
  });
  return url;
}

function cleanUrl(raw, platform) {
  if (typeof raw !== "string" || raw.length > 2048 || !Object.hasOwn(PLATFORMS, platform)) return null;
  let url;
  try { url = new URL(raw); } catch { return null; }
  const host = PLATFORMS[platform];
  if (!["http:", "https:"].includes(url.protocol) || url.port || url.username || url.password ||
      !(url.hostname === host || url.hostname.endsWith("." + host))) return null;
  url.protocol = "https:";
  url.hash = "";
  // Keep just the public search term. Drop signatures, tracking and session parameters.
  const term = platform === "xiaohongshu" ? "keyword" : "q";
  const value = url.searchParams.get(term);
  url.search = "";
  if (value && value.length <= 100 && /search|weibo/.test(url.pathname)) url.searchParams.set(term, value);
  return url.href;
}

function row(item, platform, source, timestamp) {
  const url = cleanUrl(item?.url, platform);
  if (!url || typeof item.title !== "string" || item.title.length > 300) return null;
  const title = item.title.normalize("NFKC").replace(/<[^>]*>/g, "").replace(/[\p{Cc}\p{Cf}]/gu, "")
    .replace(/\s*[-_|·]\s*(?:抖音|小红书|微博)(?:搜索|热搜)?\s*$/, "").replace(/\s+/g, " ").trim();
  if (title.length < 2 || title.length > 65 || /https?:|[<>]|@\S|1[3-9]\d{9}/i.test(title)) return null;
  const ms = typeof timestamp === "string" && /^\d{4}-\d\d-\d\d[T ]\d\d:\d\d.*(?:Z|[+-]\d\d:?\d\d)$/i.test(timestamp)
    ? Date.parse(timestamp) : NaN;
  const rank = source === "daily" ? item.best_rank : item.rank;
  return {
    platform, title, url, source, observedAt: Number.isFinite(ms) ? new Date(ms).toISOString() : null,
    ...(Number.isSafeInteger(rank) && rank > 0 && source !== "searxng" ? { rank } : {}),
  };
}

async function importRows(file, platforms) {
  const meta = typeof file === "string" ? await stat(file) : null;
  if (!meta?.isFile() || meta.size > MAX_BYTES) {
    throw new CliError("INVALID_IMPORT", "需要不超过 2 MB 的本地 JSON 文件。");
  }
  let data;
  try { data = JSON.parse((await readFile(file, "utf8")).replace(/^\uFEFF/, "")); }
  catch { throw new CliError("INVALID_IMPORT", "无法读取 JSON 素材。"); }
  if (!Array.isArray(data?.items)) throw new CliError("INVALID_IMPORT", "素材须含 items 数组。");
  const rows = data.items.filter(i => platforms.includes(i?.platform))
    .map(i => row(i, i.platform, "import", i.observedAt ?? data.observedAt)).filter(Boolean);
  return [{ source: "import", rows, status: rows.length ? "ok" : "empty" }];
}

function failure(err) {
  if (err.name === "TimeoutError" || err.name === "AbortError") return "TIMEOUT";
  if (/^(HTTP_\d{3}|BAD_SIZE|BAD_FORMAT)$/.test(err.message)) return err.message;
  return err.name === "SyntaxError" ? "BAD_JSON" : "NETWORK_ERROR";
}

async function collectBoard(url, source, platforms, timeout, fetcher) {
  const data = await getJson(url, timeout, fetcher);
  if (!Array.isArray(data?.boards)) throw new Error("BAD_FORMAT");
  return platforms.map(platform => {
    const board = data.boards.find(b => b?.platform === platform);
    const info = { source, platform, feed: url };
    if (!Array.isArray(board?.items) || board.ok === false) {
      return { ...info, status: "failed", reason: "BOARD_UNAVAILABLE", rows: [] };
    }
    const rows = board.items.map(item => row(item, platform, source, source === "daily"
      ? item?.last_seen : board.fetched_at ?? data.generated_at)).filter(Boolean);
    return { ...info, status: rows.length ? "ok" : "empty", rows };
  });
}

async function collectSearch(url, platform, timeout, fetcher) {
  const data = await getJson(url, timeout, fetcher);
  if (!Array.isArray(data?.results)) throw new Error("BAD_FORMAT");
  // site: is a hint to upstream engines. Independently check each returned hostname.
  const rows = data.results.slice(0, 80).map(item => row(item, platform, "searxng", item?.publishedDate)).filter(Boolean);
  return [{ source: "searxng", platform, rows, status: rows.length ? "ok" : "empty" }];
}

export async function collectMemeSources({ fromFile, platforms, source, searxng, query, days, timeout, now }, fetcher = fetch) {
  if (fromFile) return importRows(fromFile, platforms);
  const jobs = [];
  if (source === "searxng" && !searxng) throw new CliError("INVALID_ARGS", "请设置 SEARXNG_URL 或 --searxng。");
  if (source !== "boards" && searxng) {
    for (const platform of platforms) {
      const url = searchUrl(searxng, platform, query, days);
      jobs.push({ source: "searxng", platform, run: () => collectSearch(url, platform, timeout, fetcher) });
    }
  }
  if (source !== "searxng") {
    const add = (feed, source) => jobs.push({ source, feed, run: () => collectBoard(feed, source, platforms, timeout, fetcher) });
    add(LATEST, "latest");
    for (let i = 0; i < days; i++) add(ARCHIVE + "/" + chinaDate(now - i * DAY) + "/summary.json", "daily");
  }
  const reports = [];
  // Keep source priority deterministic, even on a partial outage.
  async function worker() {
    while (jobs.length) {
      const { run, ...info } = jobs.shift();
      const index = reports.push(null) - 1;
      try { reports[index] = await run(); }
      catch (err) { reports[index] = [{ ...info, status: "failed", reason: failure(err), rows: [] }]; }
    }
  }
  await Promise.all(Array.from({ length: 4 }, worker));
  return reports.flat();
}
