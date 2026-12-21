// Zero-dependency shared utilities & single CliError definition.

import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseYaml } from "./simple-yaml.mjs";

export class CliError extends Error {
  constructor(code, message, details = undefined, exitCode = 1) {
    super(message);
    this.code = code;
    this.details = details;
    this.exitCode = exitCode;
  }
}

export function contentHash(value) {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

export function normalizedProse(value) {
  return String(value ?? "").toLocaleLowerCase("zh-CN").replace(/[^\p{L}\p{N}]+/gu, "");
}

export function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([k, v]) => [k, canonical(v)]),
    );
  }
  return value;
}

export function sanitizeFileSegment(value, fallback = "untitled") {
  return String(value ?? "").replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").trim().slice(0, 80) || fallback;
}

export function pad3(n) {
  return String(n).padStart(3, "0");
}

export function parseFrontmatter(markdown) {
  const raw = String(markdown ?? "");
  const match = raw.match(/^\uFEFF?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!match) return { frontmatter: null, body: raw, hasFrontmatter: false };
  let fm = {};
  try { fm = parseYaml(match[1]) ?? {}; }
  catch { fm = {}; }
  return { frontmatter: fm, body: raw.slice(match[0].length), hasFrontmatter: true };
}

export function stripFrontmatter(markdown) {
  return parseFrontmatter(markdown).body.trim();
}

export async function atomicWrite(filePath, content) {
  await mkdir(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${randomUUID()}.tmp`;
  try {
    await writeFile(tmp, content, { encoding: "utf8", flag: "wx" });
    await rename(tmp, filePath);
  } finally {
    await unlink(tmp).catch(() => undefined);
  }
}

export async function readOptional(filePath) {
  try { return await readFile(filePath, "utf8"); }
  catch (err) { if (err?.code === "ENOENT") return null; throw err; }
}

export function parseListFlag(value) {
  if (!value || value === true) return [];
  const raw = Array.isArray(value) ? value : [value];
  return raw
    .flatMap((entry) => String(entry).split(","))
    .map((s) => s.trim())
    .filter(Boolean);
}

export function parseJsonOrYaml(raw, filePath = "") {
  const lower = String(filePath).toLowerCase();
  if (lower.endsWith(".yaml") || lower.endsWith(".yml")) return parseYaml(raw);
  try { return JSON.parse(raw); }
  catch { return raw; }
}

export function parseFlags(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token.startsWith("--")) {
      const key = token.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith("--")) {
        if (key in flags) flags[key] = Array.isArray(flags[key]) ? [...flags[key], next] : [flags[key], next];
        else flags[key] = next;
        i += 1;
      } else {
        flags[key] = true;
      }
    } else {
      positional.push(token);
    }
  }
  return { positional, flags };
}
