import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { parseYaml, stringifyYaml } from "../scripts/lib/simple-yaml.mjs";
import { buildModularSkills } from "../scripts/build-skills.mjs";
import {
  buildMarketContext,
  diagnoseTension,
  hasPrivateUseCharacters,
  parseFanqieDetail,
  parseFanqieRanking,
  parseJinjiangRanking,
  parseQidianRanking,
  renderMarketRadarHtml,
  runTransactionalWrites,
  scanMarketRadar,
} from "../scripts/novel_cli.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.resolve(__dirname, "../scripts/novel_cli.mjs");

function runCli(args) {
  try {
    const stdout = execFileSync(process.execPath, [CLI, ...args], { encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] });
    return { status: 0, json: JSON.parse(stdout) };
  } catch (err) {
    const raw = err.stderr || err.stdout || "{}";
    return { status: err.status ?? 1, json: JSON.parse(raw) };
  }
}

async function withTempDir(fn) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "ani-novel-skill-test-"));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const VALID_CHAR = `# 林辰

> 角色 ID：hero

- 叙事功能：故事主视角与破局发动机
- 外在目标：在三日内追回货款并保住旧仓经营权
- 内在需要：摆脱遇事忍让的旧习惯，学会主动设局
- 核心矛盾：守诺重情与商场博弈之间的取舍
- 能力与限制：极强账目记忆与货品鉴真能力，但缺少资金和人脉
- 外貌与辨识特征：二十四岁左右，偏瘦挺拔，常穿洗旧深灰工装夹克，左手腕戴一块停摆的机械表，思索时爱用拇指摩挲表冠
- 行为与声音：语速平缓克制，关键节点先算账再表态
- 秘密与知情边界：暗中保存了原始货单复写联，尚不知幕后东家身份
- 关系张力：与陈管事争夺结算权与旧仓控制权
- 人物弧检查点：从被动受压转向主动控盘
- 不可漂移项：绝不伪造假货坑害无辜买家
`;

const VALID_LEDGER = {
  version: 1,
  decisions: [{ id: "decision-001", text: "男频都市经营智斗，前三章兑现首次反杀", source: "author" }],
  characters: [
    {
      id: "hero",
      name: "林辰",
      role: "主角",
      goal: "保住旧仓并拿回扣押货款",
      state: "刚收到停货通知，手头现金见底",
      knowledge: ["旧仓原始货单底联藏在工具箱夹层"],
      relationships: ["mentor: 师徒——老周曾教林辰辨货记账"],
    },
  ],
  worldRules: [{ id: "rule-001", rule: "行会结算必须三联单齐备方能生效", exceptions: [] }],
  openThreads: [
    {
      id: "thread-001",
      kind: "conflict",
      text: "旧仓三日违约金期限",
      status: "open",
      introducedChapter: 0,
      lastAdvancedChapter: 0,
    },
  ],
  continuity: [],
};

function makeBookCurve(blueprintSha = "0".repeat(64)) {
  return {
    schemaVersion: 1,
    kind: "book",
    title: "全书目标张力曲线",
    basis: { blueprintSha256: blueprintSha, generatedAt: "2026-01-01T00:00:00.000Z" },
    calibration: { status: "aligned", reasons: [] },
    points: [
      { id: "b-1", progress: 0, label: "开篇承压", tension: 55, emotion: { kind: "pressure", intensity: 3 }, function: "hook", rationale: "第一章入局", source: "ai", locked: false },
      { id: "b-2", progress: 50, label: "中段反转", tension: 78, emotion: { kind: "exhilaration", intensity: 4 }, function: "turn", rationale: "扩大版图", source: "ai", locked: false },
      { id: "b-3", progress: 100, label: "终局兑现", tension: 95, emotion: { kind: "exhilaration", intensity: 5 }, function: "climax", rationale: "总账清算", source: "ai", locked: false },
    ],
  };
}

function makeVolumePlan(chapters = [1, 2, 3]) {
  return `# 第一卷：旧仓翻盘\n\n` + chapters.map((n) => (
    `## 第 ${n} 章：第${n}章任务\n\n- **goal**：推进第${n}章目标\n- **resistance**：对手阻挠\n- **turn**：关键反转\n- **characterShift**：主角作出主动选择\n- **payoff**：获得新筹码\n- **hook**：引出更大风险\n`
  )).join("\n");
}

function makeVolumeCurve(chapters = [1, 2, 3]) {
  const fns = ["hook", "escalation", "payoff"];
  return {
    schemaVersion: 1,
    kind: "volume",
    volume: 1,
    title: "第一卷目标张力",
    chapterRange: { from: chapters[0], to: chapters.at(-1) },
    basis: {
      blueprintSha256: "0".repeat(64),
      bookCurveSha256: "0".repeat(64),
      volumePlanSha256: "0".repeat(64),
      generatedAt: "2026-01-01T00:00:00.000Z",
    },
    calibration: { status: "aligned", reasons: [] },
    points: chapters.map((c, idx) => ({
      id: `ch-${String(c).padStart(3, "0")}`,
      chapter: c,
      label: `第${c}章节拍`,
      tension: 58 + idx * 8,
      emotion: { kind: idx === 2 ? "exhilaration" : "pressure", intensity: 3 + (idx > 0 ? 1 : 0) },
      function: fns[idx % fns.length],
      rationale: `第 ${c} 章走势说明`,
      source: "ai",
      locked: false,
    })),
  };
}

async function seedOpeningNovel(novelDir, mode = "milestone") {
  const initRes = runCli(["init", novelDir, "--title", "旧仓账本", "--layout", "standard", "--mode", mode]);
  assert.equal(initRes.status, 0);
  await writeFile(path.join(novelDir, "book/blueprint.md"), "# 作品蓝图\n\n暂定书名：《旧仓账本》\n核心发动机：资源经营与信息差博弈。\n", "utf8");
  await writeFile(path.join(novelDir, "book/ledger.yaml"), stringifyYaml(VALID_LEDGER), "utf8");
  await writeFile(path.join(novelDir, "book/tension-curve.yaml"), stringifyYaml(makeBookCurve()), "utf8");
  await writeFile(path.join(novelDir, "book/characters/hero.md"), VALID_CHAR, "utf8");
  await writeFile(path.join(novelDir, "volumes/volume-001.md"), makeVolumePlan([1, 2, 3]), "utf8");
  await writeFile(path.join(novelDir, "volumes/volume-001-tension.yaml"), stringifyYaml(makeVolumeCurve([1, 2, 3])), "utf8");
  const syncRes = runCli(["sync-hashes", novelDir, "--align-basis"]);
  assert.equal(syncRes.status, 0);
  assert.equal(syncRes.json.phase, "writing");
}

test("1. simple-yaml round-trip handles Chinese, colons, leading zeros, flow, block scalars & CRLF", () => {
  const sample = {
    version: 1,
    codeId: "01",
    flag: true,
    emptyArr: [],
    emptyObj: {},
    chapterHashes: { "1": "a".repeat(64), "2": "b".repeat(64) },
    characters: [
      {
        id: "hero",
        name: "林辰",
        relationships: ["mentor: 师徒——导师已经收主角入门", "rival: 对立——扣押货款"],
        knowledge: ["发现印章异常 #1"],
      },
    ],
    note: "第一行\n第二行：含冒号与引号\"测试\"",
  };
  const dumped = stringifyYaml(sample);
  const parsed = parseYaml(dumped.replaceAll("\n", "\r\n"));
  assert.deepEqual(parsed, sample);
  assert.equal(typeof parsed.codeId, "string");
  assert.equal(parsed.codeId, "01");

  const blockYaml = "title: 测试 # 注释\r\nemotion: { kind: pressure, intensity: 4 }\r\nitems: [\"a\", \"b\"]\r\nbody: |-\r\n  第一段\r\n  第二段\r\n";
  const parsedBlock = parseYaml(blockYaml);
  assert.equal(parsedBlock.title, "测试");
  assert.deepEqual(parsedBlock.emotion, { kind: "pressure", intensity: 4 });
  assert.deepEqual(parsedBlock.items, ["a", "b"]);
  assert.equal(parsedBlock.body, "第一段\n第二段");
});

test("2. init + validate + status enforce domain contracts and detect external author edits", async () => {
  await withTempDir(async (tmp) => {
    const novelDir = path.join(tmp, "novel");
    await seedOpeningNovel(novelDir);

    // Valid project passes
    const okVal = runCli(["validate", novelDir]);
    assert.equal(okVal.status, 0);
    assert.equal(okVal.json.ok, true);

    // External author edit detection
    await writeFile(path.join(novelDir, "book/blueprint.md"), "# 作品蓝图\n\n作者手动润色了开篇冲突。\n", "utf8");
    const st = runCli(["status", novelDir]);
    assert.equal(st.status, 0);
    assert.equal(st.json.externalEdits.length, 1);
    assert.equal(st.json.externalEdits[0].path, "book/blueprint.md");

    // Object-shaped relationships rejected
    const badLedger = structuredClone(VALID_LEDGER);
    badLedger.characters[0].relationships = [{ id: "mentor", type: "师徒", note: "非法对象" }];
    await writeFile(path.join(novelDir, "book/ledger.yaml"), stringifyYaml(badLedger), "utf8");
    let badVal = runCli(["validate", novelDir]);
    assert.notEqual(badVal.status, 0);
    assert.equal(badVal.json.code, "VALIDATION_FAILED");
    assert.ok(badVal.json.details.errors.some((e) => e.includes("relationships")));

    // Restore ledger & test placeholder appearance rejection
    await writeFile(path.join(novelDir, "book/ledger.yaml"), stringifyYaml(VALID_LEDGER), "utf8");
    await writeFile(
      path.join(novelDir, "book/characters/bad-char.md"),
      VALID_CHAR.replace(/外貌与辨识特征：.+/, "外貌与辨识特征：待确认"),
      "utf8",
    );
    badVal = runCli(["validate", novelDir]);
    assert.notEqual(badVal.status, 0);
    assert.ok(badVal.json.details.errors.some((e) => e.includes("外貌与辨识特征")));

    // Fix char & test bad book tension curve (does not end at 100)
    await rm(path.join(novelDir, "book/characters/bad-char.md"));
    const badCurve = makeBookCurve();
    badCurve.points[2].progress = 90;
    await writeFile(path.join(novelDir, "book/tension-curve.yaml"), stringifyYaml(badCurve), "utf8");
    badVal = runCli(["validate", novelDir]);
    assert.notEqual(badVal.status, 0);
    assert.ok(badVal.json.details.errors.some((e) => e.includes("progress=100")));
  });
});

test("3. check-overlap passes distinct chapters and fails exit code 2 when >= 60% overlap", async () => {
  await withTempDir(async (tmp) => {
    const ch1Text = "陈管事把扣款单推过桌面，黄玉扳指轻轻敲了两下木板。林辰没有伸手去接，而是先把旧仓钥匙压在掌心，目光扫过账册右下角那枚被墨迹蹭花的私印。仓库外的雨还没停，装卸工们挤在铁皮棚下等着发工钱，只要今天结算不签字，明天一早货主就会启动违约条款，把整座旧仓连同库存一起收走。林辰深吸一口气，决定先查清底联去向。".repeat(3);
    const ch2Distinct = "次日清晨，行会结算厅刚开门，林辰就带着三份原始复写底联站到了公证柜台前。值班书吏拆开密封袋核对骑缝章时眉头一皱，立刻派人去请大东家到场。陈管事赶来时脸色微沉，企图用内部错账搪塞过去，却被林辰当众点破每笔损耗的出库时间根本对不上号。大东家拍板暂缓扣款，反手把三日清仓审计交给了林辰。".repeat(3);
    const ch2Overlap = ch1Text.slice(0, Math.floor(ch1Text.length * 0.75)) + "随后他又加了一小段新结尾。";

    const p1 = path.join(tmp, "ch1.md");
    const p2Ok = path.join(tmp, "ch2-ok.md");
    const p2Bad = path.join(tmp, "ch2-bad.md");
    await writeFile(p1, ch1Text, "utf8");
    await writeFile(p2Ok, ch2Distinct, "utf8");
    await writeFile(p2Bad, ch2Overlap, "utf8");

    const pass = runCli(["check-overlap", p1, p2Ok]);
    assert.equal(pass.status, 0);
    assert.equal(pass.json.blocked, false);

    const fail = runCli(["check-overlap", p1, p2Bad]);
    assert.equal(fail.status, 2);
    assert.equal(fail.json.code, "CHAPTER_OVERLAP_EXCEEDED");
  });
});

test("4. commit-chapter enforces plan confirmation, merges ledger, verifies tension quotes, handles autonomous_opening & export-txt", async () => {
  await withTempDir(async (tmp) => {
    const novelDir = path.join(tmp, "novel-milestone");
    await seedOpeningNovel(novelDir, "milestone");

    const ch1Draft = "陈管事把扣款单拍在桌上，右手黄玉扳指磕得木板咚咚响。林辰摩挲着左手停摆的机械表冠，掏出早已备好的原始复写底联，当众指出货单签名比对不上。仓库内外一片哗然，陈管事被迫延后三天结算，却在转身离去前冷笑着通知上游货主断供，更大的风波立刻逼近。";
    const draftPath = path.join(tmp, "draft1.md");
    const criticPath = path.join(tmp, "critic1.json");
    await writeFile(draftPath, ch1Draft, "utf8");

    const criticPayload = {
      verdict: "accepted",
      summary: "第一章通过",
      issues: [],
      continuityDelta: {
        characterUpdates: [
          {
            id: "hero",
            state: "争取到三天缓冲期，但面临上游断供",
            knowledge: ["陈管事与上游货主私下串通"],
            relationships: ["mentor: 师徒——老周曾教林辰辨货记账", "rival-chen: 公开对立——当众拆穿货单手脚"],
          },
        ],
        worldRules: [],
        threads: [{ id: "thread-002", kind: "conflict", text: "上游货主断供危机", status: "open" }],
        changes: ["林辰用底联迫使陈管事延后三天结算"],
      },
      newCharacterProfiles: [
        {
          id: "rival-chen",
          content: "# 陈管事\n\n> 角色 ID：rival-chen\n\n- 叙事功能：前期压迫者\n- 外在目标：吞并旧仓名额\n- 内在需要：维持在东家面前的体面\n- 核心矛盾：贪利却怕担责\n- 能力与限制：掌管签字权但账目有漏洞\n- 外貌与辨识特征：四十出头，微胖圆脸，右手戴黄玉扳指，说话前爱敲桌面\n- 行为与声音：语速慢，喜用规矩压人\n- 秘密与知情边界：与上游货主串通断供\n- 关系张力：与林辰正面冲突\n- 人物弧检查点：首轮失手后转入阴招\n- 不可漂移项：绝不亲自留书面把柄\n",
        },
      ],
      actualTension: {
        tension: 62,
        emotion: { kind: "pressure", intensity: 3 },
        function: "hook",
        evidence: ["陈管事把扣款单拍在桌上，右手黄玉扳指磕得木板咚咚响。"],
        confidence: 0.9,
      },
    };
    await writeFile(criticPath, JSON.stringify(criticPayload), "utf8");

    // Fails before plan confirmation in milestone mode
    const unconfirmed = runCli(["commit-chapter", novelDir, "--chapter", "1", "--text", draftPath, "--critic", criticPath]);
    assert.notEqual(unconfirmed.status, 0);
    assert.equal(unconfirmed.json.code, "PLAN_CONFIRMATION_REQUIRED");

    // Confirm plan & commit
    const confirm = runCli(["sync-hashes", novelDir, "--confirm-plan"]);
    assert.equal(confirm.status, 0);
    const committed = runCli(["commit-chapter", novelDir, "--chapter", "1", "--text", draftPath, "--critic", criticPath]);
    assert.equal(committed.status, 0);
    assert.equal(committed.json.nextChapter, 2);
    assert.equal(committed.json.evidenceVerified, true);
    assert.equal(committed.json.actualConfidence, 0.9);
    assert.deepEqual(committed.json.createdCharacters, ["book/characters/rival-chen.md"]);

    // Verify ledger merged & new character saved
    const ledgerAfter = parseYaml(await readFile(path.join(novelDir, "book/ledger.yaml"), "utf8"));
    assert.equal(ledgerAfter.continuity.length, 1);
    assert.ok(ledgerAfter.openThreads.some((t) => t.id === "thread-002" && t.introducedChapter === 1));
    assert.ok(ledgerAfter.characters[0].knowledge.includes("陈管事与上游货主私下串通"));

    // Unmatched quote caps confidence to 0.35 on chapter 2
    const ch2Draft = "第二天清晨林辰赶赴港口仓库，绕过陈管事直接找到冷链运输队老板，拿出一份保底周转协议换取备用货源。就在双方即将落笔时，行会稽查突然现身封锁码头，宣称有人举报旧仓偷逃税款。";
    const draft2Path = path.join(tmp, "draft2.md");
    const critic2Path = path.join(tmp, "critic2.json");
    await writeFile(draft2Path, ch2Draft, "utf8");
    await writeFile(critic2Path, JSON.stringify({
      ...criticPayload,
      newCharacterProfiles: [],
      actualTension: {
        tension: 70,
        emotion: { kind: "anticipation", intensity: 4 },
        function: "escalation",
        evidence: ["这是一句正文里根本不存在的捏造摘录"],
        confidence: 0.95,
      },
    }), "utf8");
    const commit2 = runCli(["commit-chapter", novelDir, "--chapter", "2", "--text", draft2Path, "--critic", critic2Path]);
    assert.equal(commit2.status, 0);
    assert.equal(commit2.json.evidenceVerified, false);
    assert.equal(commit2.json.actualConfidence, 0.35);

    // Export clean TXT containing only chapters 1 and 2
    const exp = runCli(["export-txt", novelDir]);
    assert.equal(exp.status, 0);
    assert.equal(exp.json.chapterCount, 2);
    const txt = await readFile(exp.json.exportPath, "utf8");
    assert.ok(txt.includes("陈管事把扣款单拍在桌上"));
    assert.ok(txt.includes("行会稽查突然现身封锁码头"));
    assert.ok(!txt.includes("作品蓝图"));

    // Autonomous opening allows Ch 1-3 without confirm-plan and flips back to milestone at Ch 3
    const autoDir = path.join(tmp, "novel-auto");
    await seedOpeningNovel(autoDir, "autonomous_opening");
    for (let c = 1; c <= 3; c += 1) {
      const pText = path.join(tmp, `auto-${c}.md`);
      const pCrit = path.join(tmp, `auto-${c}.json`);
      const body = `第${c}章独立事件：主角在编号${c * 111}号货栈采取全新行动，迫使对手做出不可逆让步并开启下一轮悬念。`;
      await writeFile(pText, body, "utf8");
      await writeFile(pCrit, JSON.stringify({
        verdict: "accepted",
        summary: `第${c}章通过`,
        issues: [],
        continuityDelta: { characterUpdates: [], worldRules: [], threads: [], changes: [`完成第${c}章`] },
        newCharacterProfiles: [],
        actualTension: { tension: 60 + c * 5, emotion: { kind: "pressure", intensity: 3 }, function: "escalation", evidence: [body.slice(0, 12)], confidence: 0.85 },
      }), "utf8");
      const r = runCli(["commit-chapter", autoDir, "--chapter", String(c), "--text", pText, "--critic", pCrit]);
      assert.equal(r.status, 0);
      assert.equal(r.json.approvalMode, c === 3 ? "milestone" : "autonomous_opening");
    }
  });
});

test("5. diagnose-tension detects all 5 anomaly types accurately", () => {
  const actual = [
    { id: "c1", chapter: 1, tension: 50, emotion: { kind: "setup", intensity: 2 }, function: "setup", evidence: ["e"], confidence: 0.8 },
    { id: "c2", chapter: 2, tension: 54, emotion: { kind: "pressure", intensity: 2 }, function: "escalation", evidence: ["e"], confidence: 0.8 },
    { id: "c3", chapter: 3, tension: 52, emotion: { kind: "pressure", intensity: 2 }, function: "escalation", evidence: ["e"], confidence: 0.8 },
    { id: "c4", chapter: 4, tension: 55, emotion: { kind: "pressure", intensity: 2 }, function: "escalation", evidence: ["e"], confidence: 0.8 },
    { id: "c5", chapter: 5, tension: 60, emotion: { kind: "pressure", intensity: 3 }, function: "climax", evidence: ["e"], confidence: 0.8 },
    { id: "c6", chapter: 6, tension: 85, emotion: { kind: "fear", intensity: 4 }, function: "escalation", evidence: ["e"], confidence: 0.8 },
    { id: "c7", chapter: 7, tension: 88, emotion: { kind: "fear", intensity: 5 }, function: "escalation", evidence: ["e"], confidence: 0.8 },
    { id: "c8", chapter: 8, tension: 90, emotion: { kind: "fear", intensity: 5 }, function: "escalation", evidence: ["e"], confidence: 0.8 },
    { id: "c9", chapter: 9, tension: 86, emotion: { kind: "fear", intensity: 4 }, function: "escalation", evidence: ["e"], confidence: 0.8 },
  ];
  const target = [
    { chapter: 1, tension: 80 }, // deviation >= 25
    { chapter: 2, tension: 54 },
    { chapter: 3, tension: 70 }, // diff 18
    { chapter: 4, tension: 75 }, // diff 20 -> consecutive 2 >= 15
  ];
  const diags = diagnoseTension(actual, target);
  const types = new Set(diags.map((d) => d.type));
  assert.ok(types.has("flat"), "should detect flat");
  assert.ok(types.has("sustained_pressure"), "should detect sustained_pressure");
  assert.ok(types.has("late_payoff"), "should detect late_payoff");
  assert.ok(types.has("weak_climax"), "should detect weak_climax");
  assert.ok(types.has("deviation"), "should detect deviation");
});

test("6. split-reference (UTF-8 & GB18030), radar-score, and verify-evidence work end-to-end", async () => {
  await withTempDir(async (tmp) => {
    const refText = [
      "第一卷 初入商海",
      "第一章 雨夜旧仓",
      "雨点敲打铁皮屋顶，林辰攥着货单冲进库房，发现封条已被撕毁。",
      "",
      "第二章 账册破绽",
      "他在油灯下核对三联单，找到了被篡改的出库日期与私印。",
      "",
      "第三章 当堂对质",
      "大东家拍案而起，当众撤掉了陈管事的结算印章，并把清仓重任交给林辰。",
      "",
    ].join("\n");

    const utf8File = path.join(tmp, "ref-utf8.txt");
    await writeFile(utf8File, refText, "utf8");
    const outUtf8 = path.join(tmp, "out-utf8");
    const splitRes = runCli(["split-reference", utf8File, "--out", outUtf8, "--preset", "complete"]);
    assert.equal(splitRes.status, 0);
    assert.equal(splitRes.json.encoding, "utf-8");
    assert.equal(splitRes.json.method, "headings");
    assert.equal(splitRes.json.totalChapters, 3);
    assert.equal(splitRes.json.sectionKeys.length, 8);

    // GB18030 encoded bytes for "第一章 开头\n正文内容。\n第二章 推进\n继续。\n第三章 反转\n结局。\n"
    const gbBytes = Buffer.from([
      0xb5, 0xda, 0xd2, 0xbb, 0xd5, 0xc2, 0x20, 0xbf, 0xaa, 0xcd, 0xb7, 0x0a,
      0xd5, 0xfd, 0xce, 0xc4, 0xc4, 0xda, 0xc8, 0xdd, 0xa1, 0xa3, 0x0a,
      0xb5, 0xda, 0xb6, 0xfe, 0xd5, 0xc2, 0x20, 0xcd, 0xc6, 0xbd, 0xf8, 0x0a,
      0xbc, 0xcc, 0xd0, 0xf8, 0xa1, 0xa3, 0x0a,
      0xb5, 0xda, 0xc8, 0xfd, 0xd5, 0xc2, 0x20, 0xb7, 0xb4, 0xd7, 0xaa, 0x0a,
      0xbd, 0xe1, 0xbe, 0xd6, 0xa1, 0xa3, 0x0a,
    ]);
    const gbFile = path.join(tmp, "ref-gb.txt");
    await writeFile(gbFile, gbBytes);
    const outGb = path.join(tmp, "out-gb");
    const gbRes = runCli(["split-reference", gbFile, "--out", outGb, "--preset", "quick"]);
    assert.equal(gbRes.status, 0);
    assert.equal(gbRes.json.encoding, "gb18030");
    assert.equal(gbRes.json.totalChapters, 3);

    // Verify deconstruction verbatim evidence offsets
    const manifest = parseYaml(await readFile(path.join(outUtf8, "chapters.yaml"), "utf8"));
    const evInput = path.join(tmp, "decon-ev.json");
    await writeFile(evInput, JSON.stringify({
      chapters: manifest.chapters,
      evidence: [
        { chapterId: "chapter-0001", excerpt: "封条已被撕毁" },
        { chapterId: "chapter-0002", excerpt: "根本不存在的伪造引用" },
      ],
    }), "utf8");
    const evRes = runCli(["verify-evidence", path.join(outUtf8, "original.txt"), "--input", evInput]);
    assert.equal(evRes.status, 0);
    assert.equal(evRes.json.keptCount, 1);
    assert.equal(evRes.json.droppedCount, 1);
    assert.equal(evRes.json.evidence[0].end - evRes.json.evidence[0].start, "封条已被撕毁".length);

    // Verify review findings evidence filtering
    const reviewIn = path.join(tmp, "review-in.json");
    await writeFile(reviewIn, JSON.stringify({
      findings: [
        { title: "真实问题", severity: "high", category: "连续性", explanation: "存在", recommendation: "改", evidence: [{ path: "original.txt", excerpt: "大东家拍案而起，当众撤掉了陈管事的结算印章" }] },
        { title: "幻觉问题", severity: "low", category: "节奏", explanation: "无", recommendation: "无", evidence: [{ path: "original.txt", excerpt: "完全编造的台词" }] },
      ],
    }), "utf8");
    const revRes = runCli(["verify-evidence", outUtf8, "--input", reviewIn]);
    assert.equal(revRes.status, 0);
    assert.equal(revRes.json.keptCount, 1);
    assert.equal(revRes.json.droppedCount, 1);

    // Radar score: sparse observations weighted correctly & unobserved systems stay null
    const obsPath = path.join(tmp, "obs.json");
    const radarOut = path.join(outUtf8, "radar.yaml");
    await writeFile(obsPath, JSON.stringify([
      { dimensionId: "01", summary: "人物矩阵清晰", transferableMechanism: "双主驱动", score: 4, confidence: 0.8, evidence: [{ chapterId: "chapter-0001", excerpt: "封条已被撕毁", start: 0, end: 6 }], insightId: "ins-1" },
      { dimensionId: "02", summary: "执念明确", transferableMechanism: "反差人设", score: 5, confidence: 0.2, evidence: [{ chapterId: "chapter-0002", excerpt: "核对三联单", start: 0, end: 5 }], insightId: "ins-2" },
      { dimensionId: "28", summary: "利益冲突直接", transferableMechanism: "三日倒计时", score: 4.5, confidence: 0.9, evidence: [{ chapterId: "chapter-0003", excerpt: "拍案而起", start: 0, end: 4 }], insightId: "ins-3" },
    ]), "utf8");
    const radarRes = runCli(["radar-score", obsPath, "--out", radarOut]);
    assert.equal(radarRes.status, 0);
    const charSys = radarRes.json.radar.systems.find((s) => s.systemId === "character");
    const geoSys = radarRes.json.radar.systems.find((s) => s.systemId === "geography");
    // (4*0.8 + 5*0.2) / 1.0 / 5 * 100 = 84
    assert.equal(charSys.score, 84);
    assert.equal(charSys.observedDimensions, 2);
    assert.equal(charSys.totalDimensions, 12);
    assert.equal(geoSys.score, null);
    assert.equal(geoSys.coverage, 0);
    assert.deepEqual(radarRes.json.radar.recommendedInsightIds, ["ins-3", "ins-1", "ins-2"]);
  });
});

test("7. Obsidian layout (default) end-to-end: frontmatter chars, timeline/items ledger, [[wikilinks]] sync, frontmatter-stripped TXT export & short scope", async () => {
  await withTempDir(async (tmp) => {
    const vaultDir = path.join(tmp, "obsidian-book");
    // Default layout should be obsidian
    const initRes = runCli(["init", vaultDir, "--title", "旧仓手记"]);
    assert.equal(initRes.status, 0);
    assert.equal(initRes.json.layout, "obsidian");

    await writeFile(path.join(vaultDir, "00_设定/世界观.md"), "---\ntags: [设定, 世界观]\n---\n\n# 世界观\n\n行会结算必须三联单齐备。\n", "utf8");
    await writeFile(path.join(vaultDir, "01_大纲/总纲.md"), "---\ntags: [大纲, 总纲]\n---\n\n# 总纲\n\n一句话故事：旧仓账房用三联单反杀贪腐管事。\n", "utf8");
    await writeFile(
      path.join(vaultDir, "00_设定/人物/林辰.md"),
      `---\nid: hero\ntags: [人物, 主角]\n别名: 阿辰\n阵营: 旧仓商号\n状态: 承压破局中\n---\n\n${VALID_CHAR}`,
      "utf8",
    );
    await writeFile(path.join(vaultDir, ".ani-novel/ledger.yaml"), stringifyYaml({
      ...VALID_LEDGER,
      characters: [{ ...VALID_LEDGER.characters[0], items: ["停摆的旧机械表"], abilities: ["账目速算"] }],
      timeline: [],
    }), "utf8");
    await writeFile(path.join(vaultDir, ".ani-novel/tension-curve.yaml"), stringifyYaml(makeBookCurve()), "utf8");
    await writeFile(path.join(vaultDir, "01_大纲/第1卷.md"), makeVolumePlan([1, 2, 3]), "utf8");
    await writeFile(path.join(vaultDir, ".ani-novel/volume-001-tension.yaml"), stringifyYaml(makeVolumeCurve([1, 2, 3])), "utf8");

    const syncRes = runCli(["sync-hashes", vaultDir, "--align-basis", "--confirm-plan"]);
    assert.equal(syncRes.status, 0);
    assert.equal(syncRes.json.phase, "writing");

    const valRes = runCli(["validate", vaultDir]);
    assert.equal(valRes.status, 0);
    assert.equal(valRes.json.layout, "obsidian");

    // Draft chapter with Obsidian YAML frontmatter + heading
    const draftPath = path.join(tmp, "obs-ch1.md");
    const draftText = [
      "---",
      "chapter: 1",
      "volume: 1",
      "tags: [正文]",
      "summary: 林辰用底联拆穿扣款手脚，拿到旧仓钥匙。",
      "---",
      "",
      "## 第1章 雨夜旧仓",
      "",
      "陈管事把扣款单拍在桌上，右手黄玉扳指磕得木板咚咚响。林辰摩挲着停摆表冠，掏出原始复写底联，当众指出签字破绽，顺利保住旧仓三天并夺回库房钥匙。",
    ].join("\n");
    await writeFile(draftPath, draftText, "utf8");

    const criticPath = path.join(tmp, "obs-critic1.json");
    await writeFile(criticPath, JSON.stringify({
      verdict: "accepted",
      summary: "第一章通过",
      issues: [],
      continuityDelta: {
        characterUpdates: [
          {
            id: "hero",
            state: "夺回库房钥匙，获得三天缓冲期",
            knowledge: ["陈管事私下勾结上游货主"],
            relationships: ["rival-chen: 公开对立——当众拆穿扣款单"],
            items: ["停摆的旧机械表", "旧仓库房钥匙"],
            abilities: ["账目速算", "印泥辨伪"],
          },
        ],
        worldRules: [],
        threads: [{ id: "thread-002", kind: "mystery", text: "货单背面陌生印章来源", status: "open" }],
        timelineEvents: [{ time: "第一日深夜", event: "林辰拆穿扣款单并夺回旧仓钥匙", location: "旧仓结算堂" }],
        changes: ["夺回旧仓钥匙并赢得三天缓冲"],
      },
      newCharacterProfiles: [
        {
          id: "rival-chen",
          name: "陈管事",
          content: "# 陈管事\n\n> 角色 ID：rival-chen\n\n- 叙事功能：前期压迫者\n- 外在目标：吞并旧仓名额\n- 内在需要：守住体面\n- 核心矛盾：贪利怕担责\n- 能力与限制：有签字权但账目有漏洞\n- 外貌与辨识特征：四十出头，微胖圆脸，右手戴黄玉扳指，说话前爱敲桌面\n- 行为与声音：语速慢\n- 秘密与知情边界：勾结上游断供\n- 关系张力：与 [[林辰]] 正面冲突\n- 人物弧检查点：转入阴招\n- 不可漂移项：绝不留书面把柄\n",
        },
      ],
      actualTension: {
        tension: 62,
        emotion: { kind: "pressure", intensity: 3 },
        function: "hook",
        evidence: ["陈管事把扣款单拍在桌上，右手黄玉扳指磕得木板咚咚响。"],
        confidence: 0.9,
      },
    }), "utf8");

    const commitRes = runCli(["commit-chapter", vaultDir, "--chapter", "1", "--title", "雨夜旧仓", "--text", draftPath, "--critic", criticPath]);
    assert.equal(commitRes.status, 0);
    assert.equal(commitRes.json.chapterPath, "02_正文/第001章_雨夜旧仓.md");
    assert.deepEqual(commitRes.json.createdCharacters, ["00_设定/人物/陈管事.md"]);
    assert.equal(commitRes.json.syncedObsidianFiles.length, 3);
    assert.equal(commitRes.json.dashboardFile, "00_作品总览.md");
    const dashContent = await readFile(path.join(vaultDir, "00_作品总览.md"), "utf8");
    assert.ok(dashContent.includes("[[第001章_雨夜旧仓]]"));
    const statsRes = runCli(["stats", vaultDir]);
    assert.equal(statsRes.status, 0);
    assert.equal(statsRes.json.chapterCount, 1);
    assert.ok(statsRes.json.totalChars > 0);

    // Check auto-prepended frontmatter on new character card
    const chenCard = await readFile(path.join(vaultDir, "00_设定/人物/陈管事.md"), "utf8");
    assert.ok(chenCard.startsWith("---\nid: rival-chen\ntags: [人物]"));

    // Check Obsidian ledger markdown contains [[wikilinks]], items, abilities & timeline
    const charMd = await readFile(path.join(vaultDir, "03_台账/人物状态.md"), "utf8");
    const timeMd = await readFile(path.join(vaultDir, "03_台账/时间线.md"), "utf8");
    const threadMd = await readFile(path.join(vaultDir, "03_台账/伏笔.md"), "utf8");
    assert.ok(charMd.includes("[[林辰]]"));
    assert.ok(charMd.includes("旧仓库房钥匙"));
    assert.ok(charMd.includes("印泥辨伪"));
    assert.ok(timeMd.includes("[[第001章_雨夜旧仓]]"));
    assert.ok(timeMd.includes("第一日深夜"));
    assert.ok(threadMd.includes("货单背面陌生印章来源"));

    // Check TXT export strips Obsidian YAML frontmatter cleanly
    const expRes = runCli(["export-txt", vaultDir]);
    assert.equal(expRes.status, 0);
    const exported = await readFile(expRes.json.exportPath, "utf8");
    assert.ok(!exported.includes("tags: [正文]"));
    assert.ok(exported.startsWith("## 第1章 雨夜旧仓"));

    // Check short fiction scope allows committing without volume plan/curve
    const shortDir = path.join(tmp, "obsidian-short");
    assert.equal(runCli(["init", shortDir, "--title", "雨夜短篇", "--scope", "short"]).status, 0);
    await writeFile(path.join(shortDir, "01_大纲/总纲.md"), "# 短篇总纲\n\n一句话故事：雨夜拆局。\n", "utf8");
    await writeFile(path.join(shortDir, ".ani-novel/ledger.yaml"), stringifyYaml(VALID_LEDGER), "utf8");
    const shortSync = runCli(["sync-hashes", shortDir]);
    assert.equal(shortSync.status, 0);
    assert.equal(shortSync.json.phase, "writing");
    const shortCommit = runCli(["commit-chapter", shortDir, "--chapter", "1", "--title", "终局", "--text", draftPath, "--critic", criticPath]);
    assert.equal(shortCommit.status, 0);
    assert.equal(shortCommit.json.nextChapter, 2);
  });
});

test("8. check-style detects AI clichés without double-counting, flags 不是…而是… and simile density, and passes clean prose", async () => {
  await withTempDir(async (tmp) => {
    const sloppyPath = path.join(tmp, "sloppy.md");
    const sloppy = [
      "---",
      "chapter: 1",
      "---",
      "## 第1章 测试",
      "空气仿佛凝固了。他微微抬眼，嘴角勾起一抹弧度，眼中闪过一丝寒光，缓缓放下茶杯。他知道这不是巧合，而是对手早已设下的圈套。他的眼神像刀子一样冰冷，声音如同寒铁，身形宛如猎豹，背影犹如孤松，脚步好似幽灵。",
    ].join("\n");
    await writeFile(sloppyPath, sloppy, "utf8");
    const bad = runCli(["check-style", sloppyPath]);
    assert.equal(bad.status, 0);
    assert.equal(bad.json.passed, false);
    assert.equal(bad.json.clicheCounts["空气仿佛凝固"], 1);
    assert.equal(bad.json.clicheCounts["仿佛"], undefined); // no double-count from 空气仿佛凝固
    assert.equal(bad.json.clicheCounts["嘴角勾起一抹弧度"], 1);
    assert.equal(bad.json.clicheCounts["嘴角勾起"], undefined); // no double-count
    assert.equal(bad.json.notButHits, 1);
    assert.ok(bad.json.similesPer1kChars > 3);

    const cleanPath = path.join(tmp, "clean.md");
    const clean = "## 第1章 干净正文\n\n雨点砸在铁皮棚上。林辰把三联单拍在柜台，手指按住被涂改的日期栏。陈管事盯着签名看了三秒，伸手去抽账册，被林辰一巴掌按住手腕。装卸工们围到门边，没人吭声。大东家推门进来，先看了看封条，又看向账册右下角的私印。\n";
    await writeFile(cleanPath, clean, "utf8");
    const good = runCli(["check-style", cleanPath]);
    assert.equal(good.status, 0);
    assert.equal(good.json.passed, true);
    assert.equal(good.json.clicheHits, 0);
    assert.equal(good.json.notButHits, 0);
    assert.equal(good.json.simileCount, 0);
  });
});

test("9. sync-obsidian never overwrites handwritten Obsidian notes inside or without sync markers", async () => {
  await withTempDir(async (tmp) => {
    const vaultDir = path.join(tmp, "obsidian-preserve");
    assert.equal(runCli(["init", vaultDir, "--title", "防覆盖测试"]).status, 0);
    await writeFile(path.join(vaultDir, ".ani-novel/ledger.yaml"), stringifyYaml(VALID_LEDGER), "utf8");

    // Pre-existing user note WITHOUT markers
    const userNotePath = path.join(vaultDir, "03_台账/伏笔.md");
    const manualContent = "---\ntags: [我的伏笔笔记]\n---\n\n# 我的手工伏笔备忘\n\n第10章一定要让老周重新出场！\n";
    await writeFile(userNotePath, manualContent, "utf8");

    const sync1 = runCli(["sync-obsidian", vaultDir]);
    assert.equal(sync1.status, 0);
    const after1 = await readFile(userNotePath, "utf8");
    assert.ok(after1.includes("第10章一定要让老周重新出场！"));
    assert.ok(after1.includes("<!-- ani-sync:start -->"));
    assert.ok(after1.includes("旧仓三日违约金期限"));

    // User adds footer notes AFTER sync end marker, then sync runs again with updated ledger
    await writeFile(userNotePath, `${after1}\n## 作者补充思考\n这里留个反转空间。\n`, "utf8");
    const updatedLedger = structuredClone(VALID_LEDGER);
    updatedLedger.openThreads[0].status = "resolved";
    await writeFile(path.join(vaultDir, ".ani-novel/ledger.yaml"), stringifyYaml(updatedLedger), "utf8");

    const sync2 = runCli(["sync-obsidian", vaultDir]);
    assert.equal(sync2.status, 0);
    const after2 = await readFile(userNotePath, "utf8");
    assert.ok(after2.includes("第10章一定要让老周重新出场！"), "header handwritten note preserved");
    assert.ok(after2.includes("这里留个反转空间。"), "footer handwritten note preserved");
    assert.ok(after2.includes("已回收（Resolved）"));
  });
});

test("10. market radar parsers keep bounded metadata, prevent cross-board mixing, and hydrate Fanqie PUA text", async () => {
  const qidianSource = { id: "qidian-new", platform: "qidian", label: "起点中文网 · 新书榜", sourceUrl: "https://m.qidian.com/rank/" };
  const qHtml = [
    '<a href="/book/123"><h2 title="新书榜第1位">雾港来信</h2><p class="subTitle">南舟 · 都市异能 · 连载</p></a>',
    '<a href="/book/999"><h2 title="畅销榜第1位">不应混入</h2><p class="subTitle">某人 · 玄幻 · 连载</p></a>',
  ].join("");
  const qItems = parseQidianRanking(qHtml, qidianSource);
  assert.equal(qItems.length, 1);
  assert.equal(qItems[0].title, "雾港来信");
  assert.equal(qItems[0].author, "南舟");
  assert.equal(qItems[0].category, "都市异能");
  assert.equal(qItems[0].heatLabel, "连载");

  const jjSource = { id: "jinjiang-new-author", platform: "jinjiang", label: "晋江文学城 · 新晋作者榜", sourceUrl: "https://m.jjwxc.net/rank/naturalmore/29" };
  const jjItems = parseJinjiangRanking('<li><a href="/book2/456">[综英美]80%领主，20%超人</a></li>', jjSource);
  assert.equal(jjItems.length, 1);
  assert.equal(jjItems[0].title, "[综英美]80%领主，20%超人");
  assert.equal(jjItems[0].author, undefined);

  const fqSource = { id: "fanqie-new", platform: "fanqie", label: "番茄小说 · 新书榜", sourceUrl: "https://fanqienovel.com/rank/1_1" };
  const fqHtml = [
    '<main>',
    '<div class="rank-book-item"><div class="book-item-index"><h1>01</h1></div><div class="title"><a href="/page/789">西幻: 禁术随便放，姐姐随便撩</a></div><div class="author"><a><span>棠花又开了</span></a></div><div class="book-item-footer">连载中 在读：12万</div></div>',
    '<div class="rank-book-item"><div class="book-item-index"><h1>02</h1></div><div class="title"><a href="/page/790">退休勇\uE4C4买\uE531魔王</a></div><div class="author"><a><span>晴空</span></a></div><div class="book-item-footer">连载中 在读：9万</div></div>',
    '<div class="rank-book-item"><div class="book-item-index"><h1>03</h1></div><div class="title"><a href="/page/791">坏掉的\uE4C4书名</a></div><div class="author"><a><span>某人</span></a></div><div class="book-item-footer">连载中</div></div>',
    '</main>',
  ].join("");
  const fqItems = parseFanqieRanking(fqHtml, fqSource);
  assert.equal(fqItems.length, 3);
  assert.equal(hasPrivateUseCharacters(fqItems[1].title), true);
  const repaired = parseFanqieDetail('<h1>退休勇者买下魔王</h1><a class="author-name-text">晴空飞鸟</a>', fqItems[1]);
  assert.equal(repaired.title, "退休勇者买下魔王");
  assert.equal(repaired.author, "晴空飞鸟");

  await withTempDir(async (tmp) => {
    const snap = await scanMarketRadar(tmp, {
      fetcher: async (url) => {
        const u = String(url);
        if (u.includes("qidian.com/rank/hotsales")) return new Response("err", { status: 503 });
        if (u.includes("fanqienovel.com/page/790")) return new Response('<h1>退休勇者买下魔王</h1><a class="author-name-text">晴空飞鸟</a>');
        if (u.includes("fanqienovel.com/page/791")) return new Response("<h1>仍含\uE4C4乱码</h1>");
        if (u.includes("fanqienovel.com")) return new Response(fqHtml);
        if (u.includes("jjwxc.net")) {
          // Encode GB18030-compatible ASCII title for test response buffer
          return new Response(Buffer.from('<li><a href="/book2/456">[综英美]80%领主，20%超人</a></li>', "utf8"));
        }
        return new Response(qHtml);
      },
    });
    assert.equal(snap.sources.filter((s) => s.status === "failed").length, 1);
    const fqNewItems = snap.items.filter((i) => i.sourceId === "fanqie-new");
    assert.equal(fqNewItems.length, 2, "unreadable PUA item dropped after detail fetch failed");
    assert.equal(fqNewItems[0].title, "西幻: 禁术随便放，姐姐随便撩");
    assert.equal(fqNewItems[1].title, "退休勇者买下魔王");
  });
});

test("11. market radar archives history, preserves tricky YAML titles, and rejects path traversal", async () => {
  await withTempDir(async (tmp) => {
    let title = "[综英美]80%领主，20%超人";
    const fetcher = async (url) => {
      const u = String(url);
      if (u.includes("qidian.com/rank/hotsales")) return new Response("err", { status: 503 });
      if (u.includes("fanqienovel.com")) return new Response('<main><div class="rank-book-item"><div class="book-item-index"><h1>01</h1></div><div class="title"><a href="/page/1">西幻: 禁术随便放</a></div><div class="author"><a><span>棠花</span></a></div><div class="book-item-footer">在读：5万</div></div></main>');
      if (u.includes("jjwxc.net")) return new Response(`<li><a href="/book2/1">${title}</a></li>`);
      return new Response(`<a href="/book/1"><h2 title="新书榜第1位">${title}</h2><p class="subTitle">南舟 · 奇幻 · 连载</p></a>`);
    };
    const first = await scanMarketRadar(tmp, { platforms: ["qidian", "fanqie"], fetcher });
    title = "老实人穿成恶毒女配后";
    const second = await scanMarketRadar(tmp, { platforms: ["qidian", "fanqie"], fetcher });
    assert.ok(Date.parse(second.capturedAt) > Date.parse(first.capturedAt), "monotonic capturedAt");

    const hist = runCli(["market-history", tmp, "--in-place"]);
    assert.equal(hist.status, 0);
    assert.equal(hist.json.count, 2);

    const firstDetail = runCli(["market-history", tmp, "--in-place", "--captured-at", first.capturedAt]);
    assert.equal(firstDetail.status, 0);
    assert.equal(firstDetail.json.snapshot.items.find((i) => i.sourceId === "qidian-new").title, "[综英美]80%领主，20%超人");
    assert.equal(firstDetail.json.snapshot.items.find((i) => i.sourceId === "fanqie-new").title, "西幻: 禁术随便放");

    const bad = runCli(["market-history", tmp, "--in-place", "--captured-at", "../../latest"]);
    assert.notEqual(bad.status, 0);
    assert.equal(bad.json.code, "INVALID_CAPTURED_AT");
  });
});

test("12. CLI market-scan/context/save-summary/export-html enforce evidence grounding and preserve handwritten notes", async () => {
  await withTempDir(async (tmp) => {
    const radarDir = path.join(tmp, "radar");
    const importPath = path.join(tmp, "import.json");
    await writeFile(importPath, JSON.stringify({
      capturedAt: "2026-12-20T01:00:00.000Z",
      items: [
        { id: "fq-1", sourceId: "fanqie-new", platform: "fanqie", rank: 1, title: "西幻：我的女仆全是灭国级灾厄", author: "绒默滴滴", heatLabel: "在读：8万", sourceUrl: "https://fanqienovel.com/page/101" },
        { id: "fq-2", sourceId: "fanqie-new", platform: "fanqie", rank: 2, title: "龙骑士：银龙小姐，别炸我了啊！", author: "鱼伞吹泡泡", heatLabel: "在读：6万", sourceUrl: "https://fanqienovel.com/page/102" },
        { id: "jj-1", sourceId: "jinjiang-new-author", platform: "jinjiang", rank: 1, title: "老实人穿成恶毒女配后", sourceUrl: "https://m.jjwxc.net/book2/201" },
        { id: "jj-2", sourceId: "jinjiang-new-author", platform: "jinjiang", rank: 2, title: "[综英美]80%领主，20%超人", sourceUrl: "https://m.jjwxc.net/book2/202" },
        { id: "jj-dup", sourceId: "jinjiang-new-author", platform: "jinjiang", rank: 3, title: "重复链接应去重", sourceUrl: "https://m.jjwxc.net/book2/202" },
      ],
    }), "utf8");

    const scan1 = runCli(["market-scan", radarDir, "--from-file", importPath, "--html"]);
    assert.equal(scan1.status, 0);
    assert.equal(scan1.json.mode, "project");
    assert.equal(scan1.json.radarRoot, path.join(radarDir, "market-radar"));

    // Verify context filtering & deduplication
    const ctx = runCli(["market-context", radarDir, "--platforms", "fanqie,jinjiang", "--exclude-ids", "fq-2"]);
    assert.equal(ctx.status, 0);
    assert.equal(ctx.json.selectedCount, 3, "excluded fq-2 and deduped jj-dup");

    // Verify evidence grounding rejects hallucinated evidence
    const badSummaryPath = path.join(tmp, "bad-summary.json");
    await writeFile(badSummaryPath, JSON.stringify({
      overview: "公开快照显示西幻与穿书题材并行出现，这只是偏好信号，不是成功保证。",
      genres: [
        { name: "西幻反差", observation: "榜单上出现多部西幻反差题材作品。", evidence: ["不存在的虚构书名XYZ"] },
        { name: "穿书轻喜", observation: "榜单可见穿书反派视角的轻量互动。", evidence: ["老实人穿成恶毒女配后"] },
      ],
      feelCards: [
        { id: "c1", label: "高反差搭档", prompt: "我想写主角与强力但难搞的搭档在西幻世界并肩解决危机的原创长篇。", reason: "来自公开快照的西幻搭档信号。" },
        { id: "c2", label: "错位身份局", prompt: "我想写主角陷入误会身份后靠务实行动翻盘的原创轻喜长篇小说。", reason: "来自公开快照的穿书错位信号。" },
        { id: "c3", label: "领地经营线", prompt: "我想写主角在高压领地环境中靠经营与规则积累势力的原创故事。", reason: "来自公开快照的领主元素信号。" },
        { id: "c4", label: "日常藏大招", prompt: "我想写外表克制普通的主角在危机时刻展现底牌的原创故事。", reason: "来自公开快照的反差人设信号。" },
      ],
    }), "utf8");
    const badRes = runCli(["market-save-summary", radarDir, "--input", badSummaryPath, "--selected-ids", "fq-1,jj-1,jj-2"]);
    assert.notEqual(badRes.status, 0);
    assert.equal(badRes.json.code, "MARKET_EVIDENCE_NOT_FOUND");

    // Accept fenced JSON response with grounded evidence
    const goodSummaryPath = path.join(tmp, "good-summary.txt");
    const goodObj = {
      overview: "公开快照显示西幻与穿书题材并行出现，这只是当前公开榜单的偏好信号，不是成功保证。",
      genres: [
        { name: "西幻反差", observation: "番茄新书榜前排可见西幻与强反差搭档组合。", evidence: ["西幻：我的女仆全是灭国级灾厄"] },
        { name: "穿书错位", observation: "晋江新晋作者榜可见老实人穿成反派配角的设定。", evidence: ["老实人穿成恶毒女配后"] },
      ],
      feelCards: [
        { id: "c1", label: "高反差搭档", prompt: "我想写主角与强力但难搞的搭档在西幻世界并肩解决危机的原创长篇。", reason: "来自公开快照的西幻搭档信号。" },
        { id: "c2", label: "错位身份局", prompt: "我想写主角陷入误会身份后靠务实行动翻盘的原创轻喜长篇小说。", reason: "来自公开快照的穿书错位信号。" },
        { id: "c3", label: "领地经营线", prompt: "我想写主角在高压领地环境中靠经营与规则积累势力的原创故事。", reason: "来自公开快照的领主元素信号。" },
        { id: "c4", label: "日常藏大招", prompt: "我想写外表克制普通的主角在危机时刻展现底牌的原创故事。", reason: "来自公开快照的反差人设信号。" },
      ],
    };
    await writeFile(goodSummaryPath, `\`\`\`json\n${JSON.stringify(goodObj)}\n\`\`\`\n`, "utf8");
    const goodRes = runCli(["market-save-summary", radarDir, "--input", goodSummaryPath, "--selected-ids", "fq-1,jj-1,jj-2", "--html"]);
    assert.equal(goodRes.status, 0);
    assert.equal(goodRes.json.warnings.length, 0);
    assert.match(goodRes.json.quickStartSeeds.genres[0].guidedPrompt, /不要模仿或复制/);
    assert.match(goodRes.json.quickStartSeeds.genres[0].autonomousPrompt, /全自动开书授权/);

    // Verify HTML renders escaped content and interactive controls
    const html = await readFile(goodRes.json.reports.html, "utf8");
    assert.ok(html.includes("热门题材雷达"));
    assert.ok(html.includes("作者未公开"));
    assert.ok(html.includes("复制 AI 分析指令"));
    assert.ok(html.includes("高反差搭档"));

    // Verify HTML escaping against XSS payloads
    const xssHtml = renderMarketRadarHtml({
      schemaVersion: 1,
      capturedAt: "2026-12-20T02:00:00.000Z",
      sources: [{ id: "fanqie-new", platform: "fanqie", label: "番茄", sourceUrl: "https://fanqienovel.com/rank/1_1", status: "succeeded", itemCount: 1 }],
      items: [{ id: "x1", sourceId: "fanqie-new", platform: "fanqie", rank: 1, title: "</script><img src=x onerror=alert(1)>", sourceUrl: "https://fanqienovel.com/page/1" }],
    }, null);
    assert.ok(!xssHtml.includes("</script><img"));
    assert.ok(xssHtml.includes("\\u003c/script\\u003e"));

    // Verify non-destructive sync block preserves user notes outside ani-sync markers
    const mdPath = goodRes.json.reports.summaryMd;
    const prevMd = await readFile(mdPath, "utf8");
    await writeFile(mdPath, `${prevMd}\n## 作者手写备忘\n这个方向可以结合商战试试！\n`, "utf8");
    const rerun = runCli(["market-save-summary", radarDir, "--input", goodSummaryPath, "--selected-ids", "fq-1,jj-1,jj-2"]);
    assert.equal(rerun.status, 0);
    const afterMd = await readFile(mdPath, "utf8");
    assert.ok(afterMd.includes("这个方向可以结合商战试试！"));

    // Verify saving summary for an older snapshot does NOT clobber latest genre-summary.yaml
    const import2Path = path.join(tmp, "import2.json");
    await writeFile(import2Path, JSON.stringify({
      capturedAt: "2026-12-20T03:00:00.000Z",
      items: [
        { id: "n1", sourceId: "qidian-new", platform: "qidian", rank: 1, title: "新快照第一名", author: "作者甲", category: "科幻", sourceUrl: "https://m.qidian.com/book/901" },
        { id: "n2", sourceId: "qidian-new", platform: "qidian", rank: 2, title: "新快照第二名", author: "作者乙", category: "仙侠", sourceUrl: "https://m.qidian.com/book/902" },
      ],
    }), "utf8");
    assert.equal(runCli(["market-scan", radarDir, "--from-file", import2Path]).status, 0);
    const oldSave = runCli(["market-save-summary", radarDir, "--captured-at", "2026-12-20T01:00:00.000Z", "--input", goodSummaryPath, "--selected-ids", "fq-1,jj-1,jj-2"]);
    assert.equal(oldSave.status, 0);
    const latestAfterOld = parseYaml(await readFile(path.join(radarDir, "market-radar", "genre-summary.yaml"), "utf8"));
    assert.equal(latestAfterOld.snapshotCapturedAt, "2026-12-20T01:00:00.000Z"); // still points to prior latest summary until new one saved
    const histOld = runCli(["market-history", radarDir, "--captured-at", "2026-12-20T01:00:00.000Z"]);
    assert.equal(histOld.json.summaryCurrent, true);
  });
});

test("13. Obsidian vault integration keeps market radar files out of status untracked list", async () => {
  await withTempDir(async (tmp) => {
    const vaultDir = path.join(tmp, "obsidian-novel");
    assert.equal(runCli(["init", vaultDir, "--title", "扫榜联动测试", "--layout", "obsidian"]).status, 0);
    const importPath = path.join(tmp, "rankings.json");
    await writeFile(importPath, JSON.stringify({
      items: [
        { id: "o1", sourceId: "fanqie-reading", platform: "fanqie", rank: 1, title: "旧仓异事录", author: "林风", heatLabel: "在读：20万", sourceUrl: "https://fanqienovel.com/page/501" },
        { id: "o2", sourceId: "qidian-new", platform: "qidian", rank: 1, title: "规则商行", author: "青木", category: "悬疑", sourceUrl: "https://m.qidian.com/book/502" },
      ],
    }), "utf8");
    const scanRes = runCli(["market-scan", vaultDir, "--from-file", importPath, "--html"]);
    assert.equal(scanRes.status, 0);
    assert.equal(scanRes.json.mode, "obsidian");
    assert.equal(scanRes.json.reportDir, path.join(vaultDir, "00_市场雷达"));
    assert.ok(scanRes.json.radarRoot.includes(path.join(".ani-novel", "market-radar")));

    const st = runCli(["status", vaultDir]);
    assert.equal(st.status, 0);
    assert.deepEqual(st.json.untracked, []);
  });
});

test("14. resolveMarketPaths routes uninitialized Obsidian vaults, plain projects, and --in-place cleanly", async () => {
  await withTempDir(async (tmp) => {
    const importPath = path.join(tmp, "rankings.json");
    await writeFile(importPath, JSON.stringify({
      items: [
        { id: "a1", sourceId: "fanqie-new", platform: "fanqie", rank: 1, title: "雾港铁律", author: "林风", sourceUrl: "https://fanqienovel.com/page/601" },
      ],
    }), "utf8");

    // 1) Outermost Obsidian vault (has .obsidian/ only, no novel-state.yaml) -> outermost 00_市场雷达 + .ani-novel/market-radar
    const obsDir = path.join(tmp, "my-obsidian-vault");
    await mkdir(path.join(obsDir, ".obsidian"), { recursive: true });
    const obsScan = runCli(["market-scan", obsDir, "--from-file", importPath]);
    assert.equal(obsScan.status, 0);
    assert.equal(obsScan.json.mode, "obsidian-vault");
    assert.equal(obsScan.json.radarRoot, path.join(obsDir, ".ani-novel", "market-radar"));
    assert.equal(obsScan.json.reportDir, path.join(obsDir, "00_市场雷达"));

    // 2) Uninitialized plain project root -> <project>/market-radar/
    const plainDir = path.join(tmp, "my-writing-project");
    await mkdir(plainDir, { recursive: true });
    const plainScan = runCli(["market-scan", plainDir, "--from-file", importPath]);
    assert.equal(plainScan.status, 0);
    assert.equal(plainScan.json.mode, "project");
    assert.equal(plainScan.json.radarRoot, path.join(plainDir, "market-radar"));

    // 3) Explicit --in-place -> standalone directly in dir
    const inPlaceDir = path.join(tmp, "custom-dir");
    const inPlaceScan = runCli(["market-scan", inPlaceDir, "--from-file", importPath, "--in-place"]);
    assert.equal(inPlaceScan.status, 0);
    assert.equal(inPlaceScan.json.mode, "standalone");
    assert.equal(inPlaceScan.json.radarRoot, inPlaceDir);
  });
});

test("15. market-status tracks summaryCurrent staleness, diffFromPrevious, HTML stale banner, and balanced preset", async () => {
  await withTempDir(async (tmp) => {
    const projDir = path.join(tmp, "demo-project");
    await mkdir(projDir, { recursive: true });

    // Generate 15 items across 2 sources (30 total)
    const batch1 = [];
    for (let i = 1; i <= 15; i += 1) {
      batch1.push({ id: `f-${i}`, sourceId: "fanqie-new", platform: "fanqie", rank: i, title: `番茄作品${i}`, author: `作者F${i}`, sourceUrl: `https://fanqienovel.com/page/${i}` });
      batch1.push({ id: `q-${i}`, sourceId: "qidian-new", platform: "qidian", rank: i, title: `起点作品${i}`, author: `作者Q${i}`, category: "奇幻", sourceUrl: `https://m.qidian.com/book/${i}` });
    }
    const f1 = path.join(tmp, "b1.json");
    await writeFile(f1, JSON.stringify({ capturedAt: "2026-12-20T01:00:00.000Z", items: batch1 }), "utf8");

    const scan1 = runCli(["market-scan", projDir, "--from-file", f1, "--html"]);
    assert.equal(scan1.status, 0);
    assert.equal(scan1.json.diffFromPrevious, null);

    // Balanced preset: multi-source caps at 10 per source (20 total); single-source keeps all 15 (<=30)
    const ctxBalancedMulti = runCli(["market-context", projDir, "--preset", "balanced"]);
    assert.equal(ctxBalancedMulti.status, 0);
    assert.equal(ctxBalancedMulti.json.preset, "balanced");
    assert.equal(ctxBalancedMulti.json.selectedCount, 20);

    const ctxBalancedSingle = runCli(["market-context", projDir, "--preset", "balanced", "--sources", "qidian-new"]);
    assert.equal(ctxBalancedSingle.status, 0);
    assert.equal(ctxBalancedSingle.json.selectedCount, 15);

    const ctxFull = runCli(["market-context", projDir]);
    assert.equal(ctxFull.status, 0);
    assert.equal(ctxFull.json.selectedCount, 30);

    // Save grounded summary -> market-status reports summaryCurrent: true
    const sumPath = path.join(tmp, "sum.json");
    await writeFile(sumPath, JSON.stringify({
      overview: "公开快照呈现番茄与起点多题材并存，仅作灵感参考，不是成功保证。",
      genres: [
        { name: "奇幻成长", observation: "起点新书榜出现多部奇幻标签作品。", evidence: ["奇幻", "起点作品1"] },
        { name: "高频爽点", observation: "番茄新书榜前排作品节奏明快。", evidence: ["番茄作品1"] },
      ],
      feelCards: [
        { id: "growth", label: "成长破局", prompt: "我想写主角靠独特专业能力逐步突破困境的原创长篇故事。", reason: "来自公开快照中的奇幻成长信号。" },
        { id: "pace", label: "快节奏反杀", prompt: "我想写前三章即刻兑现首次反击并持续升级的原创网文。", reason: "来自公开快照中的番茄新书信号。" },
        { id: "rule", label: "规则智斗", prompt: "我想写主角拆解异常规则并借势翻盘的原创长篇故事。", reason: "来自公开快照中的悬念对抗信号。" },
        { id: "guild", label: "势力经营", prompt: "我想写主角从小资源起步逐步建立势力的原创长篇故事。", reason: "来自公开快照中的经营成长信号。" },
      ],
    }), "utf8");
    assert.equal(runCli(["market-save-summary", projDir, "--input", sumPath, "--html"]).status, 0);

    const st1 = runCli(["market-status", projDir]);
    assert.equal(st1.status, 0);
    assert.equal(st1.json.summaryCurrent, true);
    assert.equal(st1.json.historyCount, 1);

    // Refresh rankings with 2 new entries & 2 dropped entries -> summaryCurrent flips to false + diffFromPrevious + HTML stale banner
    const batch2 = [
      ...batch1.filter((x) => x.id !== "f-15" && x.id !== "q-15"),
      { id: "f-new", sourceId: "fanqie-new", platform: "fanqie", rank: 15, title: "新上榜番茄书", author: "新人A", sourceUrl: "https://fanqienovel.com/page/999" },
      { id: "q-new", sourceId: "qidian-new", platform: "qidian", rank: 15, title: "新上榜起点书", author: "新人B", category: "科幻", sourceUrl: "https://m.qidian.com/book/999" },
    ];
    const f2 = path.join(tmp, "b2.json");
    await writeFile(f2, JSON.stringify({ capturedAt: "2026-12-20T02:00:00.000Z", items: batch2 }), "utf8");
    const scan2 = runCli(["market-scan", projDir, "--from-file", f2, "--html"]);
    assert.equal(scan2.status, 0);
    assert.equal(scan2.json.summaryCurrent, false);
    assert.equal(scan2.json.diffFromPrevious.totalAdded, 2);
    assert.equal(scan2.json.diffFromPrevious.totalRemoved, 2);
    assert.ok(scan2.json.diffFromPrevious.newEntries.some((e) => e.title === "新上榜番茄书"));

    const st2 = runCli(["market-status", projDir]);
    assert.equal(st2.status, 0);
    assert.equal(st2.json.summaryCurrent, false);
    assert.equal(st2.json.historyCount, 2);

    const staleHtml = await readFile(scan2.json.reports.html, "utf8");
    assert.ok(staleHtml.includes("staleSummaryBanner"));
    assert.ok(staleHtml.includes("榜单已更新，当前分析基于旧快照"));
    assert.ok(staleHtml.includes("复制重新扫榜指令"));

    const snapMd = await readFile(scan2.json.reports.snapshotMd, "utf8");
    assert.ok(snapMd.includes("新上榜 2 本，下榜 2 本"));
  });
});

test("16. market-quickstart selects genre/feelCard seeds, records author preferences, and keeps Obsidian status clean", async () => {
  await withTempDir(async (tmp) => {
    const vaultDir = path.join(tmp, "obsidian-quickstart");
    assert.equal(runCli(["init", vaultDir, "--title", "雷达开书测试", "--layout", "obsidian"]).status, 0);
    const importPath = path.join(tmp, "rankings.json");
    await writeFile(importPath, JSON.stringify({
      items: [
        { id: "qs-1", sourceId: "fanqie-new", platform: "fanqie", rank: 1, title: "废城商栈", author: "青风", heatLabel: "在读：10万", sourceUrl: "https://fanqienovel.com/page/801" },
        { id: "qs-2", sourceId: "qidian-new", platform: "qidian", rank: 1, title: "诡律调查员", author: "白石", category: "悬疑", sourceUrl: "https://m.qidian.com/book/802" },
      ],
    }), "utf8");
    assert.equal(runCli(["market-scan", vaultDir, "--from-file", importPath]).status, 0);

    const sumPath = path.join(tmp, "qs-summary.json");
    await writeFile(sumPath, JSON.stringify({
      overview: "公开快照可见经营与规则悬疑两类信号，仅作灵感参考，不是成功保证。",
      genres: [
        { name: "废城经营", observation: "标题出现经营与商栈元素。", evidence: ["废城商栈"] },
        { name: "规则悬疑", observation: "分类与书名出现规则调查悬疑元素。", evidence: ["悬疑", "诡律调查员"] },
      ],
      feelCards: [
        { id: "biz", label: "商栈经营", prompt: "我想写主角在危机四伏的边城通过经营商栈步步做大的原创长篇。", reason: "来自公开快照的经营信号。" },
        { id: "rule", label: "规则破局", prompt: "我想写主角通过试错与推理拆解异常规则并存活变强的原创长篇。", reason: "来自公开快照的悬疑规则信号。" },
        { id: "power", label: "低开高走", prompt: "我想写小人物靠信息差与实干在高压环境中翻盘的原创长篇。", reason: "来自公开快照的成长信号。" },
        { id: "rival", label: "强强对抗", prompt: "我想写主角与强硬对手围绕资源和真相博弈的原创长篇。", reason: "来自公开快照的冲突信号。" },
      ],
    }), "utf8");
    assert.equal(runCli(["market-save-summary", vaultDir, "--input", sumPath]).status, 0);

    // Pick by 1-based index (guided mode + record-pref)
    const pick1 = runCli(["market-quickstart", vaultDir, "--pick", "1", "--mode", "guided", "--record-pref"]);
    assert.equal(pick1.status, 0);
    assert.equal(pick1.json.picked.label, "废城经营");
    assert.match(pick1.json.picked.prompt, /三个差异明显的原创故事种子/);
    assert.match(pick1.json.picked.prompt, /不要模仿或复制/);
    assert.equal(pick1.json.preference.totalSignals, 1);

    // Pick by feel card id (autonomous_opening mode + record-pref)
    const pick2 = runCli(["market-quickstart", vaultDir, "--pick", "rule", "--mode", "autonomous_opening", "--record-pref"]);
    assert.equal(pick2.status, 0);
    assert.equal(pick2.json.picked.id, "feel:rule");
    assert.match(pick2.json.picked.prompt, /全自动开书授权/);
    assert.equal(pick2.json.preference.totalSignals, 2);

    // Verify author-preferences.yaml written under .ani-novel/ AND status remains clean
    const prefYaml = parseYaml(await readFile(path.join(vaultDir, ".ani-novel", "author-preferences.yaml"), "utf8"));
    assert.equal(prefYaml.signals.length, 2);
    assert.equal(prefYaml.signals[0].value, "废城经营");
    assert.equal(prefYaml.signals[1].value, "规则破局");

    const st = runCli(["status", vaultDir]);
    assert.equal(st.status, 0);
    assert.deepEqual(st.json.untracked, []);
  });
});

test("17. runTransactionalWrites rolls back modified and newly created files on failure", async () => {
  await withTempDir(async (tmp) => {
    const fileA = path.join(tmp, "a.txt");
    const fileB = path.join(tmp, "b.txt");
    await writeFile(fileA, "old", "utf8");

    await assert.rejects(() => runTransactionalWrites([
      { filePath: fileA, content: "new" },
      { filePath: fileB, content: "created" },
      { filePath: path.join(fileA, "child.txt"), content: "boom" },
    ]));

    assert.equal(await readFile(fileA, "utf8"), "old");
    await assert.rejects(() => readFile(fileB, "utf8"), { code: "ENOENT" });
  });
});

test("18. advance-volume clears confirmedPlan and set-phase completed blocks commit-chapter with NOVEL_COMPLETED", async () => {
  await withTempDir(async (tmp) => {
    const novelDir = path.join(tmp, "std-novel");
    assert.equal(runCli(["init", novelDir, "--title", "多卷测试", "--layout", "standard"]).status, 0);
    await writeFile(path.join(novelDir, "book/blueprint.md"), "# 蓝图\n\n一句话故事：多卷测试。\n", "utf8");
    await writeFile(path.join(novelDir, "book/ledger.yaml"), stringifyYaml(VALID_LEDGER), "utf8");
    await writeFile(path.join(novelDir, "book/tension-curve.yaml"), stringifyYaml(makeBookCurve()), "utf8");
    await writeFile(path.join(novelDir, "book/characters/hero.md"), VALID_CHAR, "utf8");
    await writeFile(path.join(novelDir, "volumes/volume-001.md"), makeVolumePlan([1, 2, 3]), "utf8");
    await writeFile(path.join(novelDir, "volumes/volume-001-tension.yaml"), stringifyYaml(makeVolumeCurve([1, 2, 3])), "utf8");
    assert.equal(runCli(["sync-hashes", novelDir, "--align-basis", "--confirm-plan"]).status, 0);

    const adv = runCli(["advance-volume", novelDir]);
    assert.equal(adv.status, 0);
    assert.equal(adv.json.currentVolume, 2);
    assert.equal(adv.json.planConfirmed, false);

    const st = runCli(["status", novelDir]);
    assert.equal(st.status, 0);
    assert.equal(st.json.novel.currentVolume, 2);
    assert.equal(st.json.novel.planConfirmed, false);

    const draftPath = path.join(tmp, "draft.md");
    const criticPath = path.join(tmp, "critic.json");
    await writeFile(draftPath, "## 第1章 测试\n\n林辰推开旧仓门，把账册拍在桌上。\n", "utf8");
    await writeFile(criticPath, JSON.stringify({ verdict: "accepted", continuityDelta: { changes: [] } }), "utf8");
    const commitMissing = runCli(["commit-chapter", novelDir, "--chapter", "1", "--text", draftPath, "--critic", criticPath]);
    assert.notEqual(commitMissing.status, 0);
    assert.equal(commitMissing.json.code, "PRODUCTION_PLAN_INCOMPLETE");

    const done = runCli(["set-phase", novelDir, "--phase", "completed"]);
    assert.equal(done.status, 0);
    assert.equal(done.json.phase, "completed");

    const stDone = runCli(["status", novelDir]);
    assert.equal(stDone.json.novel.phase, "completed");

    const blocked = runCli(["commit-chapter", novelDir, "--chapter", "1", "--text", draftPath, "--critic", criticPath]);
    assert.notEqual(blocked.status, 0);
    assert.equal(blocked.json.code, "NOVEL_COMPLETED");

    const badPhase = runCli(["set-phase", novelDir, "--phase", "archived"]);
    assert.notEqual(badPhase.status, 0);
    assert.equal(badPhase.json.code, "INVALID_PHASE");
  });
});

test("19. split-reference rejects ReDoS-prone custom patterns and accepts safe patterns", async () => {
  await withTempDir(async (tmp) => {
    const src = path.join(tmp, "ref.txt");
    const out = path.join(tmp, "out");
    await writeFile(src, "第1回 开端\n正文一。\n第2回 推进\n正文二。\n第3回 转折\n正文三。\n", "utf8");

    for (const unsafe of ["^第(?=\\d)", "^(第)\\1", "^(.+)+章"]) {
      const res = runCli(["split-reference", src, "--out", out, "--pattern", unsafe]);
      assert.notEqual(res.status, 0, `expected failure for ${unsafe}`);
      assert.equal(res.json.code, "UNSAFE_CHAPTER_PATTERN", `unexpected code for ${unsafe}: ${res.json.code}`);
    }

    const ok = runCli(["split-reference", src, "--out", out, "--pattern", "^第[0-9]+回"]);
    assert.equal(ok.status, 0);
    assert.equal(ok.json.method, "headings");
    assert.equal(ok.json.totalChapters, 3);
  });
});

test("20. adaptation lifecycle strips evidence, blocks ADAPTATION_EVIDENCE_LEAK, and marks stale on authority edits", async () => {
  await withTempDir(async (tmp) => {
    const novelDir = path.join(tmp, "adapt-novel");
    assert.equal(runCli(["init", novelDir, "--title", "迁移测试", "--layout", "standard"]).status, 0);
    await writeFile(path.join(novelDir, "book/blueprint.md"), "# 蓝图\n\n一句话故事：旧仓反杀。\n", "utf8");
    await writeFile(path.join(novelDir, "book/ledger.yaml"), stringifyYaml(VALID_LEDGER), "utf8");
    await writeFile(path.join(novelDir, "book/tension-curve.yaml"), stringifyYaml(makeBookCurve()), "utf8");
    await writeFile(path.join(novelDir, "book/characters/hero.md"), VALID_CHAR, "utf8");
    assert.equal(runCli(["sync-hashes", novelDir, "--align-basis"]).status, 0);

    const inputPath = path.join(tmp, "proposal.json");
    await writeFile(inputPath, JSON.stringify({
      referenceId: "ref-001",
      selectedInsights: [
        {
          id: "ins-1",
          title: "限时赌约加压",
          mechanism: "用清晰倒计时迫使主角立刻采取有代价的行动。",
          fitFor: "开篇前三章立住危机",
          doNotCopy: "不要复制参考书的专名与赌局道具",
          adaptationHint: "绑定旧仓三日违约金",
          evidence: [{ chapterId: "chapter-0001", excerpt: "这是参考书原文摘录必须被剥离" }],
        },
      ],
      summary: "把限时加压机制适配到旧仓结算危机中。",
      constraints: {
        planning: ["第 1–3 章每章推进倒计时"],
        writing: ["明确写出剩余时间与失去筹码的代价"],
        review: ["检查是否复制参考书专名或道具"],
      },
    }), "utf8");

    const prop1 = runCli(["adapt-proposal", novelDir, "--input", inputPath]);
    assert.equal(prop1.status, 0);
    assert.equal(prop1.json.proposal.status, "proposed");
    assert.equal("evidence" in prop1.json.proposal.selectedInsights[0], false, "evidence must be stripped");

    const st1 = runCli(["status", novelDir]);
    assert.equal(st1.status, 0);
    assert.deepEqual(st1.json.untracked, []);

    const appr1 = runCli(["approve-adaptation", novelDir, "--id", prop1.json.id, "--action", "approve"]);
    assert.equal(appr1.status, 0);
    assert.equal(appr1.json.status, "approved");

    // Second proposal -> modify blueprint -> approve fails ADAPTATION_STALE & flips status to stale
    const prop2 = runCli(["adapt-proposal", novelDir, "--input", inputPath]);
    assert.equal(prop2.status, 0);
    await writeFile(path.join(novelDir, "book/blueprint.md"), "# 蓝图\n\n一句话故事：修改后的旧仓反杀。\n", "utf8");
    const staleRes = runCli(["approve-adaptation", novelDir, "--id", prop2.json.id, "--action", "approve"]);
    assert.notEqual(staleRes.status, 0);
    assert.equal(staleRes.json.code, "ADAPTATION_STALE");
    const staleYaml = parseYaml(await readFile(path.join(novelDir, prop2.json.path), "utf8"));
    assert.equal(staleYaml.status, "stale");

    // Hand-written proposal leaking evidence fails validate
    const leakPath = path.join(novelDir, "workspace/references/adaptations/leak.yaml");
    await writeFile(leakPath, stringifyYaml({
      schemaVersion: 1,
      id: "leak",
      status: "proposed",
      scope: { fromChapter: 1, toChapter: 3 },
      selectedInsights: [{ id: "bad", title: "泄漏测试", evidence: ["原文证据"] }],
    }), "utf8");
    const valRes = runCli(["validate", novelDir]);
    assert.notEqual(valRes.status, 0);
    assert.equal(valRes.json.code, "VALIDATION_FAILED");
    assert.ok(valRes.json.details.errors.some((e) => e.includes("ADAPTATION_EVIDENCE_LEAK")));
  });
});

test("21. assemble-context builds 9-layer writer/critic packages with preferences and approved adaptations", async () => {
  await withTempDir(async (tmp) => {
    const novelDir = path.join(tmp, "ctx-novel");
    assert.equal(runCli(["init", novelDir, "--title", "上下文组装测试", "--layout", "standard"]).status, 0);
    await writeFile(path.join(novelDir, "book/blueprint.md"), "# 蓝图\n\n一句话故事：旧仓智斗。\n", "utf8");
    await writeFile(path.join(novelDir, "book/ledger.yaml"), stringifyYaml(VALID_LEDGER), "utf8");
    await writeFile(path.join(novelDir, "book/tension-curve.yaml"), stringifyYaml(makeBookCurve()), "utf8");
    await writeFile(path.join(novelDir, "book/characters/hero.md"), VALID_CHAR, "utf8");
    await writeFile(path.join(novelDir, "volumes/volume-001.md"), makeVolumePlan([1, 2, 3]), "utf8");
    await writeFile(path.join(novelDir, "volumes/volume-001-tension.yaml"), stringifyYaml(makeVolumeCurve([1, 2, 3])), "utf8");
    await writeFile(path.join(novelDir, "chapters/chapter-001.md"), "## 第1章 入局\n\n林辰按住货单，当众拆穿了陈管事的涂改痕迹。\n", "utf8");
    assert.equal(runCli(["sync-hashes", novelDir, "--align-basis", "--confirm-plan"]).status, 0);

    // Record 2 preferences
    assert.equal(runCli(["pref", novelDir, "--add", "--kind", "like", "--value", "偏好短句冲突节奏", "--scope", "novel"]).status, 0);
    assert.equal(runCli(["pref", novelDir, "--add", "--kind", "dislike", "--value", "不喜欢大段说教", "--scope", "global"]).status, 0);
    const prefList = runCli(["pref", novelDir, "--list"]);
    assert.equal(prefList.status, 0);
    assert.equal(prefList.json.signals.length, 2);

    // Create & approve adaptation covering chapters 2-3
    const propPath = path.join(tmp, "p.json");
    await writeFile(propPath, JSON.stringify({
      selectedInsights: [{ id: "ins-a", title: "双层信息差", mechanism: "双方各藏一张底牌", fitFor: "对峙章", doNotCopy: "勿抄原书信物", adaptationHint: "用复写底联替代" }],
      summary: "增强第2–3章对峙张力",
      constraints: {
        planning: ["每章一次信息反转"],
        writing: ["写作约束：保留复写联悬念"],
        review: ["审查约束：核对知情边界"],
      },
    }), "utf8");
    const prop = runCli(["adapt-proposal", novelDir, "--input", propPath, "--from", "2", "--to", "3"]);
    assert.equal(prop.status, 0);
    assert.equal(runCli(["approve-adaptation", novelDir, "--id", prop.json.id, "--action", "approve"]).status, 0);

    const wCtx = runCli(["assemble-context", novelDir, "--chapter", "2", "--role", "writer", "--brief", "突出反杀节奏"]);
    assert.equal(wCtx.status, 0);
    assert.ok(wCtx.json.layers.chapterCard.includes("第 2 章"));
    assert.deepEqual(wCtx.json.layers.tensionWindow.map((p) => p.chapter), [1, 2, 3]);
    assert.ok(wCtx.json.layers.previousChapter.content.includes("林辰按住货单"));
    assert.equal(wCtx.json.layers.brief, "突出反杀节奏");
    assert.equal(wCtx.json.layers.recentPreferences.length, 2);
    assert.deepEqual(wCtx.json.layers.activeAdaptations[0].constraints, ["写作约束：保留复写联悬念"]);
    assert.equal(wCtx.json.layers.activeAdaptations[0].doNotCopy, undefined);

    const cCtx = runCli(["assemble-context", novelDir, "--chapter", "2", "--role", "critic"]);
    assert.equal(cCtx.status, 0);
    assert.deepEqual(cCtx.json.layers.activeAdaptations[0].constraints, ["审查约束：核对知情边界"]);
    assert.equal(cCtx.json.layers.activeAdaptations[0].doNotCopy[0].doNotCopy, "勿抄原书信物");
  });
});

test("22. upgraded check-style flags emotion-telling, preachy endings, extra-cliches, filler dialogue tags & long paragraphs", async () => {
  await withTempDir(async (tmp) => {
    const badPath = path.join(tmp, "bad-style.md");
    const longPara = "雨点落下来。".repeat(45); // 270 non-space chars
    const badText = [
      "## 第1章 测试",
      "他感到一阵莫名的焦躁，内心泛起一阵波澜，专属雷词悄然出现。",
      "“走。”他淡淡道。“留。”她冷冷道。“别吵。”他补充道。“坐下。”他解释道。",
      longPara,
      "那一刻他终于懂得，命运的齿轮已经开始转动。",
    ].join("\n\n");
    await writeFile(badPath, badText, "utf8");
    const res = runCli(["check-style", badPath, "--extra-cliches", "专属雷词"]);
    assert.equal(res.status, 0);
    assert.equal(res.json.passed, false);
    assert.equal(res.json.clicheCounts["感到一阵莫名的"], 1);
    assert.equal(res.json.clicheCounts["一阵莫名的"], undefined, "longest-first mask avoids double counting");
    assert.equal(res.json.clicheCounts["内心泛起一阵"], 1);
    assert.equal(res.json.clicheCounts["专属雷词"], 1);
    assert.ok(res.json.endingPreachyHits >= 1);
    assert.ok(res.json.dialogueTagHits >= 4);
    assert.equal(res.json.longParagraphCount, 1);
    assert.ok(res.json.advisories.length >= 2);

    const cleanPath = path.join(tmp, "clean-style.md");
    await writeFile(cleanPath, "## 第1章 干净\n\n门栓落下。林辰把钥匙揣进内袋，转身踩上木梯。楼下传来账册合拢的声响。\n", "utf8");
    const clean = runCli(["check-style", cleanPath]);
    assert.equal(clean.status, 0);
    assert.equal(clean.json.passed, true);
    assert.equal(clean.json.advisories.length, 0);
  });
});

test("23. Obsidian 00_作品总览.md dashboard preserves handwritten notes and market radar supports keyword/category/searchBox", async () => {
  await withTempDir(async (tmp) => {
    const vaultDir = path.join(tmp, "dash-vault");
    assert.equal(runCli(["init", vaultDir, "--title", "仪表盘测试", "--layout", "obsidian"]).status, 0);
    await writeFile(path.join(vaultDir, ".ani-novel/ledger.yaml"), stringifyYaml(VALID_LEDGER), "utf8");
    assert.equal(runCli(["sync-hashes", vaultDir]).status, 0);

    const s1 = runCli(["sync-obsidian", vaultDir]);
    assert.equal(s1.status, 0);
    assert.equal(s1.json.dashboardFile, "00_作品总览.md");
    const dashPath = path.join(vaultDir, "00_作品总览.md");
    const d1 = await readFile(dashPath, "utf8");
    assert.ok(d1.includes("<!-- ani-sync:start -->"));
    assert.ok(d1.includes("[[世界观]]"));

    await writeFile(dashPath, `${d1}\n## 我的灵感便笺\n记得补齐第三卷大纲。\n`, "utf8");
    assert.equal(runCli(["sync-obsidian", vaultDir]).status, 0);
    const d2 = await readFile(dashPath, "utf8");
    assert.ok(d2.includes("记得补齐第三卷大纲。"), "handwritten note on dashboard preserved");

    const st = runCli(["status", vaultDir]);
    assert.equal(st.status, 0);
    assert.deepEqual(st.json.untracked, []);

    // Market radar keyword / category / HTML searchBox
    const imp = path.join(tmp, "mkt.json");
    await writeFile(imp, JSON.stringify({
      items: [
        { id: "k1", sourceId: "qidian-new", platform: "qidian", rank: 1, title: "西幻领主日志", author: "甲", category: "奇幻", sourceUrl: "https://m.qidian.com/book/1" },
        { id: "k2", sourceId: "qidian-new", platform: "qidian", rank: 2, title: "都市旧仓账本", author: "乙", category: "都市", sourceUrl: "https://m.qidian.com/book/2" },
        { id: "k3", sourceId: "fanqie-new", platform: "fanqie", rank: 1, title: "西幻灾厄女仆", author: "丙", category: "轻小说", sourceUrl: "https://fanqienovel.com/page/3" },
      ],
    }), "utf8");
    const scan = runCli(["market-scan", vaultDir, "--from-file", imp, "--html"]);
    assert.equal(scan.status, 0);
    const html = await readFile(scan.json.reports.html, "utf8");
    assert.ok(html.includes('id="searchBox"'));

    const byKw = runCli(["market-context", vaultDir, "--keyword", "西幻"]);
    assert.equal(byKw.status, 0);
    assert.equal(byKw.json.selectedCount, 2);

    const byCat = runCli(["market-context", vaultDir, "--category", "都市"]);
    assert.equal(byCat.status, 0);
    assert.equal(byCat.json.selectedCount, 1);
    assert.equal(byCat.json.items[0].id, "k2");
  });
});

test("24. Multi-novel Obsidian vault keeps novels isolated at first level and hoists market radar exclusively to outermost vault root", async () => {
  await withTempDir(async (tmp) => {
    const vaultRoot = path.join(tmp, "MyObsidianVault");
    await mkdir(path.join(vaultRoot, ".obsidian"), { recursive: true });

    const bookA = path.join(vaultRoot, "旧仓账本");
    const bookB = path.join(vaultRoot, "星海商途");
    assert.equal(runCli(["init", bookA, "--title", "旧仓账本", "--layout", "obsidian"]).status, 0);
    assert.equal(runCli(["init", bookB, "--title", "星海商途", "--layout", "obsidian"]).status, 0);
    await writeFile(path.join(bookA, ".ani-novel/ledger.yaml"), stringifyYaml(VALID_LEDGER), "utf8");
    assert.equal(runCli(["sync-hashes", bookA]).status, 0);

    const imp = path.join(tmp, "vault-rankings.json");
    await writeFile(imp, JSON.stringify({
      items: [
        { id: "v1", sourceId: "fanqie-new", platform: "fanqie", rank: 1, title: "废城商栈", author: "青风", sourceUrl: "https://fanqienovel.com/page/901" },
        { id: "v2", sourceId: "qidian-new", platform: "qidian", rank: 1, title: "星海商路", author: "南舟", category: "科幻", sourceUrl: "https://m.qidian.com/book/902" },
      ],
    }), "utf8");

    // Calling market-scan on first-level novel folder bookA automatically hoists to vaultRoot outermost folder!
    const scanFromBook = runCli(["market-scan", bookA, "--from-file", imp, "--html"]);
    assert.equal(scanFromBook.status, 0);
    assert.equal(scanFromBook.json.mode, "obsidian-vault");
    assert.equal(scanFromBook.json.radarRoot, path.join(vaultRoot, ".ani-novel", "market-radar"));
    assert.equal(scanFromBook.json.reportDir, path.join(vaultRoot, "00_市场雷达"));

    // Confirm bookA itself has NO market-radar files and status stays clean
    await assert.rejects(() => readFile(path.join(bookA, "00_市场雷达", "最新榜单快照.md"), "utf8"), { code: "ENOENT" });
    await assert.rejects(() => readFile(path.join(bookA, "04_资料与审查", "market-radar", "最新榜单快照.md"), "utf8"), { code: "ENOENT" });
    assert.deepEqual(runCli(["status", bookA]).json.untracked, []);
    assert.deepEqual(runCli(["status", bookB]).json.untracked, []);

    // Save summary from vaultRoot, then quickstart from bookA -> reads shared vault summary & writes preference to bookA!
    const sumFile = path.join(tmp, "vault-sum.json");
    await writeFile(sumFile, JSON.stringify({
      overview: "本次公开快照呈现经营与科幻商路两类信号，仅作灵感参考，不是成功保证。",
      genres: [
        { name: "废城经营", observation: "标题可见废城与商栈经营线索。", evidence: ["废城商栈"] },
        { name: "星海科幻", observation: "分类与标题出现星海科幻商路题材。", evidence: ["科幻", "星海商路"] },
      ],
      feelCards: [
        { id: "biz", label: "边城经营", prompt: "我想写主角在废城依靠商栈经营与信息差破局的原创长篇。", reason: "来自公开快照的经营信号。" },
        { id: "sci", label: "星际商途", prompt: "我想写主角在星际航道靠贸易规则与布局崛起的原创科幻长篇。", reason: "来自公开快照的科幻信号。" },
        { id: "rule", label: "规则博弈", prompt: "我想写主角拆解势力规则并反杀强敌的原创长篇故事。", reason: "来自公开快照的博弈信号。" },
        { id: "rise", label: "底层逆袭", prompt: "我想写底层小人物抓住商机步步攀升的原创长篇故事。", reason: "来自公开快照的成长信号。" },
      ],
    }), "utf8");
    assert.equal(runCli(["market-save-summary", vaultRoot, "--input", sumFile]).status, 0);

    const qs = runCli(["market-quickstart", bookA, "--pick", "1", "--mode", "guided", "--record-pref"]);
    assert.equal(qs.status, 0);
    assert.equal(qs.json.picked.label, "废城经营");
    assert.equal(qs.json.preference.preferencesPath, path.join(bookA, ".ani-novel", "author-preferences.yaml"));

    // Dashboard inside bookA automatically detects and links outermost vault market radar notes
    assert.equal(runCli(["sync-obsidian", bookA]).status, 0);
    const dashA = await readFile(path.join(bookA, "00_作品总览.md"), "utf8");
    assert.ok(dashA.includes("[[最新榜单快照]]"));
    assert.ok(dashA.includes("[[最新题材分析]]"));

    // Reusing existing custom folder name '市场雷达' if present at vault root
    const vault2 = path.join(tmp, "VaultCustomName");
    await mkdir(path.join(vault2, ".obsidian"), { recursive: true });
    await mkdir(path.join(vault2, "市场雷达"), { recursive: true });
    const customScan = runCli(["market-scan", vault2, "--from-file", imp]);
    assert.equal(customScan.status, 0);
    assert.equal(customScan.json.reportDir, path.join(vault2, "市场雷达"));
  });
});

test("25. renderMarketRadarHtml inline script parses cleanly with zero JS syntax errors", () => {
  const sampleSnapshot = {
    schemaVersion: 1,
    capturedAt: "2026-12-20T14:36:48.543Z",
    sources: [
      { id: "fanqie-new", platform: "fanqie", label: "番茄小说 · 新书榜", sourceUrl: "https://fanqienovel.com/rank/1_1", status: "succeeded", itemCount: 1 },
      { id: "jinjiang-monthly", platform: "jinjiang", label: "晋江文学城 · 月度榜", sourceUrl: "https://m.jjwxc.net/rank/naturalmore/5", status: "succeeded", itemCount: 1 },
    ],
    items: [
      { id: "fq1", sourceId: "fanqie-new", platform: "fanqie", rank: 1, title: "雾港商栈", author: "作者甲", category: "奇幻", sourceUrl: "https://fanqienovel.com/page/1" },
      { id: "jj1", sourceId: "jinjiang-monthly", platform: "jinjiang", rank: 1, title: "</script><img src=x onerror=alert(1)>", author: "作者乙", sourceUrl: "https://m.jjwxc.net/book2/2" },
    ],
  };

  for (const summary of [null, {
    snapshotCapturedAt: sampleSnapshot.capturedAt,
    overview: "仅作灵感参考，不是成功保证。",
    genres: [{ name: "雾城经营", observation: "经营信号", evidence: ["雾港商栈"] }],
    feelCards: [{ id: "f1", label: "边城经营", prompt: "原创边城经营故事", reason: "公开快照信号" }],
  }]) {
    const html = renderMarketRadarHtml(sampleSnapshot, summary);
    const match = html.match(/<script>([\s\S]*?)<\/script>/);
    assert.ok(match, "HTML must include an inline <script> block");
    assert.doesNotThrow(() => new vm.Script(match[1], { filename: "market-radar-inline.js" }));
    assert.ok(match[1].includes('].join("\\n");'), "Generated JS must use escaped newline literal");
    assert.ok(html.includes('id="selectAllVisibleBtn"'));
    assert.ok(html.includes('id="clearAllVisibleBtn"'));
    assert.ok(html.includes('id="copyModalBackdrop"'));
  }
});

test("26. buildModularSkills produces 4 self-contained skills that run independently in isolated directories", async () => {
  const buildRes = await buildModularSkills(path.resolve(__dirname, ".."));
  assert.equal(buildRes.ok, true);
  assert.equal(buildRes.count, 4);

  const runBin = (scriptPath, args) => {
    const stdout = execFileSync(process.execPath, [scriptPath, ...args], { encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] });
    return JSON.parse(stdout);
  };

  await withTempDir(async (tmp) => {
    const isolatedSkills = path.join(tmp, "deployed-skills");
    await cp(buildRes.skillsDir, isolatedSkills, { recursive: true });

    // 1) Master router references all 3 specialist skills & handoff rule
    const routerMd = await readFile(path.join(isolatedSkills, "ani-novel-router", "SKILL.md"), "utf8");
    assert.ok(routerMd.includes("ani-market-radar"));
    assert.ok(routerMd.includes("ani-novel-writer"));
    assert.ok(routerMd.includes("ani-novel-deconstruct"));
    assert.ok(routerMd.includes("收尾推荐原则"));

    // All 3 specialist skills include mandatory next-step recommendation rules
    const marketSkillMd = await readFile(path.join(isolatedSkills, "ani-market-radar", "SKILL.md"), "utf8");
    assert.ok(marketSkillMd.includes("完成后下一步推荐"));
    assert.ok(marketSkillMd.includes("ani-novel-writer"));
    const writerSkillMd = await readFile(path.join(isolatedSkills, "ani-novel-writer", "SKILL.md"), "utf8");
    assert.ok(writerSkillMd.includes("完成后下一步推荐"));
    assert.ok(writerSkillMd.includes("ani-market-radar"));
    assert.ok(writerSkillMd.includes("ani-novel-deconstruct"));
    const deconstructSkillMd = await readFile(path.join(isolatedSkills, "ani-novel-deconstruct", "SKILL.md"), "utf8");
    assert.ok(deconstructSkillMd.includes("完成后下一步推荐"));
    assert.ok(deconstructSkillMd.includes("ani-novel-writer"));

    // 2) ani-market-radar works completely standalone in isolated directory
    const marketRef = await readFile(path.join(isolatedSkills, "ani-market-radar", "references", "09-market-radar.md"), "utf8");
    assert.ok(!marketRef.includes("scripts/novel_cli.mjs"));
    assert.ok(marketRef.includes("scripts/market_cli.mjs"));

    const marketCli = path.join(isolatedSkills, "ani-market-radar", "scripts", "market_cli.mjs");
    const vaultDir = path.join(tmp, "ObsVault");
    await mkdir(path.join(vaultDir, ".obsidian"), { recursive: true });
    const impPath = path.join(tmp, "snap.json");
    await writeFile(impPath, JSON.stringify({
      items: [
        { id: "m1", sourceId: "fanqie-new", platform: "fanqie", rank: 1, title: "雾港商栈", author: "作者甲", sourceUrl: "https://fanqienovel.com/page/1" },
      ],
    }), "utf8");
    const scanOut = runBin(marketCli, ["market-scan", vaultDir, "--from-file", impPath, "--html"]);
    assert.equal(scanOut.ok, true);
    assert.equal(scanOut.mode, "obsidian-vault");
    const statusOut = runBin(marketCli, ["market-status", vaultDir]);
    assert.equal(statusOut.ok, true);
    assert.equal(statusOut.hasSnapshot, true);

    // 3) ani-novel-writer works completely standalone in isolated directory
    const writerCli = path.join(isolatedSkills, "ani-novel-writer", "scripts", "novel_cli.mjs");
    const bookDir = path.join(vaultDir, "雾港商栈");
    const initOut = runBin(writerCli, ["init", bookDir, "--title", "雾港商栈", "--layout", "obsidian"]);
    assert.equal(initOut.ok, true);
    const writerStatus = runBin(writerCli, ["status", bookDir]);
    assert.equal(writerStatus.ok, true);
    assert.equal(writerStatus.novel.layout, "obsidian");

    // 4) ani-novel-deconstruct works completely standalone in isolated directory
    const deconstructRef = await readFile(path.join(isolatedSkills, "ani-novel-deconstruct", "references", "06-deconstruction-and-adaptation.md"), "utf8");
    assert.ok(!deconstructRef.includes("scripts/novel_cli.mjs"));
    assert.ok(deconstructRef.includes("scripts/deconstruct_cli.mjs"));

    const deconstructCli = path.join(isolatedSkills, "ani-novel-deconstruct", "scripts", "deconstruct_cli.mjs");
    const refBook = path.join(tmp, "ref.txt");
    const padBody = "雨水敲在旧窗棂上，账房先生合上算盘，把青铜钥匙压在账册扉页下面。".repeat(12);
    await writeFile(refBook, `第一章 雨夜来客\n${padBody}\n\n第二章 暗账\n${padBody}\n\n第三章 旧仓密室\n${padBody}\n`, "utf8");
    const splitOut = runBin(deconstructCli, ["split-reference", refBook, "--out", path.join(tmp, "split-out")]);
    assert.equal(splitOut.ok, true);
    assert.equal(splitOut.totalChapters, 3);
  });
});
