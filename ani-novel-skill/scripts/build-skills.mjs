#!/usr/bin/env node
// Zero-dependency builder that generates self-contained modular skill directories
// under skills/ from the single source of truth at repository root.

import { copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

export const SKILL_MANIFESTS = [
  {
    name: "ani-novel-router",
    maxSkillMdChars: 2200,
    scripts: [],
    libs: [],
    references: [],
    referenceCliRewrite: null,
  },
  {
    name: "ani-market-radar",
    maxSkillMdChars: 2400,
    scripts: ["market_cli.mjs"],
    libs: ["common.mjs", "simple-yaml.mjs", "market-radar.mjs"],
    references: ["09-market-radar.md"],
    referenceCliRewrite: "market_cli.mjs",
  },
  {
    name: "ani-novel-writer",
    maxSkillMdChars: 3200,
    scripts: ["novel_cli.mjs"],
    libs: [
      "common.mjs",
      "simple-yaml.mjs",
      "tension.mjs",
      "prose-style.mjs",
      "novel-store.mjs",
      "deconstruction.mjs",
      "market-radar.mjs",
    ],
    references: [
      "01-discovery-and-market.md",
      "02-blueprint-ledger-characters.md",
      "03-volume-and-tension.md",
      "04-chapter-production-and-critique.md",
      "05-project-review-and-export.md",
      "07-file-contracts-and-schemas.md",
      "08-obsidian-vault.md",
    ],
    referenceCliRewrite: null,
  },
  {
    name: "ani-novel-deconstruct",
    maxSkillMdChars: 2200,
    scripts: ["deconstruct_cli.mjs"],
    libs: ["common.mjs", "simple-yaml.mjs", "tension.mjs", "novel-store.mjs", "deconstruction.mjs"],
    references: ["06-deconstruction-and-adaptation.md"],
    referenceCliRewrite: "deconstruct_cli.mjs",
  },
];

export async function buildModularSkills(rootDir = ROOT) {
  const skillsDir = path.join(rootDir, "skills");
  await mkdir(skillsDir, { recursive: true });

  const report = [];
  for (const spec of SKILL_MANIFESTS) {
    const outDir = path.join(skillsDir, spec.name);
    await rm(outDir, { recursive: true, force: true });
    await mkdir(outDir, { recursive: true });

    const tplPath = path.join(rootDir, "templates", "skills", spec.name, "SKILL.md");
    const skillMd = await readFile(tplPath, "utf8");
    if (skillMd.length > spec.maxSkillMdChars) {
      throw new Error(`${spec.name}/SKILL.md 超出 Token 预算限制：${skillMd.length} > ${spec.maxSkillMdChars} chars`);
    }
    await writeFile(path.join(outDir, "SKILL.md"), skillMd, "utf8");

    if (spec.scripts.length > 0 || spec.libs.length > 0) {
      await mkdir(path.join(outDir, "scripts"), { recursive: true });
      for (const sc of spec.scripts) {
        await copyFile(path.join(rootDir, "scripts", sc), path.join(outDir, "scripts", sc));
      }
      if (spec.libs.length > 0) {
        await mkdir(path.join(outDir, "scripts", "lib"), { recursive: true });
        for (const lib of spec.libs) {
          await copyFile(path.join(rootDir, "scripts", "lib", lib), path.join(outDir, "scripts", "lib", lib));
        }
      }
    }

    if (spec.references.length > 0) {
      await mkdir(path.join(outDir, "references"), { recursive: true });
      for (const ref of spec.references) {
        let content = await readFile(path.join(rootDir, "references", ref), "utf8");
        if (spec.referenceCliRewrite) {
          content = content.replaceAll("scripts/novel_cli.mjs", `scripts/${spec.referenceCliRewrite}`);
        }
        await writeFile(path.join(outDir, "references", ref), content, "utf8");
      }
    }

    report.push({
      name: spec.name,
      outDir,
      skillMdChars: skillMd.length,
      maxSkillMdChars: spec.maxSkillMdChars,
      estSkillMdTokens: Math.round(skillMd.length * 0.58),
      scripts: spec.scripts,
      libs: spec.libs,
      references: spec.references,
    });
  }

  return { ok: true, skillsDir, count: report.length, skills: report };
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
