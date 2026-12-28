import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { contentHash } from "../scripts/lib/common.mjs";
import { getLayout } from "../scripts/lib/novel-store.mjs";
import { stringifyYaml } from "../scripts/lib/simple-yaml.mjs";
import { workflowNext } from "../scripts/lib/workflow-next.mjs";

const cli = fileURLToPath(new URL("../scripts/novel_cli.mjs", import.meta.url));
function run(...args) {
  const { status, stdout, stderr } = spawnSync(process.execPath, [cli, ...args], { encoding: "utf8" });
  assert.equal(status, 0, stderr);
  assert.equal(stderr, "");
  return JSON.parse(stdout);
}

async function temp(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "ani-workflow-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

async function snapshot(dir) {
  const result = {};
  for (const rel of (await readdir(dir, { recursive: true })).sort()) {
    const name = path.join(dir, rel);
    const info = await stat(name);
    result[rel] = [info.mtimeMs, info.isFile() ? contentHash(await readFile(name)) : null];
  }
  return result;
}

function expectStep(value, skill, action) {
  assert.equal(value.ok, true);
  assert.equal(value.recommendedSkill, `ani-${skill}`, JSON.stringify(value));
  assert.equal(value.action, action);
  for (const key of ["currentState", "reason", "copyablePrompt"]) assert.ok(value[key].trim());
  assert.ok(Array.isArray(value.alternatives));
  for (const alt of value.alternatives) assert.deepEqual(Object.keys(alt), ["skill", "action", "copyablePrompt"]);
}

async function book(t, { layout = "standard", first = 1, last = 15, next = 1, volume = 1, short = false } = {}) {
  const root = await temp(t);
  const dir = path.join(root, "本书");
  const paths = getLayout(layout);
  const { state } = run("init", dir, "--layout", layout, "--scope", short ? "short" : "long");
  const put = (rel, text) => writeFile(path.join(dir, rel), text, "utf8");
  const save = () => put(paths.stateRel, stringifyYaml(state));
  const chapter = (n) => paths.chapterRel(n, "旧仓账本");
  const report = (file, text) => put(path.join(paths.reviewsDir, file + ".md"), text);
  Object.assign(state, { currentVolume: volume, nextChapter: next, phase: "writing" });
  await put(paths.blueprintRel, "# 总纲");
  await put(paths.ledgerRel, "version: 1\n");
  const cards = Array.from({ length: last - first + 1 }, (_, i) => first + i);
  const plan = "# 第一卷：旧仓翻盘\n" + cards.map((n) => `## 第${n}章 旧仓账本\n`).join("");
  const curve = stringifyYaml({ points: cards.map((n) => ({ chapter: n })) });
  if (!short) {
    await put(paths.bookCurveRel, "kind: book\n");
    await put(paths.volumePlanRel(volume), plan);
    await put(paths.volumeCurveRel(volume), curve);
    state.confirmedPlan = { volume, planSha256: contentHash(plan), curveSha256: contentHash(curve) };
  }
  for (let n = first; n < next; n++) await put(chapter(n), `## 第${n}章 旧仓账本\n\n掌柜翻开账册。${n}\n`);
  await save();
  async function review(scope, from, to, passed, day, name = `review-${day}`) {
    const chapterHashes = {};
    for (let n = from; n <= to; n++) chapterHashes[n] = contentHash(await readFile(path.join(dir, chapter(n)), "utf8"));
    const data = { scope, volume, from, to, passed, reviewedAt: `2026-12-${day}T00:00:00.000Z`, chapterHashes };
    await report(name, `---\n${stringifyYaml(data)}\n---\n# 最终报告\n${passed ? "通过" : "需要定向修稿"}`);
    return data;
  }
  return { root, dir, state, paths, put, save, chapter, report, review };
}

test("workflow-next: uninitialized paths are not created, invalid state is not mistaken for a new book", async (t) => {
  const root = await temp(t);
  const absent = path.join(root, "未建书");
  const out = run("workflow-next", absent);
  assert.deepEqual(Object.keys(out), ["ok", "currentState", "recommendedSkill", "action", "reason", "copyablePrompt", "alternatives"]);
  expectStep(out, "novel-plan", "init");
  assert.ok(out.copyablePrompt.includes("文风卡") && out.copyablePrompt.includes("规则卡"));
  assert.deepEqual(out.alternatives.map((x) => x.skill), ["ani-market-radar", "ani-novel-deconstruct"]);
  assert.deepEqual(await readdir(root), []);
  run("init", absent);
  const afterInit = run("workflow-next", absent);
  expectStep(afterInit, "novel-plan", "confirm-plan");
  assert.ok(afterInit.reason.includes("文风卡"));
  assert.ok(afterInit.copyablePrompt.includes("规则卡"));
  run("rule-cards", absent, "--preset", "none");
  const afterDecline = run("workflow-next", absent);
  expectStep(afterDecline, "novel-plan", "confirm-plan");
  assert.equal(afterDecline.reason.includes("文风卡"), false);
  await writeFile(path.join(absent, ".ani-novel/novel-state.yaml"), "phase: invalid\n");
  await assert.rejects(workflowNext(absent), { code: "STATE_INVALID" });
});

test("workflow-next: confirmed hashes, planning gaps, ordinary chapters, short scope and completion", async (t) => {
  const { dir, state, put, save, paths } = await book(t);
  const initial = run("workflow-next", dir);
  expectStep(initial, "novel-draft", "write-chapter");
  assert.equal(initial.alternatives[0].skill, "ani-novel-auto");
  state.nextChapter = 2;
  await save();
  assert.deepEqual((await workflowNext(dir)).alternatives, []);
  await put(paths.volumePlanRel(1), "# 作者修改了计划\n## 第2章\n");
  expectStep(await workflowNext(dir), "novel-plan", "confirm-plan");
  state.phase = "completed";
  await save();
  expectStep(await workflowNext(dir), "novel-publish", "audit-upload");
  const short = await book(t, { short: true, layout: "obsidian" });
  const next = await workflowNext(short.dir);
  expectStep(next, "novel-draft", "write-chapter");
  assert.deepEqual(next.alternatives, []);
  await short.put(short.paths.blueprintRel, "");
  expectStep(await workflowNext(short.dir), "novel-plan", "complete-blueprint");
});

test("workflow-next: authorized opening resumes only through chapter 3, then plan before golden3", async (t) => {
  const { dir, state, save } = await book(t, { next: 3 });
  const confirmed = state.confirmedPlan;
  delete state.confirmedPlan;
  state.approvalMode = "autonomous_opening";
  await save();
  expectStep(await workflowNext(dir), "novel-auto", "autonomous_opening");
  state.nextChapter = 4;
  state.approvalMode = "milestone";
  await save();
  const planning = await workflowNext(dir);
  expectStep(planning, "novel-plan", "confirm-plan");
  assert.equal(planning.alternatives[0].action, "golden3-audit");
  state.confirmedPlan = confirmed;
  await save();
  expectStep(await workflowNext(dir), "novel-draft", "golden3-audit");
});

test("workflow-next: malformed, incomplete and historical reports are silent and cannot release a milestone", async (t) => {
  const { root, dir, report } = await book(t, { next: 4, layout: "obsidian" });
  await report("legacy", "# 旧报告\n[HIGH] 手写结论");
  await report("golden3-prompt", "---\ntitle: 黄金三章\n---\n# 提示词");
  await report("broken", "---\nx: [\n---\n损坏的旧版");
  await report("partial", "---\nscope: golden3\nvolume: 1\npassed: false\n---\n没有哈希");
  await report("empty", "");
  await report("unfinished", "---\nscope: golden3\n没有结束标记");
  const before = await snapshot(root);
  const result = run("workflow-next", dir);
  expectStep(result, "novel-draft", "golden3-audit");
  assert.deepEqual(run("workflow-next", dir), result);
  assert.deepEqual(await snapshot(root), before);
});

for (const [scope, layout, volume, first, last, to, target, action] of [
  ["golden3", "obsidian", 1, 1, 15, 3, "novel-draft", "golden3-audit"],
  ["batch", "standard", 2, 7, 20, 16, "novel-publish", "review-batch"],
  ["volume", "obsidian", 1, 1, 10, 10, "novel-publish", "review-volume"],
]) {
  test(`workflow-next: ${scope} blocked → draft repair → exact re-review → release`, async (t) => {
    const { dir, put, chapter, report, review } = await book(t, { layout, volume, first, last, next: to + 1 });
    expectStep(await workflowNext(dir), target, action);
    await review(scope, first, to, true, 10, "zzz-early-pass");
    await review(scope, first, to, false, 11, "aaa-blocked");
    await report("zzz-legacy", "---\npassed: true\n---\n旧报告");
    const blocked = run("workflow-next", dir);
    expectStep(blocked, "novel-draft", "repair-review");
    assert.match(blocked.copyablePrompt, /aaa-blocked\.md/);
    await put(chapter(to), "## 定向修复\n\n修改正文。\n");
    const stale = await workflowNext(dir);
    expectStep(stale, target, action);
    assert.match(stale.reason, /失效/);
    const metadata = await review(scope, first, to, true, 12);
    const released = await workflowNext(dir);
    if (scope === "volume") expectStep(released, "novel-plan", "advance-volume");
    else expectStep(released, "novel-draft", "write-chapter");
    delete metadata.chapterHashes[first];
    await report("incomplete", `---\n${stringifyYaml({ ...metadata, passed: false, reviewedAt: "2026-12-14T00:00:00Z" })}\n---\n不完整`);
    assert.deepEqual(await workflowNext(dir), released);
    await put(chapter(first), "作者再次修改正文");
    expectStep(await workflowNext(dir), target, action);
  });
}

test("workflow-next: author approvals outrank completion, manual blockers outrank approvals, other volumes stay isolated", async (t) => {
  const { dir, put, report, review, paths, state, save } = await book(t, { next: 4, layout: "obsidian" });
  state.phase = "completed";
  await save();
  await put(`${paths.adaptationsDir}/proposal.yaml`, "id: aaa\nstatus: proposed\n");
  expectStep(await workflowNext(dir), "novel-deconstruct", "approve-adaptation");
  const data = await review("golden3", 1, 3, false, 11);
  expectStep(await workflowNext(dir), "novel-draft", "repair-review");
  await report("review-11", `---\n${stringifyYaml({ ...data, volume: 2 })}\n---\n其他卷`);
  for (const status of ["stale", "approved", "rejected"]) {
    await put(`${paths.adaptationsDir}/proposal.yaml`, `id: aaa\nstatus: ${status}\n`);
    expectStep(await workflowNext(dir), "novel-publish", "audit-upload");
  }
});

test("workflow-next: preview upload, pause, blocked plan changes, awaiting_author and abort without locks or writes", async (t) => {
  const { dir, state, paths, put, save } = await book(t);
  run("auto-volume", "start", dir, "--volume", "1", "--confirm");
  const preview = async (action) => {
    const before = await snapshot(dir);
    const value = run("workflow-next", dir);
    expectStep(value, "novel-auto", action);
    assert.deepEqual(await workflowNext(dir), value);
    assert.deepEqual(await snapshot(dir), before);
    return value;
  };
  await preview("write");
  run("auto-volume", "pause", dir);
  await preview("paused");
  run("auto-volume", "resume", dir);
  state.nextChapter = 2;
  await save();
  await preview("upload");
  await put(paths.volumePlanRel(1), "## 第1章 计划已变动\n");
  assert.match((await preview("blocked")).currentState, /PLAN_CHANGED/);
  assert.equal(run("auto-volume", "status", dir).run.status, "running");
  run("auto-volume", "abort", dir);
  expectStep(await workflowNext(dir), "novel-plan", "confirm-plan");
  const file = ".ani-novel/autorun/volume-001.yaml";
  await put(file, "volume: 1\nstatus: awaiting_author\n");
  assert.deepEqual((await preview("awaiting_author")).alternatives.map((x) => x.skill), ["ani-novel-publish", "ani-novel-plan"]);
  state.phase = "completed";
  await save();
  assert.deepEqual((await preview("awaiting_author")).alternatives.map((x) => x.skill), ["ani-novel-publish"]);
  await put(file, "volume: 1\nstatus: blocked\npausedReason: REVIEW_STRUCTURAL_BLOCKED\n");
  await preview("blocked");
  await put(file, "volume: 1\nstatus: aborted\n");
  await put(".ani-novel/autorun/volume-002.yaml", "volume: 2\nstatus: paused\n");
  expectStep(await workflowNext(dir), "novel-publish", "audit-upload");
});
