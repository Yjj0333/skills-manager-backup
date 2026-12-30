// Read-only recommendations. No locks, status writes, prompt generation or model calls.
import { readdir } from "node:fs/promises";
import path from "node:path";
import { CliError, contentHash, parseFrontmatter, readOptional } from "./common.mjs";
import { chapterPlanNumbers, loadState } from "./novel-store.mjs";
import { chapterHashesFor, peekAutoVolume } from "./auto-volume.mjs";
import { parseYaml } from "./simple-yaml.mjs";

const PLAN = "ani-novel-plan";
const AUTO = "ani-novel-auto";
const DRAFT = "ani-novel-draft";
const PUBLISH = "ani-novel-publish";
const REVIEW_LABELS = { golden3: "黄金三章诊断", batch: "批次跨章审查", volume: "卷末跨章审查" };

function option(skill, action, copyablePrompt) {
  return { skill, action, copyablePrompt };
}

function recommend(currentState, recommendedSkill, action, reason, copyablePrompt, alternatives = []) {
  return { ok: true, currentState, recommendedSkill, action, reason, copyablePrompt, alternatives };
}

async function filesIn(dir, pattern) {
  try {
    return (await readdir(dir, { withFileTypes: true }))
      .filter((e) => e.isFile() && pattern.test(e.name)).map((e) => e.name).sort();
  } catch (err) {
    if (err.code === "ENOENT") return [];
    throw err;
  }
}

async function pendingProposal(dir) {
  for (const file of await filesIn(dir, /\.ya?ml$/i)) {
    const proposal = parseYaml(await readOptional(path.join(dir, file)) ?? "");
    if (proposal?.status === "proposed") return proposal.id || path.parse(file).name;
  }
  return null;
}

// Legacy Markdown, prompt files and auto-volume's own reports carry no manual
// decision. Only a complete, typed snapshot can block or release a milestone.
function manualReview(raw, state) {
  const { frontmatter: m, body } = parseFrontmatter(raw);
  if (!m || !body.trim() || typeof m.scope !== "string" || !Object.hasOwn(REVIEW_LABELS, m.scope) ||
      m.volume !== state.currentVolume || typeof m.passed !== "boolean" ||
      !Number.isSafeInteger(m.from) || !Number.isSafeInteger(m.to) ||
      m.from < 1 || m.to < m.from || m.to >= state.nextChapter ||
      (m.scope === "golden3" && (m.from !== 1 || m.to !== 3)) ||
      typeof m.reviewedAt !== "string" || !Number.isFinite(Date.parse(m.reviewedAt)) ||
      !m.chapterHashes || typeof m.chapterHashes !== "object" || Array.isArray(m.chapterHashes)) return null;
  const hashes = Object.entries(m.chapterHashes);
  if (hashes.length !== m.to - m.from + 1 || !hashes.every(([key, hash]) =>
    String(Number(key)) === key && Number.isSafeInteger(Number(key)) &&
    Number(key) >= m.from && Number(key) <= m.to && typeof hash === "string" && /^[a-f0-9]{64}$/.test(hash)
  )) return null;
  return m;
}

async function reviewIndex(novelDir, state, layout) {
  const dir = path.join(novelDir, layout.reviewsDir);
  const latest = new Map();
  for (const file of await filesIn(dir, /\.md$/i)) {
    const m = manualReview(await readOptional(path.join(dir, file)), state);
    if (!m) continue;
    const key = reviewKey(m);
    const time = Date.parse(m.reviewedAt);
    // Files are sorted, so the lexically last filename breaks timestamp ties.
    if (!latest.has(key) || latest.get(key).time <= time) latest.set(key, { ...m, file, time });
  }
  const records = [...latest.values()].sort((a, b) => b.time - a.time);
  if (!records.length) return { latest };
  const chapters = new Set(records.flatMap((m) => Object.keys(m.chapterHashes).map(Number)));
  const hashes = await chapterHashesFor(novelDir, layout, chapters);
  for (const m of records) {
    m.current = Object.entries(m.chapterHashes).every(([ch, hash]) => hashes[ch] === hash);
  }
  return {
    latest,
    blocked: records.find((m) => m.current && !m.passed),
    stale: records.find((m) => !m.current && !m.passed) ?? records.find((m) => !m.current),
  };
}

function reviewKey({ scope, from, to }) {
  return `${scope}:${from}-${to}`;
}

function reviewStep(current, { scope, from, to }, stale = false) {
  const label = REVIEW_LABELS[scope];
  const range = `第 ${from}–${to} 章`;
  const reason = stale ? `${range}正文已变化，原${label}失效。` : `${range}已提交，尚未完成${label}。`;
  return scope === "golden3"
    ? recommend(current, DRAFT, "golden3-audit", reason, "请运行 golden3-audit，完成黄金三章诊断并保存最终报告。")
    : recommend(current, PUBLISH, `review-${scope}`, reason, `请按 05 对${range}做${label}，核验证据并保存最终报告。`);
}

function autoStep(current, state, next) {
  const chapter = next.chapter ?? next.cursor.chapter;
  const range = `第 ${next.from}–${next.to} 章`;
  const actions = {
    write: `用 next --with-context 继续写第 ${chapter} 章，独立验收后提交，按授权直跑。`,
    repair: `依照预检和验收意见修复第 ${chapter} 章，重新预检并验收后继续。`,
    review: `对${range}派只读子智能体复审，核验证据后提交 review。`,
    fix_review: `按复审报告局部修复${range}，sync-upload 后立即重审。`,
    upload: `用 auto-volume upload 补齐第 ${chapter} 章本地上传版与运行记录。`,
    close: "执行 auto-volume close 生成卷报，停下等我抽检。",
    paused: "查看暂停原因，等我确认后再恢复整卷自动写作。",
    blocked: next.pausedReason === "REVIEW_STRUCTURAL_BLOCKED"
      ? "查看结构性复审报告，等我决定修复方案后重审，不直接 resume。"
      : "查看报告和 lastIssues，先处理阻断，禁止跳过门禁。",
    awaiting_author: "查看卷末报告并列出抽检项，等我确认。",
  };
  const alternatives = [];
  if (next.action === "awaiting_author") {
    alternatives.push(option(PUBLISH, "audit-upload", "请做交付前自检并准备导出。"));
    if (state.phase !== "completed") alternatives.push(option(PLAN, "advance-volume", "抽检确认后，请手动推进下一卷并准备卷计划。"));
  }
  const detail = next.pausedReason ? `（${next.pausedReason}）` : "";
  return recommend(`${current}，auto-volume ${next.action}${detail}`, AUTO, next.action,
    next.reason ?? next.message ?? `整卷自动仍在授权范围内，当前动作是 ${next.action}。`,
    actions[next.action], alternatives);
}

export async function workflowNext(novelDir) {
  let project;
  try {
    project = await loadState(novelDir);
  } catch (err) {
    if (err.code !== "NOVEL_NOT_FOUND") throw err;
    return recommend("未初始化", PLAN, "init", "尚未检测到作品状态文件。", "请在独立小说目录初始化项目，建书时提示我选择文风卡和规则卡并开始立项。", [
      option("ani-market-radar", "market-scan", "先更新榜单并确认分析范围。"),
      option("ani-novel-deconstruct", "split-reference", "先拆解参考书，提炼可迁移的结构机制。"),
    ]);
  }

  const { state, layout } = project;
  const { currentVolume: volume, nextChapter: chapter, phase, confirmedPlan } = state;
  if (!["discovery", "writing", "completed"].includes(phase) ||
      ![volume, chapter].every((n) => Number.isSafeInteger(n) && n > 0)) {
    throw new CliError("STATE_INVALID", "作品阶段、当前卷号或下一章编号无效。");
  }
  const current = `${phase}，第 ${volume} 卷，下一章第 ${chapter} 章`;
  const auto = await peekAutoVolume(novelDir, state, layout);
  if (auto) return autoStep(current, state, auto);

  const { latest, blocked, stale } = await reviewIndex(novelDir, state, layout);
  if (blocked) {
    const range = `第 ${blocked.from}–${blocked.to} 章`;
    return recommend(current, DRAFT, "repair-review",
      `${REVIEW_LABELS[blocked.scope]}仍有阻断，见 ${blocked.file}。`,
      `请按 ${blocked.file} 定向修复${range}的阻断项，验收后重做同范围审查。`);
  }
  const proposal = await pendingProposal(path.join(novelDir, layout.adaptationsDir));
  if (proposal) {
    return recommend(current, "ani-novel-deconstruct", "approve-adaptation", `迁移提案 ${proposal} 等待作者审批。`,
      `请展示提案 ${proposal} 的原创性检查与审批选项，等我决定。`);
  }
  // After a targeted repair, recheck the exact range even if the book is complete.
  if (stale && !stale.passed) return reviewStep(current, stale, true);
  if (phase === "completed") {
    return recommend(current, PUBLISH, "audit-upload", "作品已完结，可做终卷自检、导出或准备发布计划。",
      "请做终卷自检并导出完本 TXT，真实发布前另行确认。");
  }
  if (state.approvalMode === "autonomous_opening" && chapter <= 3) {
    return recommend(current, AUTO, "autonomous_opening", "仍处于已授权的自动开篇范围。",
      `请补齐缺少的开书资产，从第 ${chapter} 章续跑，写完第 3 章即停并切回 milestone。`);
  }

  const long = state.scope !== "short";
  const read = (rel) => readOptional(path.join(novelDir, rel));
  const required = [layout.blueprintRel, layout.ledgerRel, ...(long ? [layout.bookCurveRel] : [])];
  const assets = await Promise.all(required.map(read));
  const missing = required.filter((_, i) => !assets[i]?.trim());
  const [plan, curveRaw] = long ? await Promise.all([read(layout.volumePlanRel(volume)), read(layout.volumeCurveRel(volume))]) : [];
  const cards = chapterPlanNumbers(plan).sort((a, b) => a - b);
  const first = cards[0];
  const last = cards.at(-1);
  const atEnd = long && last !== undefined && chapter === last + 1;
  const confirmed = confirmedPlan?.volume === volume && plan && curveRaw &&
    confirmedPlan.planSha256 === contentHash(plan) && confirmedPlan.curveSha256 === contentHash(curveRaw);
  const golden = { scope: "golden3", from: 1, to: 3 };
  const needsGolden = chapter === 4 && !latest.get(reviewKey(golden))?.current;
  const autoOption = option(AUTO, "auto-volume preflight",
    `请在第 ${volume} 卷计划确认后检查整卷自动条件，等我授权再启动。`);
  if (phase !== "writing" || missing.length || (long && (!confirmed || !cards.length))) {
    const alternatives = [];
    if (needsGolden) {
      const step = reviewStep(current, golden);
      alternatives.push(option(step.recommendedSkill, step.action, step.copyablePrompt));
    }
    if (long && (chapter === first || (first === undefined && chapter === 1))) alternatives.push(autoOption);
    const needsCardChoice = phase === "discovery" && state.ruleCards === undefined;
    const baseReason = missing.length ? `尚缺 ${missing.join("、")}。`
      : phase === "discovery" ? "立项尚未完成。" : "当前卷计划或曲线缺失、未确认或确认后已变化。";
    const reason = needsCardChoice
      ? (phase === "discovery" && !missing.length ? "立项尚未完成，尚未提示作者选择文风卡与规则卡。" : `${baseReason}尚未提示作者选择文风卡与规则卡。`)
      : baseReason;
    const promptPrefix = needsCardChoice ? "先提示我选择文风卡和规则卡（或暂不启用），再" : "请";
    return recommend(current, PLAN, long ? "confirm-plan" : "complete-blueprint", reason,
      long ? `${promptPrefix}补齐大纲、当前卷章节卡与曲线，等我确认后运行 sync-hashes --confirm-plan。` : `${promptPrefix}完成短篇总纲和台账并进入写作阶段。`, alternatives);
  }

  if (needsGolden) return reviewStep(current, golden);
  if (stale) return reviewStep(current, stale, true);
  const completed = chapter - (first ?? 1);
  const milestone = atEnd ? { scope: "volume", from: first, to: last }
    : completed > 0 && completed % 10 === 0 ? { scope: "batch", from: chapter - 10, to: chapter - 1 } : null;
  if (milestone && !latest.has(reviewKey(milestone))) return reviewStep(current, milestone);
  if (atEnd) {
    return recommend(current, PLAN, "advance-volume", "当前卷已审查通过，需作者抽检后决定卷推进。",
      "请列出卷末抽检项，等我确认后推进下一卷。", [option(PUBLISH, "set-phase", "请按终卷流程核对完结条件。")]);
  }
  const points = long ? parseYaml(curveRaw)?.points : null;
  if (long && (!cards.includes(chapter) || !Array.isArray(points) || !points.some((p) => p?.chapter === chapter))) {
    return recommend(current, PLAN, "complete-plan", `第 ${chapter} 章缺少章节卡或张力节点。`,
      `请补齐第 ${chapter} 章规划并重新确认当前卷。`);
  }
  return recommend(current, DRAFT, "write-chapter", `第 ${chapter} 章可以进入写作与独立验收。`,
    `请写第 ${chapter} 章，完成预检、独立验收和提交后停下。`, long && chapter === first ? [autoOption] : []);
}
