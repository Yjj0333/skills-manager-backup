import { CliError } from "./common.mjs";

export function validateCooccurrenceRule(rule) {
  if (!rule || typeof rule !== "object" || Array.isArray(rule) || !/^[a-z0-9][a-z0-9-]*$/.test(String(rule.id ?? ""))) {
    throw new Error("规则须包含 kebab-case id。");
  }
  if (!["warning", "advisory"].includes(rule.severity) || !["paragraph", "sentence", "dialogue"].includes(rule.scope)) {
    throw new Error(`规则 ${rule.id} 的 severity 或 scope 无效。`);
  }
  if (![rule.groupA, rule.groupB].every((items) => Array.isArray(items) && items.length && items.every((item) => typeof item === "string" && item.trim()))) {
    throw new Error(`规则 ${rule.id} 的 groupA/groupB 须为非空字符串数组。`);
  }
  if (rule.allowIf !== undefined && rule.allowIf !== null) {
    if (!Array.isArray(rule.allowIf) || !rule.allowIf.every((item) => typeof item === "string")) {
      throw new Error(`规则 ${rule.id} 的 allowIf 须为字符串数组。`);
    }
  }
}

export function validateCustomStyleRules(customStyleRules) {
  if (customStyleRules === undefined || customStyleRules === null) return [];
  if (typeof customStyleRules !== "object" || Array.isArray(customStyleRules)) {
    throw new CliError("CUSTOM_STYLE_RULES_INVALID", "customStyleRules 必须是对象。");
  }
  const rules = customStyleRules.cooccurrenceRules;
  if (rules === undefined || rules === null) return [];
  if (!Array.isArray(rules)) {
    throw new CliError("CUSTOM_STYLE_RULES_INVALID", "customStyleRules.cooccurrenceRules 必须是数组。");
  }
  for (const rule of rules) {
    try {
      validateCooccurrenceRule(rule);
    } catch (error) {
      throw new CliError("CUSTOM_STYLE_RULES_INVALID", error.message);
    }
  }
  return rules;
}

export function analyzeCooccurrenceRules(body, rules = []) {
  if (!Array.isArray(rules) || rules.length === 0) return { hits: [], warnings: [], advisories: [] };
  const hits = [];
  const warnings = [];
  const advisories = [];
  const scopes = {
    paragraph: { label: "段落", split: (text) => text.split(/\r?\n\s*\r?\n+/).map((part) => part.trim()).filter(Boolean) },
    sentence: { label: "句子", split: (text) => text.split(/(?<=[。！？!?；;.])\s*/).map((part) => part.trim()).filter(Boolean) },
    dialogue: { label: "对白", split: (text) => text.match(/“[^”]*”|「[^」]*」|『[^』]*』|"[^"\n]*"/g) ?? [] },
  };
  for (const rule of rules) {
    try {
      validateCooccurrenceRule(rule);
    } catch (error) {
      throw new CliError("CUSTOM_STYLE_RULES_INVALID", error.message);
    }
    const scope = scopes[rule.scope];
    const groupA = rule.groupA.map((word) => String(word ?? "").trim()).filter(Boolean);
    const groupB = rule.groupB.map((word) => String(word ?? "").trim()).filter(Boolean);
    const allowIf = Array.isArray(rule.allowIf) ? rule.allowIf.filter(Boolean) : [];
    for (const excerpt of scope.split(String(body ?? ""))) {
      if (allowIf.some((word) => excerpt.includes(String(word)))) continue;
      const groupAHit = groupA.find((word) => excerpt.includes(word));
      const groupBHit = groupB.find((word) => excerpt.includes(word));
      if (!groupAHit || !groupBHit) continue;
      const name = rule.name ?? rule.id;
      const fixDirection = rule.fixDirection ?? "调整术语出现范围，保持设定边界一致。";
      hits.push({ id: rule.id, name, severity: rule.severity, scope: rule.scope, scopeLabel: scope.label, groupAHit, groupBHit, excerpt: excerpt.replace(/\s+/g, " "), fixDirection });
      (rule.severity === "warning" ? warnings : advisories).push(`项目规则「${name}」命中：同一${scope.label}出现「${groupAHit}」与「${groupBHit}」；${fixDirection}`);
    }
  }
  return { hits, warnings, advisories };
}
