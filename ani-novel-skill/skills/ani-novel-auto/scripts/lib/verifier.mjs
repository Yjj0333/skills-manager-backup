// Critic -> limited second-pass Verifier merge.
// Only matters for real high/critical findings or a non-accepted verdict; never edits prose.

import { CliError } from "./common.mjs";

const HIGH_RISK = new Set(["critical", "high"]);

export function normalizeCriticIssues(review) {
  const issues = Array.isArray(review?.issues) ? review.issues : [];
  return issues.map((issue, i) => ({
    ...(issue && typeof issue === "object" ? issue : { problem: String(issue ?? "") }),
    id: String(issue?.id ?? `I${i + 1}`),
  }));
}

export function highRiskIssues(review) {
  return normalizeCriticIssues(review).filter((it) => HIGH_RISK.has(String(it.severity ?? "").toLowerCase()));
}

export function needsVerifier(review) {
  if (!review || typeof review !== "object") return false;
  const issues = normalizeCriticIssues(review);
  if (issues.length === 0) return false;
  return review.verdict !== "accepted" || issues.some((it) => HIGH_RISK.has(String(it.severity ?? "").toLowerCase()));
}

function extractVerdicts(input) {
  let value = input;
  if (typeof value === "string") {
    try { value = JSON.parse(value); } catch { throw new CliError("VERIFIER_FORMAT_INVALID", "Verifier 输入不是有效 JSON。"); }
  }
  let raw = null;
  if (Array.isArray(value)) raw = value;
  else if (value && typeof value === "object") {
    for (const key of ["verdicts", "items", "results", "verifications", "reviews"]) {
      if (Array.isArray(value[key])) { raw = value[key]; break; }
    }
    if (raw === null && (typeof value.id === "string" || typeof value.verdict === "string")) raw = [value];
  }
  if (!Array.isArray(raw)) throw new CliError("VERIFIER_FORMAT_INVALID", "Verifier 输出必须是数组，或包含 verdicts/items/results 数组的对象。");
  return raw.map((x, i) => {
    if (!x || typeof x !== "object") return null;
    const id = String(x.id ?? "").trim();
    const verdict = String(x.verdict ?? "").trim().toLowerCase();
    if (!id || !["confirmed", "dismissed"].includes(verdict)) return null;
    return {
      id,
      verdict,
      reason: String(x.reason ?? "").trim().slice(0, 160),
      minimalFix: String(x.minimalFix ?? x.fix ?? x.geminiFix ?? "").trim().slice(0, 240),
    };
  }).filter(Boolean);
}

/**
 * Apply a Verifier output to a Critic review.
 * Coverage rule: every critical/high issue must be explicitly judged; overall matched >= ceil(50%).
 * Missing non-high-risk issues default to conservative confirmed (never silently auto-fixed away).
 */
export function applyVerifierToCritic(review, verifierInput) {
  if (!review || typeof review !== "object" || Array.isArray(review)) {
    throw new CliError("CRITIC_INVALID", "Critic 文件必须是 JSON 对象。");
  }
  const issues = normalizeCriticIssues(review);
  if (issues.length === 0) {
    return {
      review: { ...review },
      summary: {
        originalVerdict: review.verdict ?? null,
        finalVerdict: review.verdict ?? null,
        totalIssues: 0,
        matched: 0,
        confirmed: 0,
        dismissed: 0,
        coverage: 1,
        missingHighCritical: [],
        missingDefaultConfirmed: [],
        verdicts: [],
        note: "Critic 未列出 issues，无需二审映射。",
      },
    };
  }
  const rawVerdicts = extractVerdicts(verifierInput);
  const vMap = new Map(rawVerdicts.map((v) => [v.id, v]));
  // Duplicate ids in verifier: last write wins like a normal map; duplicate critic ids are rejected.
  const seenIssueIds = new Set();
  for (const it of issues) {
    if (seenIssueIds.has(it.id)) throw new CliError("CRITIC_INVALID", `Critic issues 存在重复 id：${it.id}`);
    seenIssueIds.add(it.id);
  }
  const matched = issues.filter((it) => vMap.has(it.id)).length;
  const missingHighRisk = issues.filter((it) => HIGH_RISK.has(String(it.severity ?? "").toLowerCase()) && !vMap.has(it.id)).map((it) => it.id);
  const requiredMatched = Math.ceil(issues.length * 0.5);
  if (missingHighRisk.length > 0 || matched < requiredMatched) {
    throw new CliError(
      "VERIFIER_COVERAGE_INSUFFICIENT",
      `Verifier 覆盖不足：${matched}/${issues.length} 条已核验` + (missingHighRisk.length ? `，缺少 critical/high 的裁决：${missingHighRisk.join("、")}` : "") + `（至少需要覆盖 ${requiredMatched} 条且全部 high/critical）。`,
      { total: issues.length, matched, requiredMatched, missingHighCritical: missingHighRisk, missingIssues: issues.filter((it) => !vMap.has(it.id)).map((it) => it.id) },
    );
  }

  const confirmed = [];
  const dismissed = [];
  const missingDefaultConfirmed = [];
  for (const issue of issues) {
    let v = vMap.get(issue.id);
    if (!v) {
      v = { id: issue.id, verdict: "confirmed", reason: "复核未单列此项，保守保留初审意见", minimalFix: String(issue.fixDirection ?? issue.suggestedFix ?? "").slice(0, 240) };
      missingDefaultConfirmed.push(issue.id);
    }
    if (v.verdict === "dismissed") {
      dismissed.push({ id: issue.id, severity: issue.severity ?? null, rule: issue.category ?? issue.rule ?? null, reason: v.reason || "原文/上下文不构成真实问题" });
      continue;
    }
    confirmed.push({
      ...issue,
      verifyStatus: "confirmed",
      verifyReason: v.reason || "复核属实，建议最小局部修改",
      ...(v.minimalFix ? { fixDirection: v.minimalFix } : {}),
    });
  }

  let finalVerdict = String(review.verdict ?? "");
  let overrideReason = null;
  if (confirmed.length === 0 && review.verdict !== "accepted") {
    // Only overturn a negative verdict when the critic supplied the fields commit needs.
    if (review.continuityDelta && review.actualTension) {
      finalVerdict = "accepted";
      overrideReason = "所有初审 issues 均被 Verifier 驳回，且 Critic 已提供 continuityDelta/actualTension；按放行优先视为通过。";
    } else {
      overrideReason = "所有初审 issues 均被驳回，但 Critic 缺少 continuityDelta/actualTension，保留原裁决等待重新验收。";
    }
  } else if (review.verdict === "accepted" && confirmed.some((it) => HIGH_RISK.has(String(it.severity ?? "").toLowerCase()))) {
    finalVerdict = confirmed.some((it) => it.severity === "critical") ? "replan" : "repair";
    overrideReason = "Critic 原判 accepted，但 Verifier 确认存在 high/critical 问题，降级为 " + finalVerdict + " 先行修复。";
  }
  const merged = {
    ...review,
    ...(finalVerdict !== review.verdict ? { verdict: finalVerdict } : {}),
    issues: confirmed,
    verification: {
      originalVerdict: review.verdict ?? null,
      finalVerdict,
      confirmed: confirmed.map((x) => x.id),
      dismissed: dismissed.map((x) => x.id),
      overrideReason,
    },
  };
  const summary = {
    originalVerdict: review.verdict ?? null,
    finalVerdict,
    totalIssues: issues.length,
    matched,
    requiredMatched,
    coverage: Number((matched / issues.length).toFixed(3)),
    confirmed: confirmed.length,
    dismissed: dismissed.length,
    missingHighCritical: [],
    missingDefaultConfirmed,
    overrideReason,
    confirmedIds: confirmed.map((x) => x.id),
    dismissedDetails: dismissed,
    verdicts: rawVerdicts,
  };
  return { review: merged, summary };
}
