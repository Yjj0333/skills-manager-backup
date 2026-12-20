// Tension curve validation, author-edit locking, and 5-type anomaly diagnostics.

import { canonical } from "./common.mjs";

export const EMOTION_KINDS = new Set([
  "anticipation", "curiosity", "pressure", "fear",
  "exhilaration", "grief", "warmth", "relief",
]);
export const STORY_FUNCTIONS = new Set([
  "hook", "setup", "escalation", "turn", "reveal",
  "payoff", "breather", "climax", "aftermath",
]);
export const REWARD_FUNCTIONS = new Set(["turn", "reveal", "payoff"]);

export function validateTensionPoint(point, label, kind) {
  const errors = [];
  if (!point || typeof point !== "object") return [`${label} 必须是对象`];
  if (typeof point.id !== "string" || !point.id.trim()) errors.push(`${label}.id 必须非空`);
  if (!Number.isInteger(point.tension) || point.tension < 0 || point.tension > 100) errors.push(`${label}.tension 必须是 0–100 整数`);
  if (!EMOTION_KINDS.has(point.emotion?.kind)) errors.push(`${label}.emotion.kind 无效：${point.emotion?.kind}`);
  if (!Number.isInteger(point.emotion?.intensity) || point.emotion.intensity < 1 || point.emotion.intensity > 5) errors.push(`${label}.emotion.intensity 必须是 1–5 整数`);
  if (!STORY_FUNCTIONS.has(point.function)) errors.push(`${label}.function 无效：${point.function}`);
  if (kind !== "actual") {
    if (typeof point.label !== "string" || !point.label.trim()) errors.push(`${label}.label 必须非空`);
    if (typeof point.rationale !== "string" || !point.rationale.trim()) errors.push(`${label}.rationale 必须非空`);
    if (!["ai", "author"].includes(point.source)) errors.push(`${label}.source 必须是 ai 或 author`);
    if (typeof point.locked !== "boolean") errors.push(`${label}.locked 必须是布尔值`);
  }
  if (kind === "book" && (!Number.isInteger(point.progress) || point.progress < 0 || point.progress > 100)) {
    errors.push(`${label}.progress 必须是 0–100 整数`);
  }
  if ((kind === "volume" || kind === "actual") && (!Number.isInteger(point.chapter) || point.chapter < 1)) {
    errors.push(`${label}.chapter 必须是正整数`);
  }
  return errors;
}

export function validateTargetCurve(curve, expectedKind, expectedVolume = undefined) {
  const errors = [];
  if (!curve || typeof curve !== "object") return ["曲线资产必须是 YAML 对象"];
  if (curve.schemaVersion !== 1) errors.push("schemaVersion 必须为 1");
  if (curve.kind !== expectedKind) errors.push(`kind 必须为 ${expectedKind}`);
  if (!Array.isArray(curve.points)) return [...errors, "points 必须是数组"];

  const seenIds = new Set();
  curve.points.forEach((p, idx) => {
    errors.push(...validateTensionPoint(p, `points[${idx}]`, expectedKind));
    if (seenIds.has(p?.id)) errors.push(`节点 id 重复：${p?.id}`);
    seenIds.add(p?.id);
  });

  if (expectedKind === "book") {
    if (curve.points.length < 2 || curve.points.length > 60) errors.push("全书曲线节点数必须在 2–60 之间");
    if (curve.points[0]?.progress !== 0) errors.push("全书曲线必须从 progress=0 开始");
    if (curve.points.at(-1)?.progress !== 100) errors.push("全书曲线必须在 progress=100 结束");
    for (let i = 1; i < curve.points.length; i += 1) {
      if (curve.points[i].progress <= curve.points[i - 1].progress) errors.push(`points[${i}].progress 必须严格递增`);
    }
  } else if (expectedKind === "volume") {
    if (expectedVolume !== undefined && curve.volume !== expectedVolume) errors.push(`曲线卷号(${curve.volume})与路径卷号(${expectedVolume})不匹配`);
    const from = curve.chapterRange?.from;
    const to = curve.chapterRange?.to;
    if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to < from) {
      errors.push("chapterRange.from/to 无效");
    } else {
      const expectedCount = to - from + 1;
      if (curve.points.length !== expectedCount || curve.points.some((p, i) => p.chapter !== from + i)) {
        errors.push(`分卷曲线必须按顺序完整覆盖第 ${from}-${to} 章，且不可重复`);
      }
    }
  }
  return errors;
}

export function diagnoseTension(actualPoints, targetPoints = []) {
  const actual = [...(actualPoints ?? [])].sort((a, b) => a.chapter - b.chapter);
  const diagnostics = [];
  const add = (type, slice, message) => {
    const first = slice[0];
    const last = slice.at(-1);
    if (first && last && !diagnostics.some((d) => d.type === type && d.fromChapter === first.chapter && d.toChapter === last.chapter)) {
      diagnostics.push({ type, fromChapter: first.chapter, toChapter: last.chapter, message });
    }
  };
  for (let i = 0; i <= actual.length - 4; i += 1) {
    const slice = actual.slice(i, i + 4);
    const values = slice.map((p) => p.tension);
    if (Math.max(...values) - Math.min(...values) <= 10 && !slice.some((p) => REWARD_FUNCTIONS.has(p.function) || p.function === "breather")) {
      add("flat", slice, "连续 4 章张力变化过小，且没有结构性转折、回报或明确喘息。");
    }
    if (slice.every((p) => p.tension >= 80) && !slice.some((p) => p.function === "breather" || p.function === "aftermath")) {
      add("sustained_pressure", slice, "连续 4 章保持高压却没有释放节点，读者可能疲劳。");
    }
  }
  for (let i = 0; i <= actual.length - 5; i += 1) {
    const slice = actual.slice(i, i + 5);
    if (!slice.some((p) => REWARD_FUNCTIONS.has(p.function))) {
      add("late_payoff", slice, "连续 5 章没有转折、揭示或兑现，回报可能过晚。");
    }
  }
  actual.forEach((point, i) => {
    const planned = targetPoints.find((t) => t.chapter === point.chapter);
    if (point.function === "climax") {
      const earlier = actual.slice(Math.max(0, i - 4), i);
      const priorPeak = Math.max(0, ...earlier.map((p) => p.tension));
      if (point.tension < 85 && point.tension < priorPeak + 10) {
        add("weak_climax", [point], `第 ${point.chapter} 章被指定为高潮，但强度没有明显高于此前常规节点。`);
      }
    }
    if (planned && Math.abs(point.tension - planned.tension) >= 25) {
      add("deviation", [point], `第 ${point.chapter} 章实际张力与目标偏差达到 25。`);
    }
    const previous = actual[i - 1];
    const previousPlan = previous && targetPoints.find((t) => t.chapter === previous.chapter);
    if (
      planned && previous && previousPlan &&
      Math.abs(point.tension - planned.tension) >= 15 &&
      Math.abs(previous.tension - previousPlan.tension) >= 15
    ) {
      add("deviation", [previous, point], "连续两章实际张力与目标偏差达到 15。");
    }
  });
  return diagnostics;
}

export function markAuthorEdits(beforeCurve, afterCurve) {
  const old = new Map((beforeCurve.points ?? []).map((p) => [p.id, p]));
  const points = (afterCurve.points ?? []).map((point) => {
    const prior = old.get(point.id);
    if (prior && JSON.stringify(canonical(prior)) === JSON.stringify(canonical(point))) return point;
    const explicitUnlock = Boolean(
      prior?.locked &&
      !point.locked &&
      JSON.stringify(canonical({ ...prior, source: "author", locked: false })) === JSON.stringify(canonical({ ...point, source: "author", locked: false })),
    );
    return { ...point, source: "author", locked: !explicitUnlock };
  });
  return { ...afterCurve, points };
}
