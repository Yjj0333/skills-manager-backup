import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { parseYaml, stringifyYaml } from "../scripts/lib/simple-yaml.mjs";
import { diagnoseTension } from "../scripts/novel_cli.mjs";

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
