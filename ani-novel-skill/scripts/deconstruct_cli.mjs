#!/usr/bin/env node
// Zero-dependency Deconstruction & Adaptation CLI (ani-novel-deconstruct). Requires Node.js 20+.

import { readFile } from "node:fs/promises";
import { realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CliError, parseFlags, parseJsonOrYaml } from "./lib/common.mjs";
import {
  computeRadarScore,
  createAdaptationProposal,
  splitReferenceFile,
  transitionAdaptationStatus,
  verifyEvidenceFile,
} from "./lib/deconstruction.mjs";

const COMMAND_LIST = [
  "split-reference", "radar-score", "verify-evidence",
  "adapt-proposal", "approve-adaptation",
].join(", ");

async function cmdSplitReference(positional, flags) {
  if (!positional[0] || !flags.out) throw new CliError("INVALID_ARGS", "用法: split-reference <source-file> --out <out-dir> [--pattern <re>] [--target-chars 8000] [--max-batch-chars 18000] [--preset quick|standard|complete] [--from N] [--to M]");
  return splitReferenceFile(path.resolve(positional[0]), path.resolve(String(flags.out)), {
    pattern: flags.pattern,
    targetChars: flags["target-chars"],
    maxBatchChars: flags["max-batch-chars"],
    preset: flags.preset,
    from: flags.from,
    to: flags.to,
  });
}

async function cmdRadarScore(positional, flags) {
  if (!positional[0]) throw new CliError("INVALID_ARGS", "用法: radar-score <observations-json> [--out <radar-yaml>]");
  return computeRadarScore(path.resolve(positional[0]), flags.out ? String(flags.out) : null);
}

async function cmdVerifyEvidence(positional, flags) {
  if (!positional[0] || !flags.input) throw new CliError("INVALID_ARGS", "用法: verify-evidence <novel-dir-or-source-file> --input <json-or-yaml>");
  return verifyEvidenceFile(path.resolve(positional[0]), path.resolve(String(flags.input)));
}

async function cmdAdaptProposal(positional, flags) {
  if (!positional[0] || !flags.input) throw new CliError("INVALID_ARGS", "用法: adapt-proposal <novel-dir> --input <json-or-yaml> [--from N] [--to M]");
  const inputPath = path.resolve(String(flags.input));
  const raw = await readFile(inputPath, "utf8");
  const parsed = parseJsonOrYaml(raw, inputPath);
  return createAdaptationProposal(path.resolve(positional[0]), parsed, { from: flags.from, to: flags.to });
}

async function cmdApproveAdaptation(positional, flags) {
  if (!positional[0] || !flags.id || !flags.action) throw new CliError("INVALID_ARGS", "用法: approve-adaptation <novel-dir> --id <id> --action approve|reject");
  return transitionAdaptationStatus(path.resolve(positional[0]), String(flags.id), String(flags.action));
}

const COMMANDS = {
  "split-reference": cmdSplitReference,
  "radar-score": cmdRadarScore,
  "verify-evidence": cmdVerifyEvidence,
  "adapt-proposal": cmdAdaptProposal,
  "approve-adaptation": cmdApproveAdaptation,
};

async function main() {
  const [, , cmd, ...rest] = process.argv;
  const { positional, flags } = parseFlags(rest);
  const handler = COMMANDS[cmd];
  if (!handler) {
    throw new CliError("UNKNOWN_COMMAND", `未知命令：${cmd ?? "(空)"}。可用命令：${COMMAND_LIST}`);
  }
  const output = await handler(positional, flags);
  process.stdout.write(`${JSON.stringify(output, null, 2)}\n`);
}

function isEntryModule() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(path.resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

const isDirectRun = isEntryModule();
if (isDirectRun) {
  main().catch((err) => {
    const code = err instanceof CliError ? err.code : "CLI_ERROR";
    const exitCode = err instanceof CliError ? err.exitCode : 1;
    const payload = { ok: false, code, message: err?.message ?? String(err), ...(err?.details ? { details: err.details } : {}) };
    process.stderr.write(`${JSON.stringify(payload, null, 2)}\n`);
    process.exit(exitCode);
  });
}
