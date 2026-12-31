#!/usr/bin/env node
// Zero-dependency builder that generates self-contained modular skill directories
// under skills/ from the single source of truth at repository root.

import { lstat, readFile, rm } from "node:fs/promises";
import { atomicWrite } from "./lib/common.mjs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

// Rough token heuristic only (actual tokenizers vary by model); kept as a named
// constant so docs and reports stay in sync.
export const EST_TOKENS_PER_CHAR = 0.58;

// SKILL.md length control:
// - Count normalized Unicode characters (strip BOM, CRLF -> LF) so Windows checkouts
//   with core.autocrlf=true do not inflate every newline into an extra character.
// - maxSkillMdChars is a hard ceiling: exceeding it fails the build, and content is
//   never silently truncated.
// - minSkillMdChars is an optional soft floor (50% of the ceiling): dropping below it
//   only emits a SKILL_MD_TOO_SHORT warning so over-aggressive trimming is caught.
export function normalizeSkillMdText(raw) {
  return String(raw).replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
}

export function countSkillMdChars(text) {
  return Array.from(text).length;
}

const memeLibs = ["meme-sources.mjs","meme-radar.mjs","meme-library.mjs","meme-writing.mjs"];
const NOVEL_LIBS = [
  ...memeLibs,
  "common.mjs", "simple-yaml.mjs", "tension.mjs", "platform-rules.mjs",
  "custom-style-rules.mjs", "dialogue-attribution.mjs", "prose-style.mjs", "novel-store.mjs", "laobai-export.mjs", "entity-names.mjs",
  "upload-audit.mjs", "fanqie-publish.mjs", "auto-volume.mjs", "draft-cleaning.mjs",
  "draft-snapshots.mjs", "prompt-contracts.mjs", "rule-cards.mjs", "verifier.mjs",
  "deconstruction.mjs", "market-radar.mjs", "workflow-next.mjs", "meme-selection.mjs",
];
const storeLibs = ["common.mjs", "simple-yaml.mjs", "tension.mjs", "platform-rules.mjs", "custom-style-rules.mjs", "dialogue-attribution.mjs", "prose-style.mjs", "rule-cards.mjs", "novel-store.mjs", "meme-selection.mjs"];
const novelCli = { scripts: ["novel_cli.mjs"], libs: NOVEL_LIBS, referenceCliRewrite: null };
const writingCli = { ...novelCli, scripts: ["novel_cli.mjs","meme_cli.mjs"] };
const production = "04-chapter-production-and-critique.md";
const contracts = "07-file-contracts-and-schemas.md";
const prompts = "12-prompt-contracts.md";
const FOOTER = "<!-- INCLUDE:handoff-footer -->";
export const DEPRECATED_BUILT_SKILLS = Object.freeze(["ani-novel-writer"]);

export const SKILL_MANIFESTS = [
  { name: "ani-novel-router", maxSkillMdChars: 2600, ...novelCli, references: [] },
  {
    name: "ani-market-radar", maxSkillMdChars: 2800,
    scripts: ["market_cli.mjs"], libs: ["common.mjs", "simple-yaml.mjs", "market-radar.mjs"],
    references: ["09-market-radar.md"], referenceCliRewrite: "market_cli.mjs",
  },
  {
    name: "ani-meme-radar", maxSkillMdChars: 2800,
    scripts: ["meme_cli.mjs"], libs: [...storeLibs, ...memeLibs],
    references: ["15-meme-radar.md"], referenceCliRewrite: null,
  },
  {
    name: "ani-novel-deconstruct", maxSkillMdChars: 2900,
    scripts: ["deconstruct_cli.mjs"],
    libs: [...storeLibs, "deconstruction.mjs"],
    references: ["06-deconstruction-and-adaptation.md"], referenceCliRewrite: "deconstruct_cli.mjs",
  },
  {
    name: "ani-novel-plan", maxSkillMdChars: 2800, ...writingCli,
    references: ["01-discovery-and-market.md", "02-blueprint-ledger-characters.md",
      "03-volume-and-tension.md", contracts, "08-obsidian-vault.md", "13-rule-card-presets.md"],
  },
  { name: "ani-novel-draft", maxSkillMdChars: 2800, ...writingCli, references: [production, prompts] },
  { name: "ani-novel-auto", maxSkillMdChars: 2800, ...writingCli, references: ["11-auto-volume.md", production, prompts] },
  {
    name: "ani-novel-publish", maxSkillMdChars: 2800, ...novelCli,
    references: ["05-project-review-and-export.md", "10-fanqie-signing-and-publishing.md",
      "14-fanqie-publisher-bridge.md", contracts],
  },
].map((spec) => ({ ...spec, minSkillMdChars: Math.round(spec.maxSkillMdChars * 0.5) }));

function renderReference(text, spec) {
  if (spec.referenceCliRewrite) text = text.replaceAll("scripts/novel_cli.mjs", `scripts/${spec.referenceCliRewrite}`);
  // Do not leave a relative link to a file that isn't shipped with this skill.
  return text.replace(/\[([^\]\n]+)\]\(\.\/(\d{2}-[\w-]+\.md)(?:#[^)]*)?\)/g, (link, label, ref) => {
    if (spec.references.includes(ref)) return link;
    const owner = SKILL_MANIFESTS.find((item) => item.references.includes(ref));
    if (!owner) throw new Error(`未找到参考文件的所属 Skill：${ref}`);
    return `${label}（见 \`${owner.name}\` 的 ${ref.slice(0, 2)}）`;
  });
}

// Only visit managed output paths. Refuse links/junctions before writing any
// files, including when the link is dangling or skills/ itself is redirected.
async function checkDirectory(dir) {
  try {
    const stat = await lstat(dir);
    if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error(`拒绝写入非普通目录或目录链接：${dir}`);
  } catch (err) {
    if (err.code !== "ENOENT") throw err;
  }
}

function skillPath(skillsDir, name) {
  const target = path.resolve(skillsDir, name);
  if (!/^ani-[a-z0-9-]+$/.test(name) || path.dirname(target) !== skillsDir) {
    throw new Error(`非法 Skill 目录：${name}`);
  }
  return target;
}

export async function buildModularSkills(rootDir = ROOT) {
  const skillsDir = path.resolve(rootDir, "skills");
  await checkDirectory(skillsDir);
  const deprecated = DEPRECATED_BUILT_SKILLS.map((name) => skillPath(skillsDir, name));
  for (const dir of deprecated) await checkDirectory(dir);
  const partial = await readFile(path.join(rootDir, "templates", "partials", "handoff-footer.md"), "utf8");
  const footer = normalizeSkillMdText(partial).trimEnd();
  if (countSkillMdChars(normalizeSkillMdText(partial)) > 250 || !footer.includes("**下一步推荐**") || footer.includes("<!-- INCLUDE:")) {
    throw new Error("handoff-footer 模板必须包含标准交接格式且不超过 250 字");
  }

  // Pass 1: validate every source and destination before touching skills/.
  const warnings = [];
  const plans = [];
  for (const spec of SKILL_MANIFESTS) {
    const outDir = skillPath(skillsDir, spec.name);
    await checkDirectory(outDir);
    const raw = await readFile(path.join(rootDir, "templates", "skills", spec.name, "SKILL.md"), "utf8");
    const template = normalizeSkillMdText(raw);
    if (template.split(FOOTER).length !== 2 || template.replace(FOOTER, "").includes("<!-- INCLUDE:")) {
      throw new Error(`${spec.name}/SKILL.md 须且仅可包含一次 ${FOOTER}`);
    }
    const skillMd = template.replace(FOOTER, () => footer);
    const chars = countSkillMdChars(skillMd);
    const minChars = spec.minSkillMdChars;
    if (chars > spec.maxSkillMdChars) {
      throw new Error(`${spec.name}/SKILL.md 超出字数上限：${chars} > ${spec.maxSkillMdChars} chars（超出 ${chars - spec.maxSkillMdChars} 字）。请精简模板，构建不会自动截断正文。`);
    }
    if (chars < minChars) {
      warnings.push({
        name: spec.name, code: "SKILL_MD_TOO_SHORT",
        message: `${spec.name}/SKILL.md 偏短：${chars} < ${minChars}，请确认内容没有被误删。`,
      });
    }
    const files = new Map([["SKILL.md", skillMd]]);
    for (const script of spec.scripts) files.set(`scripts/${script}`, await readFile(path.join(rootDir, "scripts", script)));
    for (const lib of spec.libs) files.set(`scripts/lib/${lib}`, await readFile(path.join(rootDir, "scripts", "lib", lib)));
    for (const ref of spec.references) {
      const content = await readFile(path.join(rootDir, "references", ref), "utf8");
      files.set(`references/${ref}`, renderReference(content, spec));
    }
    for (const folder of ["scripts", "scripts/lib", ...(spec.references.length ? ["references"] : [])]) {
      await checkDirectory(path.join(outDir, folder));
    }
    plans.push({ spec, outDir, files, chars, minChars });
  }

  // Replace only manifest-owned files. No traversal or cleanup of third-party skills.
  const report = [];
  for (const { spec, outDir, files, chars, minChars } of plans) {
    for (const [relative, data] of files) await atomicWrite(path.join(outDir, relative), data);

    report.push({
      name: spec.name,
      outDir,
      skillMdChars: chars,
      minSkillMdChars: minChars,
      maxSkillMdChars: spec.maxSkillMdChars,
      skillMdHeadroomChars: spec.maxSkillMdChars - chars,
      skillMdUtilizationPct: Number(((chars / spec.maxSkillMdChars) * 100).toFixed(1)),
      lengthStatus: minChars !== null && chars < minChars ? "too_short" : "ok",
      estSkillMdTokens: Math.round(chars * EST_TOKENS_PER_CHAR),
      scripts: spec.scripts,
      libs: spec.libs,
      references: spec.references,
    });
  }

  // Only the explicit retired package is removed, after all replacements succeed.
  for (const dir of deprecated) {
    await checkDirectory(dir);
    await rm(dir, { recursive: true, force: true });
  }
  return { ok: true, skillsDir, count: report.length, warnings, skills: report };
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  buildModularSkills()
    .then((res) => process.stdout.write(`${JSON.stringify(res, null, 2)}\n`))
    .catch((err) => {
      process.stderr.write(`${JSON.stringify({ ok: false, message: err?.message ?? String(err) }, null, 2)}\n`);
      process.exit(1);
    });
}
