// -*- coding: utf-8 -*-
// ANI → fanqie-publisher 番茄发布桥接（零第三方依赖，Node 20+）。
//
// 这一层只做三件事：审计上传版、生成 intent、调用 fanqie-publisher 的 agent 子命令。
// 平台写入与登录态全部留在 Python 侧；这里不读 cookie，不碰 05_番茄上传版 之外的正文。
// 两阶段：plan 只读生成计划并返回 awaiting_author_confirmation；
//         作者确认后 apply --plan-id 才真正写平台，结果追加到 ledger.jsonl。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { CliError, parseFlags } from './common.mjs';
import { loadState } from './novel-store.mjs';
import { auditFanqieUpload } from './upload-audit.mjs';
import { PLATFORM_RULES_VERSION } from './platform-rules.mjs';

export const INTENT_SCHEMA = 'ani-fanqie-publish-intent/v1';
export const CONFIG_SCHEMA = 'ani-fanqie-publish-config/v1';
const AUX_PARTS = ['06_发布辅助', 'fanqie-publish'];
const MODES = ['draft', 'schedule', 'publish'];
const MODE_LABELS = { draft: '存草稿', schedule: '定时发布', publish: '立即发布' };
const TIME_RE = /^(([01]?\d)|(2[0-3])):[0-5]\d$/;

function sha256Hex(data) {
  return createHash('sha256').update(data).digest('hex');
}

function auxDir(novelDir) {
  return path.join(novelDir, ...AUX_PARTS);
}

function flagTrue(v) {
  if (v === true) return true;
  if (typeof v === 'string') return ['true', '1', 'yes', 'on'].includes(v.trim().toLowerCase());
  return false;
}

function writeJson(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2) + '\n', 'utf8');
  try {
    fs.renameSync(tmp, file);
  } catch {
    // Windows 上覆盖已存在文件偶发 EPERM，退化为先删后改名。
    try { fs.unlinkSync(file); } catch {}
    fs.renameSync(tmp, file);
  }
}

function readJson(file, code) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (err) {
    throw new CliError(code, `读取失败：${file}：${err.message}`);
  }
  try {
    return JSON.parse(text);
  } catch (err) {
    throw new CliError(code, `不是合法 JSON：${file}：${err.message}`);
  }
}

function requireNovelDir(target) {
  if (!target) throw new CliError('NOVEL_DIR_REQUIRED', '缺少小说目录参数。');
  const dir = path.resolve(String(target));
  let stat;
  try {
    stat = fs.statSync(dir);
  } catch {
    throw new CliError('NOVEL_DIR_MISSING', `小说目录不存在：${target}`);
  }
  if (!stat.isDirectory()) throw new CliError('NOVEL_DIR_MISSING', `不是目录：${target}`);
  return dir;
}

function isValidTimeSpec(spec) {
  const parts = String(spec || '').split(/[,，;；]/).map((s) => s.trim()).filter(Boolean);
  return parts.length > 0 && parts.every((p) => TIME_RE.test(p));
}

function resolveToolchain(flags) {
  const explicitDir = flags['publisher-dir'] || process.env.FANQIE_PUBLISHER_DIR;
  if (!explicitDir || explicitDir === true) {
    throw new CliError(
      'PUBLISHER_NOT_CONFIGURED',
      '未配置 fanqie-publisher 路径：请传 --publisher-dir 或设置环境变量 FANQIE_PUBLISHER_DIR。',
    );
  }
  const publisherDir = path.resolve(String(explicitDir));
  if (!fs.existsSync(path.join(publisherDir, 'fanqie_upload.py'))) {
    throw new CliError('PUBLISHER_NOT_CONFIGURED', `目录下找不到 fanqie_upload.py：${publisherDir}`);
  }
  const python = String(flags.python && flags.python !== true ? flags.python : (process.env.FANQIE_PUBLISHER_PYTHON || 'python'));
  return { publisherDir, python };
}

export function runAgent(toolchain, args) {
  const { publisherDir, python } = toolchain;
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(python, [path.join(publisherDir, 'fanqie_upload.py'), 'agent', ...args], {
        cwd: publisherDir,
        env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' },
        shell: false,
        windowsHide: true,
      });
    } catch (err) {
      resolve({ spawnError: err, code: null, stdout: '', stderr: '' });
      return;
    }
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('error', (err) => resolve({ spawnError: err, code: null, stdout, stderr }));
    child.on('close', (code) => resolve({ code, stdout, stderr }));
  });
}

export function parseAgentPayload(res) {
  if (res.spawnError) {
    throw new CliError(
      'PUBLISHER_PROTOCOL_ERROR',
      `无法启动 Python（${res.spawnError.code || res.spawnError.message}）。请检查 --python / FANQIE_PUBLISHER_PYTHON 是否指向可用的 Python。`,
    );
  }
  const text = (res.stdout || '').trim();
  let payload;
  try {
    payload = JSON.parse(text);
  } catch (err) {
    throw new CliError(
      'PUBLISHER_PROTOCOL_ERROR',
      `fanqie-publisher 没有返回单个 JSON（退出码 ${res.code}）：${err.message}`,
      { stdout: text.slice(0, 2000), stderr: (res.stderr || '').slice(-2000) },
    );
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new CliError('PUBLISHER_PROTOCOL_ERROR', 'fanqie-publisher 返回的 JSON 不是对象。', {
      stdout: text.slice(0, 2000),
    });
  }
  return payload;
}

function readConfig(novelDir) {
  const file = path.join(auxDir(novelDir), 'config.json');
  if (!fs.existsSync(file)) {
    throw new CliError(
      'PUBLISHER_NOT_CONFIGURED',
      '尚未配置番茄发布：先运行 fanqie-publish configure <novel-dir> --book-id <ID>。',
    );
  }
  const cfg = readJson(file, 'CONFIG_INVALID');
  if (!cfg || typeof cfg !== 'object' || !/^\d+$/.test(String(cfg.bookId || ''))) {
    throw new CliError('CONFIG_INVALID', `发布配置缺少合法 bookId：${file}`);
  }
  if (!MODES.includes(cfg.mode)) {
    throw new CliError('CONFIG_INVALID', `发布配置 mode 非法：${cfg.mode}`);
  }
  if (typeof cfg.useAi !== 'boolean') {
    throw new CliError('CONFIG_INVALID', '发布配置缺少布尔值 useAi。');
  }
  if (cfg.mode === 'schedule') {
    const sched = cfg.schedule || {};
    if (!isValidTimeSpec(sched.time) || !Number.isInteger(sched.perDay) || sched.perDay < 1 || sched.perDay > 20) {
      throw new CliError('CONFIG_INVALID', '发布配置的 schedule.time / schedule.perDay 非法。');
    }
  }
  return cfg;
}

async function buildIntent(novelDir, flags, ctx) {
  const cfg = readConfig(novelDir);
  const loaded = await ctx.loadState(novelDir);
  const state = loaded?.state ?? loaded ?? {};
  const isFinal = flagTrue(flags.final) || state.phase === 'completed';
  const uploadDir = path.join(novelDir, '05_番茄上传版');
  if (!fs.existsSync(uploadDir)) {
    throw new CliError('UPLOAD_DIR_MISSING', `上传目录不存在：${uploadDir}`);
  }

  let audit;
  try {
    audit = await ctx.audit(novelDir, { final: isFinal });
  } catch (err) {
    if (err instanceof CliError) throw err;
    throw new CliError('UPLOAD_AUDIT_FAILED', `audit-upload 执行失败：${err?.message ?? err}`);
  }
  if (!audit || audit.passed !== true) {
    throw new CliError(
      'UPLOAD_AUDIT_FAILED',
      '上传版未通过 audit-upload，不能生成发布计划。',
      { issues: audit?.issues || [], repairInstructions: audit?.repairInstructions || null },
    );
  }

  const rows = Array.isArray(audit.chapters) ? audit.chapters : [];
  if (rows.length === 0) {
    throw new CliError('UPLOAD_NOT_IN_SYNC', '上传版里没有任何可发布的章节。');
  }
  const chapters = rows.map((ch) => {
    const number = Number(ch.chapter);
    if (!Number.isInteger(number) || number < 1) {
      throw new CliError('UPLOAD_NOT_IN_SYNC', `审计结果里有非法章号：${ch.chapter}`);
    }
    const rel = String(ch.file || '').replace(/\\/g, '/');
    if (!rel || !ch.volume) {
      throw new CliError('UPLOAD_NOT_IN_SYNC', `第${number}章缺少卷目录或相对路径信息。`);
    }
    const abs = path.join(uploadDir, ...rel.split('/'));
    let raw;
    try {
      raw = fs.readFileSync(abs);
    } catch (err) {
      throw new CliError('UPLOAD_FILE_MISSING', `读取上传版失败：${abs}：${err.message}`);
    }
    return {
      number,
      title: String(ch.title || ''),
      volumeDir: String(ch.volume),
      path: rel,
      fileSha256: sha256Hex(raw),
      bytes: raw.length,
    };
  }).sort((a, b) => a.number - b.number);

  const next = Number(state.nextChapter);
  const hasNext = Number.isInteger(next) && next >= 1;
  const expected = hasNext ? next - 1 : -1;
  const numbers = chapters.map((c) => c.number);
  if (!hasNext || expected < 1 || numbers.length !== expected || numbers.some((n, i) => n !== i + 1)) {
    throw new CliError(
      'UPLOAD_NOT_IN_SYNC',
      `上传版章号与 novel-state 不同步：state.nextChapter=${state.nextChapter ?? '未知'}，上传版共有 ${numbers.length} 章。请先补齐上传版或核对状态。`,
      { numbers: numbers.slice(0, 50), nextChapter: state.nextChapter ?? null },
    );
  }

  const bookName = typeof state.title === 'string' && state.title.trim() ? state.title.trim() : undefined;
  const intent = {
    schema: INTENT_SCHEMA,
    novelDir,
    uploadDir,
    bookId: String(cfg.bookId),
    ...(bookName ? { bookName } : {}),
    mode: cfg.mode,
    useAi: cfg.useAi,
    final: isFinal,
    audit: {
      passed: true,
      platformRulesVersion: String(audit.platformRulesVersion || PLATFORM_RULES_VERSION || 'unknown'),
      checkedAt: new Date().toISOString(),
    },
    chapters,
  };
  if (cfg.mode === 'schedule') {
    intent.schedule = { time: cfg.schedule.time, perDay: cfg.schedule.perDay };
  }
  return intent;
}

function setExitCode(code) {
  if (typeof code === 'number' && code !== 0) process.exitCode = code;
}

async function cmdBooks(flags, ctx) {
  const toolchain = resolveToolchain(flags);
  const res = await ctx.runAgent(toolchain, ['books']);
  const payload = parseAgentPayload(res);
  setExitCode(res.code);
  return payload;
}

async function cmdConfigure(positional, flags) {
  const novelDir = requireNovelDir(positional[1]);
  const bookId = String(flags['book-id'] && flags['book-id'] !== true ? flags['book-id'] : '').trim();
  if (!/^\d+$/.test(bookId)) {
    throw new CliError('BOOK_ID_REQUIRED', '必须用 --book-id 明确指定目标作品（纯数字 ID）。可先运行 fanqie-publish books 查看。');
  }
  const mode = String(flags.mode && flags.mode !== true ? flags.mode : 'schedule').trim();
  if (!MODES.includes(mode)) {
    throw new CliError('INVALID_MODE', `--mode 仅支持 ${MODES.join('/')}，收到：${mode}`);
  }
  let useAi = true;
  if (flags['use-ai'] !== undefined) {
    const raw = String(flags['use-ai']).trim().toLowerCase();
    if (raw === 'true') useAi = true;
    else if (raw === 'false') useAi = false;
    else throw new CliError('INVALID_USE_AI', '--use-ai 只接受 true 或 false。');
  }
  let schedule;
  if (mode === 'schedule') {
    const time = String(flags.time && flags.time !== true ? flags.time : '12:00').trim();
    if (!isValidTimeSpec(time)) {
      throw new CliError('INVALID_SCHEDULE_TIME', `--time 必须是逗号分隔的 HH:MM：${time}`);
    }
    const perDayRaw = flags['per-day'] === undefined ? 2 : Number(flags['per-day']);
    if (!Number.isInteger(perDayRaw) || perDayRaw < 1 || perDayRaw > 20) {
      throw new CliError('INVALID_PER_DAY', '--per-day 必须是 1–20 的整数。');
    }
    schedule = { time, perDay: perDayRaw };
  }
  const cfg = { bookId, mode, useAi, ...(schedule ? { schedule } : {}) };
  const file = path.join(auxDir(novelDir), 'config.json');
  writeJson(file, { schema: CONFIG_SCHEMA, ...cfg, updatedAt: new Date().toISOString() });
  return { ok: true, status: 'configured', configPath: file, bookId, mode, useAi, schedule: schedule || null };
}

async function cmdPlan(positional, flags, ctx) {
  const novelDir = requireNovelDir(positional[1]);
  const toolchain = resolveToolchain(flags);
  const intent = await buildIntent(novelDir, flags, ctx);
  const intentId = sha256Hex(JSON.stringify(intent)).slice(0, 16);
  const dir = auxDir(novelDir);
  const intentPath = path.join(dir, 'intents', `${intentId}.json`);
  writeJson(intentPath, intent);

  const pendingPlanPath = path.join(dir, 'plans', `.pending-${intentId}.json`);
  fs.mkdirSync(path.dirname(pendingPlanPath), { recursive: true });
  const res = await ctx.runAgent(toolchain, ['plan', '--intent', intentPath, '--plan-out', pendingPlanPath]);
  const payload = parseAgentPayload(res);
  if (!payload.planId || !fs.existsSync(pendingPlanPath)) {
    setExitCode(res.code);
    return payload;
  }
  const finalPlanPath = path.join(dir, 'plans', `${payload.planId}.json`);
  try {
    fs.renameSync(pendingPlanPath, finalPlanPath);
  } catch (err) {
    throw new CliError('PLAN_SAVE_FAILED', `保存计划失败：${err.message}`);
  }
  const status = payload.status === 'ready' ? 'awaiting_author_confirmation' : payload.status;
  const confirmHint = status === 'awaiting_author_confirmation'
    ? `node <skill_dir>/scripts/novel_cli.mjs fanqie-publish apply "${novelDir}" --plan-id ${payload.planId}`
    : null;
  if (status !== 'awaiting_author_confirmation') setExitCode(res.code);
  return {
    ...payload,
    status,
    intentPath,
    planPath: finalPlanPath,
    confirmHint,
  };
}

async function cmdApply(positional, flags, ctx) {
  const novelDir = requireNovelDir(positional[1]);
  const planId = String(flags['plan-id'] && flags['plan-id'] !== true ? flags['plan-id'] : '').trim();
  if (!planId) {
    throw new CliError('PLAN_ID_REQUIRED', '必须传 --plan-id（先运行 plan 并把计划展示给作者确认）。');
  }
  const toolchain = resolveToolchain(flags);
  const dir = auxDir(novelDir);
  const planPath = path.join(dir, 'plans', `${planId}.json`);
  if (!fs.existsSync(planPath)) {
    throw new CliError('PLAN_NOT_FOUND', `未找到 planId=${planId} 的计划文件；请重新运行 fanqie-publish plan。`);
  }
  const res = await ctx.runAgent(toolchain, ['apply', '--plan', planPath, '--confirm-plan', planId]);
  const payload = parseAgentPayload(res);
  const entry = {
    at: new Date().toISOString(),
    planId,
    bookId: payload.bookId ?? null,
    mode: payload.mode ?? null,
    ok: payload.ok === true,
    status: payload.status ?? null,
    code: payload.code ?? null,
    message: payload.message ?? '',
    counts: payload.counts ?? null,
    nextAction: payload.nextAction ?? null,
    exitCode: res.code ?? null,
    items: Array.isArray(payload.items) ? payload.items : [],
  };
  const ledgerPath = path.join(dir, 'ledger.jsonl');
  try {
    ctx.appendLedger(ledgerPath, entry);
  } catch (err) {
    // 平台结果已经产生，账本写失败只做告警，不掩盖真实执行结果。
    ctx.stderr.write(`[fanqie-publish] 写 ledger 失败：${err.message}\n`);
  }
  setExitCode(res.code);
  return { ...payload, exitCode: res.code ?? 0, ledgerPath };
}

async function cmdStatus(positional, ctx) {
  const novelDir = requireNovelDir(positional[1]);
  const dir = auxDir(novelDir);
  let cfg;
  try { cfg = readConfig(novelDir); } catch (err) { cfg = { error: err.message, code: err.code }; }
  const plansDir = path.join(dir, 'plans');
  let planIds = [];
  try {
    planIds = fs.readdirSync(plansDir)
      .filter((n) => n.endsWith('.json') && !n.startsWith('.'))
      .map((n) => n.replace(/\.json$/, ''))
      .sort();
  } catch {}
  let lastLedger = null;
  try {
    const lines = fs.readFileSync(path.join(dir, 'ledger.jsonl'), 'utf8').trim().split(/\r?\n/).filter(Boolean);
    if (lines.length) lastLedger = JSON.parse(lines[lines.length - 1]);
  } catch {}
  let upload;
  try {
    const audit = await ctx.audit(novelDir, { final: false });
    upload = {
      passed: audit?.passed === true,
      chapterCount: Array.isArray(audit?.chapters) ? audit.chapters.length : 0,
      issueCount: Array.isArray(audit?.issues) ? audit.issues.length : 0,
      warningCount: Array.isArray(audit?.warnings) ? audit.warnings.length : 0,
    };
  } catch (err) {
    upload = { error: err?.message ?? String(err) };
  }
  return {
    ok: true,
    status: 'local_status',
    novelDir,
    auxDir: dir,
    config: cfg,
    upload,
    planIds,
    lastLedger,
    note: '仅本地只读信息；平台实时状态请重新运行 fanqie-publish plan。',
  };
}

/**
 * fanqie-publish 子命令入口。deps 供测试注入；生产由 novel_cli 传入完整审计。
 * @param {string[]} positional [sub, ...args]
 * @param {Record<string, any>} flags
 * @param {Record<string, any>} deps
 */
export async function fanqiePublishCommand(positional = [], flags = {}, deps = {}) {
  // 直接调用（测试或脚本）时允许把 --flag 混在 positional 里，统一解析成 flags；
  // novel_cli 入口已经解析过，这里不会触发。
  if (Array.isArray(positional) && positional.some((t) => typeof t === 'string' && t.startsWith('--'))) {
    const parsed = parseFlags(positional);
    positional = parsed.positional;
    flags = { ...flags, ...parsed.flags };
  }
  const sub = positional[0];
  const ctx = {
    audit: deps.audit || ((novelDir, opts) => auditFanqieUpload(novelDir, opts)),
    loadState: deps.loadState || loadState,
    runAgent: deps.runAgent || runAgent,
    appendLedger: deps.appendLedger || ((file, entry) => {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.appendFileSync(file, JSON.stringify(entry) + '\n', 'utf8');
    }),
    stderr: deps.stderr || process.stderr,
  };
  switch (sub) {
    case 'books':
      return cmdBooks(flags, ctx);
    case 'configure':
      return cmdConfigure(positional, flags);
    case 'plan':
      return cmdPlan(positional, flags, ctx);
    case 'apply':
      return cmdApply(positional, flags, ctx);
    case 'status':
      return cmdStatus(positional, ctx);
    default:
      throw new CliError(
        'INVALID_ARGS',
        '用法: fanqie-publish <books|configure|plan|apply|status> ...（详见 references/14-fanqie-publisher-bridge.md）',
      );
  }
}

export const _internal = { readConfig, buildIntent, resolveToolchain, isValidTimeSpec, MODE_LABELS };
