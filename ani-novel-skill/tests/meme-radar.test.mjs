import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { scanMemes } from "../scripts/lib/meme-radar.mjs";
import { windowStart } from "../scripts/lib/meme-sources.mjs";
import { listNovelDiskFiles, loadState } from "../scripts/lib/novel-store.mjs";

const root = fileURLToPath(new URL("../scripts/", import.meta.url));
const cli = (file, args, error) => {
  const run = spawnSync(process.execPath, [path.join(root, file), ...args], { encoding: "utf8" });
  assert.equal(run.status === 0, !error, run.stderr + run.stdout.slice(0, 100));
  const result = JSON.parse(error ? run.stderr : run.stdout);
  if (error) assert.equal(result.code, error);
  return result;
};
const novel = (...args) => cli("novel_cli.mjs", args);
const meme = (args, error) => cli("meme_cli.mjs", args, error);
const url = "https://www.douyin.com/video/123";
const timestamp = () => new Date().toISOString();
const sample = () => ({ platform: "douyin", title: "摸鱼新姿势", url, observedAt: timestamp() });
const options = { platforms: ["douyin", "xiaohongshu"], days: 2, timeout: 800, source: "auto" };
const adaptation = "伙计给迟到的掌柜也记了一笔误工钱";
const temp = async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "ani-meme-"));
  t.after(async () => {
    assert.equal(path.dirname(dir), path.resolve(os.tmpdir()));
    assert.ok(path.basename(dir).startsWith("ani-meme-"));
    await rm(dir, { recursive: true, force: true });
  });
  return dir;
};

test("calendar boundaries use Asia/Shanghai, not the host timezone", () => {
  assert.equal(windowStart(Date.parse("2026-12-31T16:01:00Z"), 1), Date.parse("2026-12-31T16:00:00Z"));
  assert.equal(windowStart(Date.parse("2026-12-31T15:59:59Z"), 2), Date.parse("2026-12-29T16:00:00Z"));
});

test("SearXNG sends only the public term, enforces platform origin and separates undated data", async () => {
  const requests = [];
  const fetcher = async (input, init) => {
    requests.push({ url: new URL(input), init });
    if (input.searchParams.get("q").includes("xiaohongshu")) return new Response("", { status: 403 });
    return Response.json({ results: [
      { title: "<b>开会摸鱼</b> - 抖音", content: "不采集任何原文", url: url + "?tracking=abc#foo", publishedDate: timestamp() },
      { title: "摸鱼去", url: "https://douyin.com.example.org/123", publishedDate: timestamp() },
      { title: "摸鱼吗", url: "https://www.xiaohongshu.com/abc", publishedDate: timestamp() },
      { title: "摸鱼太开心", url: "javascript:alert(1)", publishedDate: timestamp() },
      { title: "摸鱼日记", url },
      { title: "摸鱼日常", url, publishedDate: "1990-01-01T00:00:00Z" },
      { title: "摸鱼假数据", url, publishedDate: "2099-01-01T00:00:00Z" },
    ] });
  };
  const result = await scanMemes(null, { ...options, days: 1, source: "searxng", searxng: "http://localhost:8080/meta/search/",
    query: "摸鱼", scene: "未公开的故事设定" }, fetcher);
  assert.equal(requests.length, 2);
  for (const { url, init } of requests) {
    assert.equal(url.pathname, "/meta/search");
    assert.equal(url.searchParams.get("format"), "json");
    assert.equal(url.searchParams.get("time_range"), "day");
    assert.match(url.searchParams.get("q"), /^site:(douyin|xiaohongshu)\.com 摸鱼$/);
    assert.equal(init.redirect, "error");
    assert.deepEqual(Object.keys(init.headers), ["accept"]);
  }
  assert.equal(result.cards.length, 1);
  assert.equal(result.cards[0].title, "开会摸鱼");
  assert.equal(result.cards[0].evidence[0].url, url);
  assert.equal(result.sources[1].reason, "HTTP_403");
  assert.equal(result.unverified.length, 1);
  assert.equal(result.counts.outOfWindow, 2);
  assert.equal(result.saved, false);
  assert.doesNotMatch(JSON.stringify(result), /不采集任何原文|未公开的故事设定|tracking/);
});

test("auto uses SearXNG first, tolerates partial failures and merges mirrors by platform", async () => {
  const requests = [];
  const fetcher = async input => {
    requests.push(String(input));
    if (String(input).startsWith("http://localhost")) throw new DOMException("timeout", "TimeoutError");
    if (String(input).includes("summary.json")) return Response.json({ boards: [
      { platform: "douyin", items: [{ title: "下班，打副本！", url, best_rank: 3, last_seen: timestamp() }] },
      { platform: "xiaohongshu", items: [{ title: "下班打副本", url: "https://www.xiaohongshu.com/explore/1?tracking=test", best_rank: 9, last_seen: timestamp() }] },
    ] });
    return Response.json({ boards: [
      { platform: "douyin", ok: true, fetched_at: timestamp(), items: [
        { title: "下班打副本", url, rank: 1 }, { title: "摸鱼社死", url, rank: 3 },
        { title: "心梗去世", url }, { title: "警方通报摸鱼事件", url }, { title: "地震发生", url },
      ] },
      { platform: "xiaohongshu", ok: false, items: [] },
    ] });
  };
  const result = await scanMemes(null, { ...options, scene: "家庭 群像", searxng: "http://localhost:8080" }, fetcher);
  assert.ok(requests[0].startsWith("http://localhost:8080/search?"));
  assert.equal(result.sources[0].reason, "TIMEOUT");
  assert.equal(result.sources.find(s => s.source === "latest" && s.platform === "xiaohongshu").reason, "BOARD_UNAVAILABLE");
  assert.equal(result.cards.length, 2);
  assert.equal(result.cards[0].angle, "游戏错位");
  assert.equal(result.cards[0].evidence.length, 2);
  assert.equal(result.cards[0].evidence[1].rank, 9);
  assert.doesNotMatch(JSON.stringify(result.cards), /tracking|通报|去世/);
});

test("offline-only import, filters, stable IDs, new coinages and no overwrite on empty or failed scans", async t => {
  const dir = await temp(t);
  novel("init", dir);
  const book = { dir, ...await loadState(dir) };
  const fromFile = path.join(dir, "input.json");
  const snapshot = path.join(dir, book.layout.memeRadarDir, "latest.json");
  const input = [sample(), { ...sample(), title: "小熊卷棉花" }, { ...sample(), title: "社死现场", observedAt: null }];
  await writeFile(fromFile, JSON.stringify({ items: input }));
  const deny = async () => { throw new Error("unexpected network"); };
  const scan = await scanMemes(book, { ...options, fromFile }, deny);
  assert.equal(scan.saved, true);
  assert.equal(scan.unverified.length, 1);
  assert.equal(scan.cards.length, 1);
  const prior = await readFile(snapshot, "utf8");
  assert.doesNotMatch(prior, /社死现场/);
  const args = ["scan", dir, "--from-file", fromFile];
  assert.deepEqual(meme(["list", dir]).cards.map(c => c.id), scan.cards.map(c => c.id));
  assert.equal(meme([...args, "--query", "另一个词"]).saved, false);
  await assert.rejects(scanMemes(book, options, deny), { code: "MEME_SOURCES_FAILED" });
  await assert.rejects(scanMemes(book, options, async () => new Response("<html>error</html>")), { code: "MEME_SOURCES_FAILED" });
  await assert.rejects(scanMemes(book, options, async () => new Response("{}", { headers: { "Content-Length": "2100000" } })), { code: "MEME_SOURCES_FAILED" });
  assert.equal(await readFile(snapshot, "utf8"), prior);
  const rare = meme([...args, "--query", "小熊卷棉花"]);
  assert.equal(rare.cards[0].angle, "关键词线索");
  assert.equal(rare.cards.length, 1);
  await writeFile(fromFile, JSON.stringify({ items: [{ ...sample(), observedAt: "1990-01-01T00:00:00Z" }] }));
  meme(args, "NO_RECENT_EVIDENCE");
  assert.equal(meme(["list", dir]).cards[0].id, rare.cards[0].id);
  await writeFile(fromFile, "[]");
  meme(args, "INVALID_IMPORT");
  for (const flags of [["--days", "0"], ["--limit", "ten"], ["--platforms", "unknown"], ["--source", "boards"], ["--typo"]]) {
    meme([...args, ...flags], "INVALID_ARGS");
  }
});

test("scene ranking promotes group misunderstandings above unrelated work slang", async () => {
  const titles = ["今天也是在摸鱼的一天", "让大家把桌子收了结果全搬走了，误会闹大了", "全家群聊听岔了闹出的乌龙"];
  const result = await scanMemes(null, { ...options, scene: "古代 客栈 群像 误会", source: "searxng", searxng: "https://search.example.org" },
    async () => Response.json({ results: titles.map(title => ({ title, url, publishedDate: timestamp() })) }));
  assert.deepEqual(new Set(result.cards.slice(0, 2).map(c => c.angle)), new Set(["听岔了", "会错意"]));
});

for (const layoutName of ["standard", "obsidian"]) {
  test(layoutName + " keeps author choices optional, book-local, chapter-local and out of audit files", async t => {
    const dir = await temp(t);
    novel("init", dir, "--layout", layoutName, "--title", "临时书");
    const { layout } = await loadState(dir);
    const statePath = path.join(dir, layout.stateRel);
    const stateBefore = await readFile(statePath, "utf8");
    const diskBefore = await listNovelDiskFiles(dir, layout);
    const file = path.join(dir, "offline.json");
    const ctx = (...args) => novel("assemble-context", dir, ...args);
    const baseline = ctx();
    await writeFile(file, JSON.stringify({ items: [sample(), { ...sample(), title: "听岔了一句话" }] }));
    const data = meme(["scan", dir, "--from-file", file]);
    assert.deepEqual(ctx(), baseline);
    const [id, other] = data.cards.map(c => c.id);
    const target = ["--chapter", "1", "--id", id];
    const pick = ["pick", dir, ...target];
    const select = [...pick, "--adapt", adaptation, "--confirm"];
    meme(select.slice(0, -1), "CONFIRM_REQUIRED");
    meme([...pick, "--adapt", data.cards[0].title + "这句照抄", "--confirm"], "INVALID_ADAPTATION");
    meme([...pick, "--adapt", "详情见 https://example.org", "--confirm"], "INVALID_ADAPTATION");
    assert.equal(meme(["show", dir]).selection, null);
    assert.equal(meme(select).adaptation, adaptation);
    meme(select, "MEME_ALREADY_SELECTED");
    assert.equal(meme(["show", dir]).selection.id, id);
    const writer = ctx("--delta", "--delta-baseline", baseline.staticDigest);
    assert.equal(writer.staticLayersOmitted, true);
    assert.equal(writer.layers.memeHint, adaptation);
    assert.equal(writer.budget.sections.memeHintChars, adaptation.length);
    assert.equal(ctx("--chapter", "2").layers.memeHint, undefined);
    assert.equal(ctx("--role", "critic").layers.memeHint, undefined);
    const prompt = (...args) => novel("build-prompt", dir, ...args).prompt;
    assert.ok(prompt().includes(adaptation));
    assert.doesNotMatch(prompt(), /摸鱼新姿势|douyin\.com|听岔了一句话/);
    for (const args of [["--role", "critic"], ["--role", "verifier"], ["--task", "repair"], ["--task", "trim"], ["--task", "expand"]]) {
      assert.ok(!prompt(...args).includes(adaptation));
    }
    assert.deepEqual(await listNovelDiskFiles(dir, layout), diskBefore);
    assert.equal(await readFile(statePath, "utf8"), stateBefore);
    meme(["clear", dir, ...target], "CONFIRM_REQUIRED");
    meme(["clear", dir, "--chapter", "1", "--id", other, "--confirm"], "MEME_NOT_SELECTED");
    assert.equal(meme(["clear", dir, ...target, "--confirm"]).cleared, true);
    assert.deepEqual(ctx(), baseline);
    await writeFile(statePath, stateBefore.replace("nextChapter: 1", "nextChapter: 2"));
    meme(select, "INVALID_MEME_CHAPTER");
  });
}

test("foreign, expired and corrupted records never inject into a book", async t => {
  const dir = await temp(t);
  novel("init", dir);
  const { layout } = await loadState(dir);
  const folder = path.join(dir, layout.memeRadarDir);
  const input = path.join(dir, "in.json");
  await writeFile(input, JSON.stringify({ items: [sample()] }));
  const { cards } = meme(["scan", dir, "--from-file", input]);
  const select = ["pick", dir, "--id", cards[0].id, "--chapter", "1", "--adapt", adaptation, "--confirm"];
  const target = path.join(folder, "latest.json");
  const snapshot = JSON.parse(await readFile(target, "utf8"));
  snapshot.cards[0].evidence[0].observedAt = "2001-01-01T00:00:00Z";
  await writeFile(target, JSON.stringify(snapshot));
  assert.equal(meme(["list", dir]).expired.length, 1);
  meme(select, "STALE_MEME");
  snapshot.novelId = "another-book";
  await writeFile(target, JSON.stringify(snapshot));
  meme(select, "INVALID_MEME_SNAPSHOT");
  for (const raw of ["{", JSON.stringify({ novelId: "another-book", chapter: 1, status: "approved", id: cards[0].id, adaptation })]) {
    await writeFile(path.join(folder, "chapter-001.json"), raw);
    meme(["show", dir], "INVALID_MEME_SELECTION");
    const ctx = novel("assemble-context", dir);
    assert.equal(ctx.layers.memeHint, undefined);
    assert.ok(ctx.budget.dropped.some(d => d.reason === "INVALID_MEME_SELECTION"));
  }
});

test("a redirected radar directory cannot write into another book", async t => {
  const rootDir = await temp(t);
  const dir = path.join(rootDir, "book");
  const other = path.join(rootDir, "other");
  await mkdir(other);
  novel("init", dir);
  const { layout } = await loadState(dir);
  await symlink(other, path.join(dir, layout.memeRadarDir), "junction");
  const file = path.join(rootDir, "offline.json");
  await writeFile(file, JSON.stringify({ items: [sample()] }));
  meme(["scan", dir, "--from-file", file], "UNSAFE_MEME_PATH");
  assert.deepEqual(await readdir(other), []);
});

test("fresh cross-platform coinages are leads, mirrors do not count, and expired evidence drops out", async t => {
  const dir = await temp(t);
  novel("init", dir);
  const { layout } = await loadState(dir);
  const file = path.join(dir, "new.json");
  const first = { ...sample(), title: "云朵溜冰鞋" };
  const second = { ...first, platform: "xiaohongshu", url: "https://www.xiaohongshu.com/explore/234" };
  const scan = () => meme(["scan", dir, "--from-file", file]);
  await writeFile(file, JSON.stringify({ items: [first, first] }));
  assert.equal(scan().cardCount, 0);
  await writeFile(file, JSON.stringify({ items: [first, second] }));
  const card = scan().cards[0];
  assert.equal(card.angle, "跨平台线索");
  assert.equal(card.evidence.length, 2);
  const saved = path.join(dir, layout.memeRadarDir, "latest.json");
  const snapshot = JSON.parse(await readFile(saved, "utf8"));
  snapshot.cards[0].evidence[0].observedAt = "2000-01-01T00:00:00Z";
  await writeFile(saved, JSON.stringify(snapshot));
  assert.equal(meme(["list", dir, "--platforms", "douyin"]).cards.length, 0);
  assert.equal(meme(["list", dir]).cards[0].evidence.length, 1);
  snapshot.cards[0].title = "换过标题";
  await writeFile(saved, JSON.stringify(snapshot));
  meme(["list", dir], "INVALID_MEME_SNAPSHOT");
});
