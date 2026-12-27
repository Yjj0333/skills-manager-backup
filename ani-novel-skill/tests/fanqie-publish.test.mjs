// -*- coding: utf-8 -*-
// fanqie-publish.mjs 的零依赖测试（node --test）。
// 真实 audit-upload + 注入的 runAgent；另有一条真实 spawn 协议测试。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fanqiePublishCommand, runAgent, parseAgentPayload, INTENT_SCHEMA } from '../scripts/lib/fanqie-publish.mjs';

const TITLES = ['雨夜账本', '封港令'];

function makeBody(seed = 0) {
  const nouns = ['檐下的灯笼', '石阶上的青苔', '窗纸后的灯影', '廊柱边的雨声', '院墙外的犬吠', '案几上的茶盏', '青砖缝里的野草', '门环上的旧锈', '井沿边的水痕', '屋脊上的残雪', '桥头的柳枝', '渡口的木船', '巷尾的油纸伞', '灶台边的柴火', '田埂上的露水', '竹林里的风声', '山道旁的松针', '河面上的薄雾', '船篷上的雨点', '篱笆外的脚步'];
  const verbs = ['轻轻晃动', '慢慢沉下去', '被夜风推着走', '在远处断断续续地响', '一点点暗了下来', '贴着地面散开', '沿着墙根蔓延', '随着呼吸起伏', '在灯下泛着微光', '被雨点打得发颤'];
  const tails = ['他站在门内没有出声', '她把手拢进袖子里等了一会儿', '屋里只剩下钟摆的动静', '远处传来几声含糊的应答', '谁也没有先开口', '夜色把院子的轮廓压得更低', '风从门缝里钻进来又退出去', '灯芯爆了一下又安静了', '他把桌上的纸页翻到背面', '她低头看着脚边的一小片水光'];
  let body = '';
  for (let i = 0; i < 42; i++) {
    const k = i + seed;
    body += `${nouns[(k * 3 + 1) % nouns.length]}${verbs[(k * 7 + 2) % verbs.length]}，${nouns[(k * 5 + 4) % nouns.length]}${verbs[(k * 11 + 3) % verbs.length]}，${tails[(k * 3) % tails.length]}。\n`;
  }
  for (let i = 1; i <= 20; i++) {
    body += `他抬眼看向对方后说：“先看账${seed}-${i}。”\n`;
  }
  return body;
}

function makeNovel({ chapters = 2, nextChapter = 3, phase = 'writing', title = '测试书名', volume = '第1卷 争命' } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fanqie-pub-'));
  fs.writeFileSync(path.join(dir, 'novel-state.yaml'), [
    'schemaVersion: 2',
    `title: ${title}`,
    `phase: ${phase}`,
    `nextChapter: ${nextChapter}`,
    '',
  ].join('\n'), 'utf8');
  const volDir = path.join(dir, '05_番茄上传版', volume);
  fs.mkdirSync(volDir, { recursive: true });
  for (let n = 1; n <= chapters; n++) {
    const t = TITLES[(n - 1) % TITLES.length];
    fs.writeFileSync(path.join(volDir, `第${String(n).padStart(3, '0')}章_${t}.txt`), `第${n}章 ${t}\n\n${makeBody(n)}\n`, 'utf8');
  }
  const publisherDir = path.join(dir, 'fake-publisher');
  fs.mkdirSync(publisherDir, { recursive: true });
  fs.writeFileSync(path.join(publisherDir, 'fanqie_upload.py'), '# fake\n', 'utf8');
  return { dir, publisherDir, volume };
}

function fakeAgent(handler) {
  const calls = [];
  const run = async (toolchain, args) => {
    calls.push({ toolchain, args });
    return handler(args, calls.length);
  };
  return { run, calls };
}

function planOk(planId, extra = {}) {
  return {
    code: 0,
    stderr: '',
    stdout: JSON.stringify({
      schema: 'fanqie-agent-response/v1', ok: true, command: 'agent plan', status: 'ready',
      planId, planPath: 'x', itemCount: 2, alreadyOnPlatform: 0, alreadyInDrafts: 0,
      chapterRange: [1, 2], mode: 'schedule', useAi: true, warnings: [], blockingIssues: [],
      ...extra,
    }),
  };
}

async function withExitReset(fn) {
  const prev = process.exitCode;
  try {
    return await fn();
  } finally {
    process.exitCode = prev;
  }
}

test('configure 默认值写入 06_发布辅助/fanqie-publish/config.json', async () => {
  const { dir } = makeNovel();
  try {
    const out = await fanqiePublishCommand(['configure', dir, '--book-id', '123456'], {});
    assert.equal(out.ok, true);
    assert.equal(out.status, 'configured');
    assert.equal(out.mode, 'schedule');
    assert.equal(out.useAi, true);
    assert.deepEqual(out.schedule, { time: '12:00', perDay: 2 });
    assert.equal(out.configPath, path.join(dir, '06_发布辅助', 'fanqie-publish', 'config.json'));
    const cfg = JSON.parse(fs.readFileSync(out.configPath, 'utf8'));
    assert.equal(cfg.bookId, '123456');
    assert.equal(cfg.mode, 'schedule');
    assert.equal(cfg.useAi, true);
    assert.deepEqual(cfg.schedule, { time: '12:00', perDay: 2 });
    // 辅助文件绝不能落在上传扫描目录里
    assert.equal(fs.existsSync(path.join(dir, '05_番茄上传版', 'config.json')), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('configure 显式参数与校验', async () => {
  const { dir } = makeNovel();
  try {
    const out = await fanqiePublishCommand(
      ['configure', dir, '--book-id', '42', '--mode', 'draft', '--use-ai', 'false'], {});
    assert.equal(out.mode, 'draft');
    assert.equal(out.useAi, false);
    assert.equal(out.schedule, null);

    await assert.rejects(() => fanqiePublishCommand(['configure', dir], {}), { code: 'BOOK_ID_REQUIRED' });
    await assert.rejects(() => fanqiePublishCommand(['configure', dir, '--book-id', 'abc'], {}), { code: 'BOOK_ID_REQUIRED' });
    await assert.rejects(() => fanqiePublishCommand(['configure', dir, '--book-id', '1', '--mode', 'x'], {}), { code: 'INVALID_MODE' });
    await assert.rejects(() => fanqiePublishCommand(['configure', dir, '--book-id', '1', '--time', '25:00'], {}), { code: 'INVALID_SCHEDULE_TIME' });
    await assert.rejects(() => fanqiePublishCommand(['configure', dir, '--book-id', '1', '--per-day', '0'], {}), { code: 'INVALID_PER_DAY' });
    await assert.rejects(() => fanqiePublishCommand(['configure', dir, '--book-id', '1', '--per-day', '21'], {}), { code: 'INVALID_PER_DAY' });
    await assert.rejects(() => fanqiePublishCommand(['configure', dir, '--book-id', '1', '--use-ai', 'maybe'], {}), { code: 'INVALID_USE_AI' });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('plan：真实 audit → intent → agent plan → awaiting_author_confirmation（不调用 apply）', async () => {
  const { dir, publisherDir } = makeNovel();
  try {
    await fanqiePublishCommand(['configure', dir, '--book-id', '123456', '--mode', 'schedule', '--time', '12:00,20:00', '--per-day', '2', '--use-ai', 'true'], {});
    const agent = fakeAgent((args) => {
      const outIdx = args.indexOf('--plan-out');
      const planOut = args[outIdx + 1];
      fs.writeFileSync(planOut, JSON.stringify({ schema: 'fanqie-agent-plan/v1', planId: 'p'.repeat(64) }), 'utf8');
      return planOk('p'.repeat(64));
    });
    const out = await fanqiePublishCommand(['plan', dir], { 'publisher-dir': publisherDir }, { runAgent: agent.run });
    assert.equal(agent.calls.length, 1);
    assert.equal(agent.calls[0].args[0], 'plan');
    assert.equal(agent.calls[0].args[1], '--intent');
    assert.equal(agent.calls[0].args[3], '--plan-out');
    assert.equal(agent.calls.some((c) => c.args[0] === 'apply'), false, 'plan 阶段绝不能调用 apply');
    assert.equal(out.status, 'awaiting_author_confirmation');
    assert.ok(out.confirmHint.includes('--plan-id'));
    assert.ok(out.confirmHint.includes('p'.repeat(64)));
    const planPath = path.join(dir, '06_发布辅助', 'fanqie-publish', 'plans', `${'p'.repeat(64)}.json`);
    assert.equal(out.planPath, planPath);
    assert.equal(fs.existsSync(planPath), true);

    const intentPath = out.intentPath;
    assert.ok(intentPath.startsWith(path.join(dir, '06_发布辅助', 'fanqie-publish', 'intents')));
    const intent = JSON.parse(fs.readFileSync(intentPath, 'utf8'));
    assert.equal(intent.schema, INTENT_SCHEMA);
    assert.equal(intent.bookId, '123456');
    assert.equal(intent.mode, 'schedule');
    assert.equal(intent.useAi, true);
    assert.equal(intent.final, false);
    assert.equal(intent.bookName, '测试书名');
    assert.deepEqual(intent.schedule, { time: '12:00,20:00', perDay: 2 });
    assert.equal(intent.audit.passed, true);
    assert.ok(intent.audit.platformRulesVersion);
    assert.ok(intent.audit.checkedAt);
    assert.equal(intent.chapters.length, 2);
    assert.deepEqual(intent.chapters.map((c) => c.number), [1, 2]);
    for (const ch of intent.chapters) {
      assert.equal(ch.volumeDir, '第1卷 争命');
      assert.ok(ch.path.startsWith('第1卷 争命/'));
      assert.match(ch.fileSha256, /^[0-9a-f]{64}$/);
      assert.ok(ch.bytes > 0);
      assert.equal(Object.hasOwn(ch, 'body'), false);
    }
    // 同目录不能残留 .pending 文件
    const plansDir = path.dirname(planPath);
    assert.deepEqual(fs.readdirSync(plansDir), [`${'p'.repeat(64)}.json`]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('plan：audit 不通过 → UPLOAD_AUDIT_FAILED，且不调用 Python', async () => {
  const { dir, publisherDir } = makeNovel({ chapters: 1, nextChapter: 2 });
  try {
    await fanqiePublishCommand(['configure', dir, '--book-id', '123456', '--mode', 'draft'], {});
    const volDir = path.join(dir, '05_番茄上传版', '第1卷 争命');
    const file = path.join(volDir, fs.readdirSync(volDir)[0]);
    fs.writeFileSync(file, `第1章 ${TITLES[0]}\n\n太短了。\n`, 'utf8');
    const agent = fakeAgent(() => planOk('x'));
    await assert.rejects(
      () => fanqiePublishCommand(['plan', dir], { 'publisher-dir': publisherDir }, { runAgent: agent.run }),
      (err) => err.code === 'UPLOAD_AUDIT_FAILED' && Array.isArray(err.details?.issues),
    );
    assert.equal(agent.calls.length, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('plan：上传版与 novel-state.nextChapter 不同步 → UPLOAD_NOT_IN_SYNC', async () => {
  const { dir, publisherDir } = makeNovel({ chapters: 2, nextChapter: 5 });
  try {
    await fanqiePublishCommand(['configure', dir, '--book-id', '123456', '--mode', 'draft'], {});
    const agent = fakeAgent(() => planOk('x'));
    await assert.rejects(
      () => fanqiePublishCommand(['plan', dir], { 'publisher-dir': publisherDir }, { runAgent: agent.run }),
      { code: 'UPLOAD_NOT_IN_SYNC' },
    );
    assert.equal(agent.calls.length, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('plan：phase=completed 或 --final 自动声明 final', async () => {
  const { dir, publisherDir } = makeNovel({ phase: 'completed', chapters: 1, nextChapter: 2 });
  try {
    await fanqiePublishCommand(['configure', dir, '--book-id', '123456', '--mode', 'draft'], {});
    const agent = fakeAgent((args) => {
      const planOut = args[args.indexOf('--plan-out') + 1];
      fs.writeFileSync(planOut, JSON.stringify({ planId: 'q'.repeat(64) }), 'utf8');
      return planOk('q'.repeat(64), { mode: 'draft' });
    });
    const out = await fanqiePublishCommand(['plan', dir], { 'publisher-dir': publisherDir }, { runAgent: agent.run });
    const intent = JSON.parse(fs.readFileSync(out.intentPath, 'utf8'));
    assert.equal(intent.final, true);

    const { dir: dir2, publisherDir: pub2 } = makeNovel({ chapters: 1, nextChapter: 2 });
    try {
      await fanqiePublishCommand(['configure', dir2, '--book-id', '123456', '--mode', 'draft'], {});
      const agent2 = fakeAgent((args) => {
        const planOut = args[args.indexOf('--plan-out') + 1];
        fs.writeFileSync(planOut, JSON.stringify({ planId: 'r'.repeat(64) }), 'utf8');
        return planOk('r'.repeat(64), { mode: 'draft' });
      });
      const out2 = await fanqiePublishCommand(['plan', dir2, '--final'], { 'publisher-dir': pub2 }, { runAgent: agent2.run });
      const intent2 = JSON.parse(fs.readFileSync(out2.intentPath, 'utf8'));
      assert.equal(intent2.final, true);
    } finally {
      fs.rmSync(dir2, { recursive: true, force: true });
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('plan：blocked 原样返回并保存计划；AUTH_REQUIRED 透传退出码', async () => {
  const { dir, publisherDir } = makeNovel();
  try {
    await fanqiePublishCommand(['configure', dir, '--book-id', '123456', '--mode', 'draft'], {});
    const agent = fakeAgent((args) => {
      const planOut = args[args.indexOf('--plan-out') + 1];
      fs.writeFileSync(planOut, JSON.stringify({ planId: 'b'.repeat(64), status: 'blocked' }), 'utf8');
      return { code: 3, stderr: '', stdout: JSON.stringify({ ok: false, command: 'agent plan', status: 'blocked', code: 'PLAN_BLOCKED', planId: 'b'.repeat(64), blockingIssues: [{ code: 'REMOTE_GAP', message: '缺口' }] }) };
    });
    await withExitReset(async () => {
      const out = await fanqiePublishCommand(['plan', dir], { 'publisher-dir': publisherDir }, { runAgent: agent.run });
      assert.equal(out.status, 'blocked');
      assert.equal(out.blockingIssues[0].code, 'REMOTE_GAP');
      assert.equal(out.confirmHint, null);
      assert.equal(process.exitCode, 3);
      assert.equal(fs.existsSync(out.planPath), true);
    });

    const agentAuth = fakeAgent(() => ({ code: 3, stderr: '', stdout: JSON.stringify({ ok: false, command: 'agent plan', code: 'AUTH_REQUIRED', message: '请登录' }) }));
    await withExitReset(async () => {
      const out = await fanqiePublishCommand(['plan', dir], { 'publisher-dir': publisherDir }, { runAgent: agentAuth.run });
      assert.equal(out.ok, false);
      assert.equal(out.code, 'AUTH_REQUIRED');
      assert.equal(process.exitCode, 3);
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('apply：只接受已保存 planId；结果写 ledger；不改 novel-state.yaml', async () => {
  const { dir, publisherDir } = makeNovel();
  try {
    await fanqiePublishCommand(['configure', dir, '--book-id', '123456', '--mode', 'publish'], {});
    const planId = 'a'.repeat(64);
    const plansDir = path.join(dir, '06_发布辅助', 'fanqie-publish', 'plans');
    fs.mkdirSync(plansDir, { recursive: true });
    const planPath = path.join(plansDir, `${planId}.json`);
    fs.writeFileSync(planPath, JSON.stringify({ schema: 'fanqie-agent-plan/v1', planId }), 'utf8');
    const statePath = path.join(dir, 'novel-state.yaml');
    const stateBefore = fs.readFileSync(statePath, 'utf8');

    await assert.rejects(() => fanqiePublishCommand(['apply', dir], {}), { code: 'PLAN_ID_REQUIRED' });
    await assert.rejects(() => fanqiePublishCommand(['apply', dir, '--plan-id', 'f'.repeat(64)], { 'publisher-dir': publisherDir }), { code: 'PLAN_NOT_FOUND' });

    const result = {
      schema: 'fanqie-agent-result/v1', ok: true, command: 'agent apply', status: 'completed',
      planId, bookId: '123456', mode: 'publish', message: '已核实', nextAction: 'done',
      counts: { verified: 2, failed: 0, not_attempted: 0, unverified: 0 },
      items: [{ number: 1, title: TITLES[0], status: 'verified', error: null }, { number: 2, title: TITLES[1], status: 'verified', error: null }],
    };
    const agent = fakeAgent(() => ({ code: 0, stderr: '', stdout: JSON.stringify(result) }));
    await withExitReset(async () => {
      const out = await fanqiePublishCommand(['apply', dir, '--plan-id', planId], { 'publisher-dir': publisherDir }, { runAgent: agent.run });
      assert.equal(out.ok, true);
      assert.equal(out.status, 'completed');
      assert.equal(out.exitCode, 0);
    });
    assert.equal(agent.calls.length, 1);
    assert.deepEqual(agent.calls[0].args, ['apply', '--plan', planPath, '--confirm-plan', planId]);
    const ledgerPath = path.join(dir, '06_发布辅助', 'fanqie-publish', 'ledger.jsonl');
    const lines = fs.readFileSync(ledgerPath, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.equal(lines.length, 1);
    assert.equal(lines[0].planId, planId);
    assert.equal(lines[0].ok, true);
    assert.equal(lines[0].status, 'completed');
    assert.equal(lines[0].items.length, 2);
    assert.equal(fs.readFileSync(statePath, 'utf8'), stateBefore, 'apply 不得修改 novel-state.yaml');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('apply：部分成功退出码 4 透传，ledger 记录 partial', async () => {
  const { dir, publisherDir } = makeNovel();
  try {
    const planId = 'c'.repeat(64);
    const plansDir = path.join(dir, '06_发布辅助', 'fanqie-publish', 'plans');
    fs.mkdirSync(plansDir, { recursive: true });
    fs.writeFileSync(path.join(plansDir, `${planId}.json`), JSON.stringify({ planId }), 'utf8');
    const result = {
      schema: 'fanqie-agent-result/v1', ok: false, command: 'agent apply', status: 'partial', code: 'PARTIAL_OR_UNVERIFIED',
      planId, bookId: '123456', mode: 'publish', nextAction: 'replan',
      counts: { verified: 1, failed: 1, not_attempted: 0, unverified: 0 },
      items: [{ number: 1, title: TITLES[0], status: 'verified', error: null }, { number: 2, title: TITLES[1], status: 'failed', error: '提交后平台查不到该章' }],
    };
    const agent = fakeAgent(() => ({ code: 4, stderr: 'log', stdout: JSON.stringify(result) }));
    await withExitReset(async () => {
      const out = await fanqiePublishCommand(['apply', dir, '--plan-id', planId], { 'publisher-dir': publisherDir }, { runAgent: agent.run });
      assert.equal(out.exitCode, 4);
      assert.equal(process.exitCode, 4);
    });
    const ledgerPath = path.join(dir, '06_发布辅助', 'fanqie-publish', 'ledger.jsonl');
    const entry = JSON.parse(fs.readFileSync(ledgerPath, 'utf8').trim());
    assert.equal(entry.ok, false);
    assert.equal(entry.status, 'partial');
    assert.equal(entry.exitCode, 4);
    assert.equal(entry.items[1].status, 'failed');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('status：只读本地，不调用 Python', async () => {
  const { dir, publisherDir } = makeNovel();
  try {
    await fanqiePublishCommand(['configure', dir, '--book-id', '123456', '--mode', 'draft'], {});
    const agent = fakeAgent(() => { throw new Error('status 不应调用 Python'); });
    const out = await fanqiePublishCommand(['status', dir], { 'publisher-dir': publisherDir }, { runAgent: agent.run });
    assert.equal(out.ok, true);
    assert.equal(out.status, 'local_status');
    assert.equal(out.config.bookId, '123456');
    assert.equal(out.upload.passed, true);
    assert.equal(out.upload.chapterCount, 2);
    assert.deepEqual(out.planIds, []);
    assert.equal(out.lastLedger, null);
    assert.equal(agent.calls.length, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('books：转发 agent books；缺 publisher 配置报 PUBLISHER_NOT_CONFIGURED', async () => {
  const { dir, publisherDir } = makeNovel();
  try {
    const agent = fakeAgent(() => ({ code: 0, stderr: '', stdout: JSON.stringify({ ok: true, command: 'agent books', books: [{ bookId: '1', name: '书' }] }) }));
    const out = await fanqiePublishCommand(['books'], { 'publisher-dir': publisherDir, python: 'py-test' }, { runAgent: agent.run });
    assert.equal(out.ok, true);
    assert.equal(out.books[0].bookId, '1');
    assert.deepEqual(agent.calls[0].args, ['books']);
    assert.equal(agent.calls[0].toolchain.publisherDir, publisherDir);
    assert.equal(agent.calls[0].toolchain.python, 'py-test');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  const prevDir = process.env.FANQIE_PUBLISHER_DIR;
  delete process.env.FANQIE_PUBLISHER_DIR;
  try {
    await assert.rejects(() => fanqiePublishCommand(['books'], {}), { code: 'PUBLISHER_NOT_CONFIGURED' });
  } finally {
    if (prevDir !== undefined) process.env.FANQIE_PUBLISHER_DIR = prevDir;
  }
});

test('协议错误：非 JSON 或无法启动 Python → PUBLISHER_PROTOCOL_ERROR', () => {
  assert.throws(() => parseAgentPayload({ code: 1, stdout: 'not json', stderr: 'Traceback: boom' }), (err) => err.code === 'PUBLISHER_PROTOCOL_ERROR' && err.details.stderr.includes('boom'));
  assert.throws(() => parseAgentPayload({ code: null, stdout: '', stderr: '', spawnError: Object.assign(new Error('not found'), { code: 'ENOENT' }) }), { code: 'PUBLISHER_PROTOCOL_ERROR' });
  assert.throws(() => parseAgentPayload({ code: 0, stdout: '[]', stderr: '' }), { code: 'PUBLISHER_PROTOCOL_ERROR' });
});

test('runAgent：真实 spawn 参数数组 + UTF-8 环境变量 + stdout JSON', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fanqie-agent-proc-'));
  try {
    fs.writeFileSync(path.join(dir, 'fanqie_upload.py'), [
      'import json, os, sys',
      'print(json.dumps({"ok": True, "argv": sys.argv[1:], "utf8": os.environ.get("PYTHONUTF8"), "io": os.environ.get("PYTHONIOENCODING")}))',
      '',
    ].join('\n'), 'utf8');
    const python = process.env.FANQIE_PUBLISHER_PYTHON || 'python';
    const res = await runAgent({ publisherDir: dir, python }, ['books']);
    const payload = parseAgentPayload(res);
    assert.equal(res.code, 0);
    assert.equal(payload.ok, true);
    assert.deepEqual(payload.argv, ['agent', 'books']);
    assert.equal(payload.utf8, '1');
    assert.equal(payload.io, 'utf-8');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
