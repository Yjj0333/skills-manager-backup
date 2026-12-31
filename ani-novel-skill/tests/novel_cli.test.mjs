import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { parseYaml, stringifyYaml } from "../scripts/lib/simple-yaml.mjs";
import { analyzeCooccurrenceRules } from "../scripts/lib/custom-style-rules.mjs";
import { auditFanqieUpload } from "../scripts/lib/upload-audit.mjs";
import { mergeLedgerWithDiagnostics } from "../scripts/lib/novel-store.mjs";
import { buildEntries, familyRows } from "../scripts/lib/meme-library.mjs";
import { buildModularSkills, countSkillMdChars, normalizeSkillMdText } from "../scripts/build-skills.mjs";
import {
  buildMarketContext,
  diagnoseTension,
  discoverFanqieCategorySources,
  hasPrivateUseCharacters,
  isGoldenTitle,
  parseFanqieDetail,
  parseFanqieRanking,
  parseJinjiangRanking,
  parseQidianRanking,
  parseReadCount,
  renderMarketRadarHtml,
  runTransactionalWrites,
  scanMarketRadar,
  summarizeMarketTrends,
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

// 生成 2000–2500 字、无去 AI 味/平台红线违规的章节夹具（标签保证不同章之间无 12 字片段复用）。
function cleanChapterText(lead, tag, paragraphs = 24) {
  const fillers = [];
  for (let i = 1; i <= 20; i += 1) {
    fillers.push(`${tag}值班人抬眼说：“${tag}第${i}句，先看账。”`);
  }
  for (let i = 1; i <= paragraphs; i += 1) {
    fillers.push(`${tag}第${i}回，${tag}清点木箱，${tag}翻看账册，${tag}核对回执，${tag}验过钥匙。`);
    fillers.push(`${tag}第${i}趟，${tag}封好封条，${tag}记下时辰，${tag}候着掌柜，${tag}守住仓门。`);
  }
  return [lead, ...fillers].join("\n\n");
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

    const ch1Draft = cleanChapterText("陈管事把扣款单拍在桌上，右手黄玉扳指磕得木板咚咚响。\n\n林辰摩挲着左手停摆的机械表冠，掏出早已备好的原始复写底联，当众指出货单签名比对不上。\n\n仓库内外一片哗然，陈管事被迫延后三天结算，却在转身离去前冷笑着通知上游货主断供，更大的风波立刻逼近。", "旧仓");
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
    const ch2Draft = cleanChapterText("第二天清晨林辰赶赴港口仓库，绕过陈管事直接找到冷链运输队老板，拿出一份保底周转协议换取备用货源。\n\n就在双方即将落笔时，行会稽查突然现身封锁码头，宣称有人举报旧仓偷逃税款。", "港口");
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
      const body = cleanChapterText(`第${c}章独立事件：主角在编号${c * 111}号货栈采取全新行动，迫使对手做出不可逆让步并开启下一轮悬念。`, ["甲栈", "乙栈", "丙栈"][c - 1]);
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
      cleanChapterText("陈管事把扣款单拍在桌上，右手黄玉扳指磕得木板咚咚响。\n\n林辰摩挲着停摆表冠，掏出原始复写底联，当众指出签字破绽，顺利保住旧仓三天并夺回库房钥匙。", "雨夜"),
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
    const clean = "## 第1章 干净正文\n\n雨点砸在铁皮棚上。林辰把三联单拍在柜台，手指按住被涂改的日期栏。\n\n陈管事盯着签名看了三秒，伸手去抽账册，被林辰一巴掌按住手腕。装卸工们围到门边，没人吭声。\n\n大东家推门进来，先看了看封条，又看向账册右下角的私印。\n";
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
    const proposalRoute = runCli(["workflow-next", novelDir]).json;
    assert.equal(proposalRoute.recommendedSkill, "ani-novel-deconstruct");
    assert.ok(proposalRoute.copyablePrompt.includes(prop1.json.id));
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

async function copyBuildSources(tmp) {
  const root = path.join(tmp, "source");
  for (const folder of ["scripts", "templates", "references"]) {
    await cp(path.resolve(__dirname, "..", folder), path.join(root, folder), { recursive: true });
  }
  return root;
}

test("26. buildModularSkills produces 8 self-contained skills that run independently in isolated directories", async () => {
  const expected = {
    "ani-novel-router": [2600, []],
    "ani-market-radar": [2800, ["09"]],
    "ani-meme-radar": [2800, ["15"]],
    "ani-novel-deconstruct": [2900, ["06"]],
    "ani-novel-plan": [2800, ["01", "02", "03", "07", "08", "13"]],
    "ani-novel-draft": [2800, ["04", "12"]],
    "ani-novel-auto": [2800, ["11", "04", "12"]],
    "ani-novel-publish": [2800, ["05", "10", "14", "07"]],
  };
  const runBin = (scriptPath, args) => JSON.parse(execFileSync(process.execPath, [scriptPath, ...args], {
    cwd: path.dirname(scriptPath), encoding: "utf8", stdio: ["pipe", "pipe", "pipe"],
  }));
  await withTempDir(async (tmp) => {
    const root = await copyBuildSources(tmp);
    const output = path.join(root, "skills");
    const imports = ["de-AI-writing", "good-writing", "Author-written", "my-writing", "humanizer-zh-2", "humanizer-zh-3", "local-extra"];
    const marker = (name) => path.join(output, name, "deep", "saved.bin");
    for (const name of [...imports, "ani-novel-writer"]) {
      await mkdir(path.dirname(marker(name)), { recursive: true });
      await writeFile(marker(name), Buffer.from(`${name}\0\r\n正文`));
    }
    const buildRes = await buildModularSkills(root);
    assert.equal(buildRes.ok, true);
    assert.equal(buildRes.count, 8);
    assert.deepEqual(buildRes.warnings, []);
    assert.deepEqual(buildRes.skills.map((s) => s.name), Object.keys(expected));
    assert.deepEqual(await buildModularSkills(root), buildRes);
    assert.deepEqual((await readdir(output)).sort(), [...imports, ...Object.keys(expected)].sort());
    for (const name of imports) assert.deepEqual(await readFile(marker(name)), Buffer.from(`${name}\0\r\n正文`));
    const partial = normalizeSkillMdText(await readFile(path.join(root, "templates/partials/handoff-footer.md"), "utf8"));
    assert.ok(countSkillMdChars(partial) <= 250);
    const format = "**下一步推荐**：`<目标 Skill>`｜<具体动作/原因>｜可直接复制：“<一句话术>”";
    // A sibling package cannot mask a dependency missing from the tested skill.
    const deployed = (name, ...parts) => path.join(tmp, "deploy-" + name, "only-skill", ...parts);
    for (const item of buildRes.skills) {
      const [max, ids] = expected[item.name];
      const dir = deployed(item.name);
      await cp(item.outDir, dir, { recursive: true });
      const md = await readFile(path.join(dir, "SKILL.md"), "utf8");
      const tpl = normalizeSkillMdText(await readFile(path.join(root, "templates/skills", item.name, "SKILL.md"), "utf8"));
      assert.equal(md, tpl.replace("<!-- INCLUDE:handoff-footer -->", partial.trimEnd()));
      assert.equal(md.split(format).length, 2);
      assert.doesNotMatch(md, /<!-- INCLUDE:|ani-novel-writer/);
      assert.equal(item.skillMdChars, countSkillMdChars(md));
      assert.equal(item.maxSkillMdChars, max);
      assert.equal(item.minSkillMdChars, Math.round(max / 2));
      assert.ok(item.skillMdChars >= item.minSkillMdChars && item.skillMdChars <= max);
      assert.equal(item.lengthStatus, "ok");
      assert.equal(item.skillMdHeadroomChars, max - item.skillMdChars);
      assert.ok(item.skillMdUtilizationPct > 0 && item.skillMdUtilizationPct <= 100);
      assert.deepEqual(item.references.map((file) => file.slice(0, 2)), ids);
      if (ids.length) assert.deepEqual((await readdir(path.join(dir, "references"))).sort(), [...item.references].sort());
      else assert.ok(!(await readdir(dir)).includes("references"));
      for (const ref of item.references) {
        const text = await readFile(path.join(dir, "references", ref), "utf8");
        assert.doesNotMatch(text, /ani-novel-writer/);
        for (const [, filename] of text.matchAll(/\]\(\.\/([\w-]+\.md)(?:#[^)]*)?\)/g)) {
          assert.ok(item.references.includes(filename), `${item.name}: broken link ${filename} in ${ref}`);
        }
      }
      if (item.name.startsWith("ani-novel-") && item.name !== "ani-novel-deconstruct") {
        const result = runBin(path.join(dir, "scripts/novel_cli.mjs"), ["workflow-next", path.join(tmp, "empty-book")]);
        assert.equal(result.recommendedSkill, "ani-novel-plan");
      }
    }

    const skillText = (name) => readFile(deployed(name, "SKILL.md"), "utf8");
    const router = await skillText("ani-novel-router");
    for (const name of [...Object.keys(expected).slice(1), ...imports.slice(0, 6)]) assert.ok(router.includes(name));
    assert.match(router, /仅可调用只读的 .*workflow-next.*禁止直接执行任何写操作 CLI/);
    assert.deepEqual(new Set([...router.matchAll(/novel_cli\.mjs ([\w-]+)/g)].map((m) => m[1])), new Set(["workflow-next"]));
    assert.match(router, /引导与收尾协议/);
    assert.match(router, /番茄上传版/);
    assert.match(await skillText("ani-market-radar"), /ani-novel-plan/);
    const memeCli = deployed("ani-meme-radar", "scripts", "meme_cli.mjs");
    const memes = path.join(tmp, "memes.json");
    await writeFile(memes, JSON.stringify({ observedAt: new Date().toISOString(), items: [
      { platform: "douyin", title: "掌柜把点菜听岔了", url: "https://www.douyin.com/video/123" },
    ] }));
    const preview = runBin(memeCli, ["scan", "--from-file", memes]);
    assert.equal(preview.saved, false);
    assert.equal(preview.cards[0].angle, "听岔了");
    assert.match(await skillText("ani-novel-deconstruct"), /ani-novel-draft/);
    const draft = await skillText("ani-novel-draft");
    assert.match(draft, /对话单独成段，换人说话必换行/);
    assert.match(draft, /repair-review/);
    const auto = await skillText("ani-novel-auto");
    for (const token of ["autonomous_opening", "milestone", "next", "--with-context", "--delta", "fix_review", "sync-upload", "awaiting_author", "仅每 10 章或卷末"]) assert.ok(auto.includes(token));
    const publish = await skillText("ani-novel-publish");
    for (const token of ["番茄上传版", "第NNN章_短标题.txt", "跨章审查", "签约", "fanqie-publish", "ani-novel-draft"]) assert.ok(publish.includes(token));
    const rootSkill = normalizeSkillMdText(await readFile(path.resolve(__dirname, "../SKILL.md"), "utf8"));
    assert.ok(countSkillMdChars(rootSkill) <= 3000);
    assert.ok(rootSkill.includes(partial.trimEnd()));
    const fanqieRef = await readFile(deployed("ani-novel-publish", "references", "10-fanqie-signing-and-publishing.md"), "utf8");
    assert.ok(fanqieRef.includes("投稿前必查"));
    assert.ok(fanqieRef.includes("路线 A"));
    assert.ok(fanqieRef.includes("职场类专项"));
    assert.ok(fanqieRef.includes("300 字"));
    assert.ok(fanqieRef.includes("假大结局"));
    assert.ok(fanqieRef.includes("破折号"));
    const chapterRef = await readFile(deployed("ani-novel-draft", "references", "04-chapter-production-and-critique.md"), "utf8");
    assert.ok(chapterRef.includes("职场类专项"));
    assert.ok(chapterRef.includes("最后一页必须真闭环"));
    const reviewRef = await readFile(deployed("ani-novel-publish", "references", "05-project-review-and-export.md"), "utf8");
    assert.ok(reviewRef.includes("职场类专项检查"));
    // 2) ani-market-radar works completely standalone in isolated directory
    const marketRef = await readFile(deployed("ani-market-radar", "references", "09-market-radar.md"), "utf8");
    assert.ok(!marketRef.includes("scripts/novel_cli.mjs"));
    assert.ok(marketRef.includes("scripts/market_cli.mjs"));

    const marketCli = deployed("ani-market-radar", "scripts", "market_cli.mjs");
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

    // Exercise the split stages against the same book.
    const planCli = deployed("ani-novel-plan", "scripts", "novel_cli.mjs");
    const bookDir = path.join(vaultDir, "雾港商栈");
    const initOut = runBin(planCli, ["init", bookDir, "--title", "雾港商栈", "--layout", "obsidian"]);
    assert.equal(initOut.ok, true);
    const draftStatus = runBin(deployed("ani-novel-draft", "scripts/novel_cli.mjs"), ["status", bookDir]);
    assert.equal(draftStatus.ok, true);
    assert.equal(draftStatus.novel.layout, "obsidian");
    await mkdir(path.join(bookDir, "05_番茄上传版"), { recursive: true });
    const auditOut = runBin(deployed("ani-novel-publish", "scripts/novel_cli.mjs"), ["audit-upload", bookDir]);
    assert.equal(auditOut.ok, true);
    assert.equal(auditOut.passed, false);
    assert.ok(auditOut.issues.some((i) => i.code === "NO_CHAPTERS"));

    // 4) ani-novel-deconstruct works completely standalone in isolated directory
    const deconstructRef = await readFile(deployed("ani-novel-deconstruct", "references", "06-deconstruction-and-adaptation.md"), "utf8");
    assert.ok(!deconstructRef.includes("scripts/novel_cli.mjs"));
    assert.ok(deconstructRef.includes("scripts/deconstruct_cli.mjs"));

    const deconstructCli = deployed("ani-novel-deconstruct", "scripts", "deconstruct_cli.mjs");
    const refBook = path.join(tmp, "ref.txt");
    const padBody = "雨水敲在旧窗棂上，账房先生合上算盘，把青铜钥匙压在账册扉页下面。".repeat(12);
    await writeFile(refBook, `第一章 雨夜来客\n${padBody}\n\n第二章 暗账\n${padBody}\n\n第三章 旧仓密室\n${padBody}\n`, "utf8");
    const splitOut = runBin(deconstructCli, ["split-reference", refBook, "--out", path.join(tmp, "split-out")]);
    assert.equal(splitOut.ok, true);
    assert.equal(splitOut.totalChapters, 3);
  });
});

test("27. SKILL.md length normalization treats CRLF/BOM/surrogate pairs deterministically", () => {
  assert.equal(normalizeSkillMdText("\uFEFF## 标题\r\n\r\n正文\r尾"), "## 标题\n\n正文\n尾");
  assert.equal(countSkillMdChars("## 标题\n\n正文\n尾"), 11);
  assert.equal(countSkillMdChars("😀好"), 2, "按 Unicode 码点计数，代理对不重复计 2 次");
  // 同一模板在 LF 与 CRLF 工作区下必须得到相同字数，避免 Windows 误触发上限。
  const lf = "## 第1章\r\n\r\n正文\r\n".replace(/\r\n/g, "\n");
  const crlf = "## 第1章\r\n\r\n正文\r\n";
  assert.equal(countSkillMdChars(normalizeSkillMdText(lf)), countSkillMdChars(normalizeSkillMdText(crlf)));
});

test("28. check-style workplace profile enforces zero sensitive words, banned clichés/patterns, zero dash, 75-char cap and 50% dialogue share", async () => {
  await withTempDir(async (tmp) => {
    const badPath = path.join(tmp, "workplace-bad.md");
    const longNarration = "他把报表摊在桌上，逐行核对日期、金额与签名，会议室里没人说话。".repeat(5);
    const badText = [
      "## 第1章 测试",
      "沈知微把文件摔在桌上，眼底发冷，声线压得很低：“废物，连这点事都办不好——你自己看。”",
      "她不是来帮忙的，而是来收账的。这并非失误，而是算计。他不是来道歉，是来逼宫的。",
      "沈知微看着他，唇角微扬，刹那间锋芒毕露，宛如棋逢对手，赫然起身。",
      "沈知微把报表翻到最后一页，",
      longNarration,
      "“你签的字。”",
      "“我没签。”",
    ].join("\n\n");
    await writeFile(badPath, badText, "utf8");
    const bad = runCli(["check-style", badPath, "--workplace"]);
    assert.equal(bad.status, 0);
    assert.equal(bad.json.passed, false);
    assert.equal(bad.json.workplace, true);
    assert.equal(bad.json.sensitiveCounts["废物"], 1);
    for (const word of ["眼底", "声线", "唇角微扬", "刹那间", "锋芒", "宛如", "棋逢对手", "赫然"]) {
      assert.equal(bad.json.clicheCounts[word], 1, `banned word ${word}`);
    }
    assert.equal(bad.json.notButHits, 3);
    assert.equal(bad.json.dashHits, 1);
    assert.equal(bad.json.commaBreakCount, 1);
    assert.equal(bad.json.longParagraphCount, 1);
    assert.equal(bad.json.overTargetParagraphCount, 1);
    assert.ok(bad.json.dialogueRatio < 0.5);
    assert.ok(bad.json.warnings.some((w) => w.includes("对话占比")));
    assert.ok(bad.json.warnings.some((w) => w.includes("破折号")));
    assert.equal(bad.json.dialogueConflictInsultHits, 1);

    const cleanPath = path.join(tmp, "workplace-clean.md");
    const cleanText = [
      "## 第1章 干净职场",
      "早高峰的电梯里，林夏抱着文件袋缩在角落，周砚辞站在她面前，扫了一眼她胸前歪掉的工牌。",
      "林夏扶正工牌问：“新来的？今天第一天就踩点，准备怎么解释？”",
      "周砚辞抬手看表答：“八点零三分，先说你哪个部门，别把迟到推给电梯。”",
      "林夏捏紧袋口回：“市场部，跟您同一个楼层，迟到记录可以查。”",
      "周砚辞侧身挡住电梯门问：“那你还敢踩点？谁带你？”",
      "林夏抬眼答：“还没人带，您要是愿意，我现在就跟您走。”",
      "他翻开报到表说：“先做报表还是先挨训？选一个，别拖到中午。”",
      "林夏把工牌递过去问：“如果我两个都做呢，您按什么标准验收？”",
      "周砚辞合上文件答：“看你能不能撑到中午，撑住再谈标准。”",
    ].join("\n\n");
    await writeFile(cleanPath, cleanText, "utf8");
    const good = runCli(["check-style", cleanPath, "--workplace"]);
    assert.equal(good.status, 0);
    assert.equal(good.json.passed, true);
    assert.ok(good.json.dialogueRatio >= 0.5, `dialogueRatio=${good.json.dialogueRatio}`);
  });
});

test("29. check-style flags expanded platform-sensitive insult/lowbrow words", async () => {
  await withTempDir(async (tmp) => {
    const file = path.join(tmp, "sensitive.md");
    await writeFile(
      file,
      "## 第1章 测试\n\n“你个混蛋，畜生，人渣。”他把杯子一放。“妈的，卧槽，绿茶婊。”\n",
      "utf8",
    );
    const res = runCli(["check-style", file]);
    assert.equal(res.status, 0);
    assert.equal(res.json.passed, false);
    for (const word of ["混蛋", "畜生", "人渣", "妈的", "卧槽", "绿茶婊"]) {
      assert.equal(res.json.sensitiveCounts[word], 1, `sensitive word ${word}`);
    }
    assert.ok(res.json.warnings.some((w) => w.includes("高敏")));
  });
});

test("30. check-style handles straight quotes, dash variants, name repetition, ending marker and fake-ending hints", async () => {
  await withTempDir(async (tmp) => {
    const straight = path.join(tmp, "straight.md");
    await writeFile(straight, ["## 第1章 测试", "", '"你迟到了。"', "", '"路上堵车。"'].join("\n"), "utf8");
    const straightRes = runCli(["check-style", straight]);
    assert.equal(straightRes.status, 0);
    assert.equal(straightRes.json.passed, true);
    assert.ok(straightRes.json.dialogueRatio > 0.6, `straight-quote dialogueRatio=${straightRes.json.dialogueRatio}`);

    const dashFile = path.join(tmp, "dash.md");
    await writeFile(dashFile, "## 第1章 测试\n\n他停了一下—然后推门。她笑了笑―没有回头。", "utf8");
    const dashRes = runCli(["check-style", dashFile]);
    assert.equal(dashRes.json.passed, false);
    assert.equal(dashRes.json.dashHits, 2);
    assert.ok(dashRes.json.warnings.some((w) => w.includes("破折号")));

    const nameFile = path.join(tmp, "names.md");
    await writeFile(nameFile, [
      "## 第1章 测试",
      "",
      "沈知微推门进来。“你来了。”沈知微把文件放下。",
      "",
      "“嗯。”沈知微坐下。",
      "",
      "“开始吧。”沈知微翻开文件夹。",
      "",
      "“好。”沈知微点头。",
    ].join("\n"), "utf8");
    const nameRes = runCli(["check-style", nameFile, "--names", "沈知微"]);
    assert.equal(nameRes.json.passed, false);
    assert.equal(nameRes.json.nameStats["沈知微"].count, 5);
    assert.ok(nameRes.json.nameStats["沈知微"].maxConsecutiveParagraphs >= 3);
    assert.ok(nameRes.json.warnings.some((w) => w.includes("专名“沈知微”复读")));

    const markerFile = path.join(tmp, "marker.md");
    await writeFile(markerFile, "## 第3章 旧仓终局（大结局）\n\n林辰把账本合上，转身走出旧仓大门。", "utf8");
    const markerBad = runCli(["check-style", markerFile]);
    assert.equal(markerBad.json.passed, false);
    assert.ok(markerBad.json.warnings.some((w) => w.includes("大结局")));
    const markerFinal = runCli(["check-style", markerFile, "--final"]);
    assert.equal(markerFinal.json.passed, true);

    const fakeFile = path.join(tmp, "fake-ending.md");
    await writeFile(fakeFile, "## 第3章 真相\n\n林辰把账本合上，转身走出旧仓大门。\n\n原来这一切都是一场梦，她醒来发现躺在医院的病床上。", "utf8");
    const fakeRes = runCli(["check-style", fakeFile]);
    assert.equal(fakeRes.json.passed, true);
    assert.ok(fakeRes.json.fakeEndingHints.includes("梦境收束"));
    assert.ok(fakeRes.json.advisories.some((a) => a.includes("假大结局")));
  });
});

test("31. check-overlap --against N scans sibling chapters and catches replay against older chapters", async () => {
  await withTempDir(async (tmp) => {
    const one = "旧仓暗账里的铜钥匙与旧算盘。".repeat(20);
    const two = "港口冷风里的稽查文书与货单。".repeat(20);
    await writeFile(path.join(tmp, "第001章_旧仓.md"), one, "utf8");
    await writeFile(path.join(tmp, "第002章_港口.md"), two, "utf8");
    const candidate = path.join(tmp, "第003章_重演.md");
    await writeFile(candidate, one, "utf8");

    const against1 = runCli(["check-overlap", candidate, "--against", "1"]);
    assert.equal(against1.status, 0);
    assert.equal(against1.json.blocked, false);
    assert.equal(against1.json.comparedCount, 1);
    assert.equal(against1.json.comparisons[0].chapter, 2);

    const against2 = runCli(["check-overlap", candidate, "--against", "2"]);
    assert.equal(against2.status, 2);
    assert.equal(against2.json.code, "CHAPTER_OVERLAP_EXCEEDED");
    assert.ok(against2.json.details.comparisons.some((c) => c.chapter === 1 && c.shingleOverlap >= 0.6));

    const againstAll = runCli(["check-overlap", candidate, "--against", "all"]);
    assert.equal(againstAll.status, 2);
    assert.equal(againstAll.json.code, "CHAPTER_OVERLAP_EXCEEDED");
  });
});

test("32. commit-chapter hard-gates chapter length and style warnings without writing files", async () => {
  await withTempDir(async (tmp) => {
    const novelDir = path.join(tmp, "std-gate");
    await seedOpeningNovel(novelDir, "milestone");
    assert.equal(runCli(["sync-hashes", novelDir, "--confirm-plan"]).status, 0);

    const criticPath = path.join(tmp, "critic.json");
    await writeFile(criticPath, JSON.stringify({ verdict: "accepted", continuityDelta: { changes: [] } }), "utf8");

    const shortDraft = path.join(tmp, "short.md");
    await writeFile(shortDraft, "## 第1章 测试\n\n林辰把账本合上，转身离开。", "utf8");
    const shortRes = runCli(["commit-chapter", novelDir, "--chapter", "1", "--text", shortDraft, "--critic", criticPath]);
    assert.equal(shortRes.status, 2);
    assert.equal(shortRes.json.code, "CHAPTER_LENGTH_OUT_OF_RANGE");

    const clicheDraft = path.join(tmp, "cliche.md");
    await writeFile(clicheDraft, cleanChapterText("他嘴角勾起一抹冷笑，把账本摔在桌上。", "甲仓"), "utf8");
    const clicheRes = runCli(["commit-chapter", novelDir, "--chapter", "1", "--text", clicheDraft, "--critic", criticPath]);
    assert.equal(clicheRes.status, 2);
    assert.equal(clicheRes.json.code, "CHAPTER_STYLE_REJECTED");
    assert.ok(clicheRes.json.details.warnings.some((w) => w.includes("套话")));

    const sensitiveDraft = path.join(tmp, "sensitive.md");
    await writeFile(sensitiveDraft, cleanChapterText("他骂了句废物，转身离开。", "乙仓"), "utf8");
    const sensitiveRes = runCli(["commit-chapter", novelDir, "--chapter", "1", "--text", sensitiveDraft, "--critic", criticPath]);
    assert.equal(sensitiveRes.status, 2);
    assert.equal(sensitiveRes.json.code, "CHAPTER_STYLE_REJECTED");
    assert.ok(sensitiveRes.json.details.warnings.some((w) => w.includes("高敏")));

    const after = await readFile(path.join(novelDir, "book/ledger.yaml"), "utf8");
    assert.ok(!after.includes("第1章"));
    await assert.rejects(readFile(path.join(novelDir, "chapters/chapter-001.md"), "utf8"));
  });
});

test("33. genre persists through init/set-genre and auto-enables workplace rules; stats exposes cross-chapter aggregates", async () => {
  await withTempDir(async (tmp) => {
    const initDir = path.join(tmp, "genre-init");
    const initRes = runCli(["init", initDir, "--title", "题材测试", "--genre", "workplace"]);
    assert.equal(initRes.status, 0);
    assert.equal(initRes.json.genre, "workplace");

    const novelDir = path.join(tmp, "wk-novel");
    await seedOpeningNovel(novelDir, "milestone");
    const setRes = runCli(["set-genre", novelDir, "--genre", "workplace"]);
    assert.equal(setRes.status, 0);
    assert.equal(setRes.json.genre, "workplace");
    assert.equal(setRes.json.workplace, true);
    const badGenre = runCli(["set-genre", novelDir, "--genre", "Work Place"]);
    assert.notEqual(badGenre.status, 0);
    assert.equal(badGenre.json.code, "INVALID_GENRE");

    const draftPath = path.join(tmp, "wk-draft.md");
    await writeFile(draftPath, cleanChapterText("林辰推开会议室的门，把报表放在桌上，屋里没人抬头。", "职场"), "utf8");
    const plain = runCli(["check-style", draftPath]);
    assert.equal(plain.json.workplace, false);
    assert.equal(plain.json.passed, true);
    const auto = runCli(["check-style", draftPath, "--novel", novelDir]);
    assert.equal(auto.json.workplace, true);
    assert.equal(auto.json.passed, false);
    assert.ok(auto.json.warnings.some((w) => w.includes("对话占比")));

    const stats = runCli(["stats", novelDir]);
    assert.equal(stats.status, 0);
    assert.equal(stats.json.genre, "workplace");
    assert.equal(stats.json.aggregate.dashTotal, 0);
    assert.equal(stats.json.aggregate.overallDialogueRatio, 0);
    assert.deepEqual(stats.json.aggregate.belowMinChapters, []);
    assert.equal(stats.json.aggregate.bookDashLimit, 4);
    assert.equal(stats.json.dashTotal, 0);
  });
});

test("34. audit-upload passes clean fanqie upload tree and reports title/markdown/length/gap/marker issues", async () => {
  await withTempDir(async (tmp) => {
    const novelDir = path.join(tmp, "audit-novel");
    await seedOpeningNovel(novelDir, "milestone");
    const uploadDir = path.join(novelDir, "05_番茄上传版");
    const vol = path.join(uploadDir, "第1卷 旧仓风云");
    await mkdir(vol, { recursive: true });

    const specs = [
      { c: 1, title: "夜雨账本", lead: "林辰在旧仓翻出第二本暗账，账页上记着三笔对不上的进项。", tag: "一仓" },
      { c: 2, title: "港口封锁", lead: "天刚亮，林辰赶去港口，发现稽查已经封了码头。", tag: "二仓" },
      { c: 3, title: "甲栈破绽", lead: "午后，林辰在甲栈清点货物，发现封条被人换过。", tag: "三仓" },
    ];
    for (const s of specs) {
      const body = cleanChapterText(s.lead, s.tag);
      const num = String(s.c).padStart(3, "0");
      await writeFile(path.join(vol, `第${num}章_${s.title}.txt`), `第${s.c}章 ${s.title}\n\n${body}\n`, "utf8");
    }

    const good = runCli(["audit-upload", novelDir]);
    assert.equal(good.status, 0);
    assert.equal(good.json.ok, true);
    assert.equal(good.json.passed, true, JSON.stringify(good.json.issues, null, 2));
    assert.equal(good.json.chapterCount, 3);
    assert.equal(good.json.chapters[0].titleChars, 4);
    assert.equal(good.json.stats.dashTotal, 0);
    assert.ok(good.json.stats.overallDialogueRatio > 0);
    assert.ok(good.json.chapters[0].dialogueTurns >= 10);

    // Bad tree: extra root file, extra volume file, markdown residue, dash, short chapter, over-hard-max title, chapter gap.
    const badDir = path.join(tmp, "bad-upload");
    const badVol = path.join(badDir, "第1卷 旧仓风云");
    const badVol4 = path.join(badDir, "第4卷 终卷");
    await mkdir(badVol, { recursive: true });
    await mkdir(badVol4, { recursive: true });
    await writeFile(path.join(badDir, "目录.txt"), "不应出现在扫描目录", "utf8");
    await writeFile(path.join(badVol, "备注.md"), "说明", "utf8");
    const longTitle = "港口封锁整条街后又把旧码头所有人全部拦下全员";
    assert.ok(Array.from(longTitle).length > 20);
    await writeFile(
      path.join(badVol, "第001章_夜雨账本.txt"),
      "第1章 夜雨账本\n\n## 混乱\n\n**他**推门——屋里没人。\n",
      "utf8",
    );
    await writeFile(
      path.join(badVol4, `第004章_${longTitle}.txt`),
      `第4章 ${longTitle}\n\n短文。\n`,
      "utf8",
    );
    const bad = runCli(["audit-upload", novelDir, "--dir", badDir]);
    assert.equal(bad.status, 0);
    assert.equal(bad.json.passed, false);
    const codes = new Set(bad.json.issues.map((i) => i.code));
    for (const code of ["UNEXPECTED_ROOT_ENTRY", "INVALID_FILENAME", "MARKDOWN_RESIDUE", "CHAPTER_TOO_SHORT", "TITLE_OVER_HARD_MAX", "CHAPTER_GAP", "STYLE_WARNING"]) {
      assert.ok(codes.has(code), `missing audit issue code ${code}; got ${[...codes].join(",")}`);
    }

    // Ending marker: forbidden on non-declared final, allowed only with --final on the max chapter.
    const markerDir = path.join(tmp, "marker-upload");
    const markerVol = path.join(markerDir, "第1卷 终章");
    await mkdir(markerVol, { recursive: true });
    const markerTitle = "旧仓夜雨账本里（大结局）";
    assert.equal(Array.from(markerTitle).length, 12);
    await writeFile(
      path.join(markerVol, `第001章_${markerTitle}.txt`),
      `第1章 ${markerTitle}\n\n${cleanChapterText("林辰合上账本，把钥匙交给掌柜，转身走出旧仓。", "终章")}\n`,
      "utf8",
    );
    const markerBad = runCli(["audit-upload", novelDir, "--dir", markerDir]);
    assert.equal(markerBad.json.passed, false);
    assert.ok(markerBad.json.issues.some((i) => i.code === "ENDING_MARKER_FORBIDDEN"));
    const markerFinal = runCli(["audit-upload", novelDir, "--dir", markerDir, "--final"]);
    assert.equal(markerFinal.json.passed, true, JSON.stringify(markerFinal.json.issues, null, 2));
  });
});

test("35. docs stay consistent with platform-rules single source and removed deprecated thresholds", async () => {
  const repo = path.resolve(__dirname, "..");
  const refDir = path.join(repo, "references");
  const refFiles = (await readdir(refDir)).filter((f) => f.endsWith(".md")).map((f) => path.join(refDir, f));
  const skillDirs = await readdir(path.join(repo, "templates", "skills"));
  const docs = [
    ...refFiles,
    path.join(repo, "templates", "partials", "handoff-footer.md"),
    ...skillDirs.map((d) => path.join(repo, "templates", "skills", d, "SKILL.md")),
    path.join(repo, "README.md"),
    path.join(repo, "SKILL.md"),
  ];
  const deprecated = ["≤3 处", "≤ 3 处", "至多 1 处", "全章 ≤1", "全章 ≤ 1", "全章至多 1 处", "超过 250 字"];
  for (const doc of docs) {
    const txt = await readFile(doc, "utf8");
    for (const bad of deprecated) assert.ok(!txt.includes(bad), `${path.relative(repo, doc)} 仍含旧阈值“${bad}”`);
  }
  const ref04 = await readFile(path.join(refDir, "04-chapter-production-and-critique.md"), "utf8");
  const ref05 = await readFile(path.join(refDir, "05-project-review-and-export.md"), "utf8");
  const ref10 = await readFile(path.join(refDir, "10-fanqie-signing-and-publishing.md"), "utf8");
  assert.ok(ref04.includes("platform-rules.mjs"));
  assert.ok(ref05.includes("platform-rules.mjs"));
  assert.ok(ref10.includes("platform-rules.mjs"));
  assert.ok(ref04.includes("audit-upload"));
  assert.ok(ref05.includes("audit-upload"));
});

function credentialCritic(evidence, tension, fn = "escalation") {
  return JSON.stringify({
    verdict: "accepted",
    summary: "通过",
    issues: [],
    continuityDelta: { characterUpdates: [], worldRules: [], threads: [], changes: [] },
    newCharacterProfiles: [],
    actualTension: {
      tension,
      emotion: { kind: "pressure", intensity: 3 },
      function: fn,
      evidence: [evidence],
      confidence: 0.9,
    },
  });
}

// Set ANI_TEST_MEME_HOME to exercise a prepared, read-only catalogue in place of the small fixture.
test("offline auto-volume keeps a book-local decision across deltas, pause and repair, then cools down", async () => {
  await withTempDir(async tmp => {
    const dir = path.join(tmp, "comedy");
    const home = process.env.ANI_TEST_MEME_HOME || path.join(tmp, "library");
    const radar = path.resolve(__dirname, "../scripts/meme_cli.mjs");
    const guard = path.join(tmp, "deny.cjs");
    const attempts = path.join(tmp, "attempts");
    await writeFile(guard, "globalThis.fetch = () => { require('node:fs').appendFileSync(process.env.ATTEMPTS, 'x'); throw Error('offline'); };");
    const invoke = (bin, args, error) => {
      const env = { ...process.env, ANI_MEME_HOME: home, ATTEMPTS: attempts };
      try {
        const response = execFileSync(process.execPath, ["--require", guard, bin, ...args], {
          env, encoding: "utf8", stdio: "pipe",
        });
        assert.equal(error, undefined, "expected " + error);
        return JSON.parse(response);
      } catch (err) {
        if (!err.stderr || !error) throw err;
        const result = JSON.parse(err.stderr);
        assert.equal(result.code, error, result.message);
        return result;
      }
    };
    const local = (cmd, ...flags) => invoke(radar, [cmd, dir, ...flags]);
    const auto = (cmd, ...flags) => invoke(CLI, ["auto-volume", cmd, dir, ...flags]);
    const next = () => auto("next", "--with-context", "--delta");
    if (!process.env.ANI_TEST_MEME_HOME) {
      const version = "1".repeat(20);
      const folder = path.join(home, version);
      await mkdir(folder, { recursive: true });
      const entries = buildEntries({
        mj: familyRows("小禾", "| 父亲 | 禾远 | 甲 |\n| 母亲 | 周月 | 乙 |"),
        dict: [{ title: "各说各话", tags: ["互怼"] }, { title: "听岔", tags: ["听错"] }],
      }, {});
      await writeFile(path.join(home, "current.json"), JSON.stringify({ version }));
      await writeFile(path.join(folder, "info.json"), JSON.stringify({ version, total: entries.length }));
      await writeFile(path.join(folder, "entries.json"), JSON.stringify(entries));
    }
    await seedOpeningNovel(dir);
    const prepared = local("prepare", "--offline");
    assert.ok(prepared.ready);
    assert.equal(local("prepare").reused, true);
    assert.equal(local("status").version, prepared.version);
    const chapters = [1, 2, 3, 4];
    const scene = "轻喜剧。林辰在校园家长会登记父亲姓名，听错称呼，机灵地与同学斗嘴。";
    const plan = makeVolumePlan(chapters).replace(/推进第(\d+)章目标/g, scene + "推进第$1章目标");
    await writeFile(path.join(dir, "volumes/volume-001.md"), plan);
    await writeFile(path.join(dir, "volumes/volume-001-tension.yaml"), stringifyYaml(makeVolumeCurve(chapters)));
    invoke(CLI, ["sync-hashes", dir, "--align-basis", "--confirm-plan"]);
    auto("start", "--volume", "1", "--confirm");
    const first = next();
    assert.equal(first.action, "write");
    assert.equal(first.context.deltaFallbackReason, "NO_BASELINE");
    const hints = first.context.layers.autoMemeHints;
    assert.equal(hints?.length, 2);
    assert.equal(new Set(hints.map(h => h.angle)).size, 2);
    const chosen = hints.find(h => h.angle === "姓名反差");
    assert.match(chosen?.idea ?? "", /林辰.*父亲|父亲.*林辰/);
    assert.match(chosen.idea, /家长会|签到|签字|登记/);
    assert.doesNotMatch(JSON.stringify(hints), /https?:|\.md|小禾|禾远|references/);
    assert.equal(first.context.budget.totalChars, JSON.stringify(first.context.layers).length);
    assert.equal(first.context.budget.sections.autoMemeHintsChars, JSON.stringify(hints).length);
    const pending = path.join(dir, "workspace/meme-radar/auto-1.json");
    const decision = await readFile(pending, "utf8");
    const again = next();
    assert.equal(again.context.staticLayersOmitted, true);
    assert.deepEqual(again.context.layers.autoMemeHints, hints);
    auto("pause");
    assert.equal(next().action, "paused");
    auto("resume");
    const resumed = next();
    assert.equal(resumed.context.deltaFallbackReason, "NO_BASELINE");
    assert.deepEqual(resumed.context.layers.autoMemeHints, hints);
    assert.equal(await readFile(pending, "utf8"), decision);
    assert.deepEqual(local("history").items, []);

    const draft = path.join(tmp, "draft.md");
    const critic = path.join(tmp, "critic.json");
    const proof = path.join(tmp, "used.json");
    const submit = (title, error, ...extra) => invoke(CLI, ["auto-volume", "submit", dir,
      "--draft", draft, "--critic", critic, "--short-title", title, ...extra], error);
    const quote = "林辰把父亲的外号写满了一行，轮到签名，父亲只占了两格。";
    await writeFile(critic, credentialCritic(quote.slice(0, 12), 58, "hook"));
    await writeFile(draft, cleanChapterText("他嘴角勾起一抹冷笑，把账本摔在桌上。", "坏仓"));
    submit("家长签字", "CHAPTER_STYLE_REJECTED");
    const repair = next();
    assert.equal(repair.action, "repair");
    assert.equal(repair.context.layers.autoMemeHints, undefined);
    assert.equal(repair.context.layers.memeHint, undefined);
    assert.equal(await readFile(pending, "utf8"), decision);
    await writeFile(draft, cleanChapterText(quote, "一仓"));
    await writeFile(proof, JSON.stringify([{ id: chosen.id, quote: "未曾出现的句子" }]));
    submit("家长签字", "MEME_PROOF", "--meme-used", proof);
    assert.deepEqual(local("history").items, []);
    await assert.rejects(readFile(path.join(dir, "chapters/chapter-001.md")), { code: "ENOENT" });
    assert.equal(next().attempt, 1);
    await writeFile(proof, JSON.stringify([{ id: chosen.id, quote }]));
    const committed = submit("家长签字", undefined, "--meme-used", proof);
    assert.equal(committed.repairs, 1);
    const uploaded = await readFile(path.join(dir, committed.upload.path), "utf8");
    assert.ok(uploaded.includes(quote) && !uploaded.includes(chosen.id));
    const history = local("history").items;
    assert.deepEqual(history.map(h => [h.chapter, h.id, h.mode]), [[1, chosen.id, "auto"]]);
    assert.ok(!JSON.stringify(history).includes(quote));
    local("settings", "--style", "normal", "--confirm");
    for (const [chapter, title, lead, tag, tension, fn] of [
      [2, "港口封锁", "天刚亮，林辰赶去港口，发现稽查已经封了码头。", "二仓", 66, "escalation"],
      [3, "甲栈破绽", "午后，林辰在甲栈清点货物，发现封条被人换过。", "三仓", 74, "payoff"],
    ]) {
      const step = next();
      assert.equal(step.chapter, chapter);
      assert.equal(step.context.layers.autoMemeHints, undefined);
      assert.equal(local("recommend").reason, "cooldown");
      await writeFile(draft, cleanChapterText(lead, tag));
      await writeFile(critic, credentialCritic(lead.slice(0, 12), tension, fn));
      assert.equal(submit(title).chapter, chapter);
    }
    const fourth = next();
    assert.equal(fourth.chapter, 4);
    assert.equal(fourth.context.layers.autoMemeHints?.length, 1);
    assert.notEqual(fourth.context.layers.autoMemeHints[0].id, chosen.id);
    assert.notEqual(fourth.context.layers.autoMemeHints[0].idea, chosen.idea);
    const adaptation = "林辰让催他签全名的同学先补齐自己的姓。";
    const pick = id => ["pick", dir, "--chapter", "4", "--id", id, "--adapt", adaptation, "--confirm"];
    invoke(radar, pick(chosen.id), "MEME_ALREADY_USED");
    invoke(radar, pick(fourth.context.layers.autoMemeHints[0].id));
    const author = next();
    assert.equal(author.context.layers.memeHint, adaptation);
    assert.equal(author.context.layers.autoMemeHints, undefined);
    await writeFile(draft, cleanChapterText("他嘴角勾起一抹冷笑，扯掉了仓门的封条。", "坏账"));
    const lead = "林辰把刚核准的货单交给老周，收回了压在柜底的钥匙。";
    await writeFile(critic, credentialCritic(lead.slice(0, 12), 82, "hook"));
    submit("旧仓归还", "CHAPTER_STYLE_REJECTED");
    const rework = next();
    assert.equal(rework.action, "repair");
    assert.equal(rework.context.layers.memeHint, undefined);
    assert.equal(rework.context.layers.autoMemeHints, undefined);
    // A selected idea that was cut from the final draft must not become a use.
    await writeFile(draft, cleanChapterText(lead, "四仓"));
    assert.equal(submit("旧仓归还").chapter, 4);
    assert.equal(next().action, "review");
    const report = path.join(tmp, "review.json");
    await writeFile(report, JSON.stringify({ findings: [] }));
    assert.equal(auto("review", "--scope", "volume", "--from", "1", "--to", "4", "--report", report).passed, true);
    const closed = auto("close");
    assert.equal(closed.status, "awaiting_author");
    assert.equal(closed.summary.chapterCount, 4);
    assert.equal(closed.audit.passed, true);
    assert.deepEqual(local("history").items, history);
    await assert.rejects(readFile(attempts), { code: "ENOENT" });
  });
});

test("read-dialogue isolates the requested speech before any reveal or review", async () => {
  await withTempDir(async (tmp) => {
    const file = path.join(tmp, "scene.md");
    const head = "\uFEFF---\r\nspeaker: hidden\r\n---\r\n## 第8章 不该看见\r\n\r\n";
    const start = "窗外的雨没有停。\r\n\r\n“还没走，”";
    const middle = "她顿了顿，“客车还在。”";
    const text = head + start + middle + "\r\n\r\n方才说话的正是阿绣。";
    await writeFile(file, text);
    const read = (...args) => runCli(["read-dialogue", file, "--paragraph", ...args]);
    assert.deepEqual(read("2").json, { ok: true, paragraphIndex: 2, speechIndex: 1, quote: "“还没走，”", prefix: start });
    assert.equal(read("2", "--speech", "2").json.prefix, start + middle);
    assert.equal(read("2", "--speech", "3").json.code, "DIALOGUE_NOT_FOUND");
    assert.equal(read("1").json.code, "DIALOGUE_NOT_FOUND");
    for (const bad of [[], ["0"], ["1.5"], ["2", "--speech"]]) assert.equal(read(...bad).json.code, "INVALID_ARGS");
    assert.equal(await readFile(file, "utf8"), text);
  });
});

test("dialogue review goes from precheck and upload hints to verified repair and a clean resubmission", async () => {
  await withTempDir(async (tmp) => {
    const novel = path.join(tmp, "auto");
    const draft = path.join(tmp, "draft.md");
    const critic = path.join(tmp, "critic.json");
    const verify = path.join(tmp, "verify.json");
    const title = "仓门的钥匙";
    const lead = "林辰举着灯照向仓门，挂锁上还留着水珠。";
    const quote = "“我有钥匙。”";
    const scene = [lead, "巡夜人问两位脚夫：“你们谁能开锁？”", quote,
      "巡夜人让到一边：“请吧。”", "林辰举高灯：“我来照着。”"].join("\n\n");
    const original = cleanChapterText(scene, "临仓");
    const fixed = original.replace(quote, "高个脚夫从腰间摸出一把钥匙：" + quote);
    const auto = (action, ...args) => runCli(["auto-volume", action, novel, ...args]);
    const submit = (...args) => auto("submit", "--draft", draft, "--critic", critic, "--short-title", title, ...args);
    await seedOpeningNovel(novel);
    assert.equal(runCli(["sync-hashes", novel, "--confirm-plan"]).status, 0);
    assert.equal(auto("start", "--volume", "1", "--confirm").status, 0);
    await writeFile(draft, original);
    const pre = auto("precheck", "--draft", draft).json;
    assert.equal(pre.passed, true);
    assert.deepEqual(pre.repairInstructions, []);
    assert.deepEqual(pre.style.dialogueAttributionHints.map((h) => h.paragraphIndex), [3]);
    assert.deepEqual(runCli(["check-style", draft, "--novel", novel]).json.dialogueAttributionHints, pre.style.dialogueAttributionHints);
    const preflight = path.join(tmp, "preflight.json");
    await writeFile(preflight, JSON.stringify(pre));
    const prompt = runCli(["build-prompt", novel, "--role", "critic", "--draft", draft, "--preflight", preflight]).json.prompt;
    assert.ok(prompt.includes(pre.style.dialogueAttributionHints[0].reason));

    const folder = path.join(tmp, "sample", "第1卷 开仓");
    await mkdir(folder, { recursive: true });
    await writeFile(path.join(folder, "第001章_" + title + ".txt"), "第1章 " + title + "\n\n" + original);
    const audit = runCli(["audit-upload", novel, "--dir", path.dirname(folder)]).json;
    assert.equal(audit.passed, true);
    assert.deepEqual(audit.chapters[0].styleAdvisories, pre.style.advisories);
    assert.deepEqual(audit.chapters[0].dialogueAttributionHints, pre.style.dialogueAttributionHints);
    assert.deepEqual([audit.issues, audit.warnings, audit.repairInstructions], [[], [], []]);
    await writeFile(path.join(folder, "第002章_桌边的灯.txt"), "第2章 桌边的灯\n\n" + fixed);
    const incremental = await auditFanqieUpload(novel, {
      uploadDir: path.dirname(folder), onlyChapters: [2], chapterStats: { 1: audit.chapters[0] },
    });
    assert.deepEqual(incremental.auditedChapters, [2]);
    assert.equal(incremental.chapters[0].dialogueAttributionHints, null);
    assert.deepEqual(incremental.chapters[1].dialogueAttributionHints, []);

    const accepted = JSON.parse(credentialCritic(lead.slice(0, 12), 58, "hook"));
    const issue = { id: "I1", severity: "high", category: "dialogue_attribution", quote,
      problem: "两个脚夫都有可能在答话。", fixDirection: "补称呼。" };
    const minimalFix = "让高个脚夫先取钥匙。";
    await writeFile(critic, JSON.stringify({ ...accepted, verdict: "repair", issues: [issue, { ...issue, id: "I2" }] }));
    await writeFile(verify, JSON.stringify([
      { id: "I1", verdict: "confirmed", reason: issue.problem, minimalFix },
      { id: "I2", verdict: "dismissed", reason: "重复指认同一处。" },
    ]));
    const rejected = submit("--verify", verify);
    assert.equal(rejected.json.code, "CRITIC_NOT_ACCEPTED");
    const next = auto("next", "--with-context").json;
    assert.equal(next.action, "repair");
    assert.equal(next.attempt, 1);
    assert.ok(next.lastIssues.some((s) => s.includes(quote) && s.includes(minimalFix)));
    assert.deepEqual(next.lastRepairInstructions.map((i) => [i.id, i.category, i.quote, i.problem, i.fixDirection]),
      [["I1", issue.category, quote, issue.problem, minimalFix]]);
    const repairs = path.join(tmp, "repairs.json");
    await writeFile(repairs, JSON.stringify(next.lastRepairInstructions));
    const repair = runCli(["build-prompt", novel, "--task", "repair", "--draft", draft, "--repairs", repairs]).json.prompt;
    assert.ok(repair.includes(minimalFix) && repair.includes(issue.problem));
    await writeFile(draft, fixed);
    const again = auto("precheck", "--draft", draft).json;
    assert.equal(again.passed, true);
    assert.deepEqual(again.style.dialogueAttributionHints, []);
    await writeFile(critic, JSON.stringify(accepted));
    assert.equal(submit().status, 0);
    const following = auto("next").json;
    assert.equal(following.chapter, 2);
    assert.deepEqual(following.lastIssues, []);
    assert.deepEqual(following.lastRepairInstructions, []);
  });
});

test("36. auto-volume runs a mini volume end-to-end: gate repairs, review evidence, close without advancing", async () => {
  await withTempDir(async (tmp) => {
    const novelDir = path.join(tmp, "auto-vol");
    await seedOpeningNovel(novelDir, "milestone");

    const preUnconfirmed = runCli(["auto-volume", "preflight", novelDir]);
    assert.equal(preUnconfirmed.status, 0);
    assert.equal(preUnconfirmed.json.ready, false);
    assert.equal(preUnconfirmed.json.checks.find((c) => c.id === "plan_confirmed").ok, false);

    const confirm = runCli(["sync-hashes", novelDir, "--confirm-plan"]);
    assert.equal(confirm.status, 0);

    const preflight = runCli(["auto-volume", "preflight", novelDir]);
    assert.equal(preflight.status, 0);
    assert.equal(preflight.json.ready, true, JSON.stringify(preflight.json.checks, null, 2));
    assert.equal(preflight.json.volumeName, "第1卷 旧仓翻盘");
    assert.deepEqual(preflight.json.plannedChapters, [1, 2, 3]);

    const noConfirm = runCli(["auto-volume", "start", novelDir, "--volume", "1"]);
    assert.equal(noConfirm.status, 2);
    assert.equal(noConfirm.json.code, "CONFIRMATION_REQUIRED");

    const start = runCli(["auto-volume", "start", novelDir, "--volume", "1", "--confirm"]);
    assert.equal(start.status, 0);
    assert.equal(start.json.status, "running");
    assert.equal(start.json.cursor.chapter, 1);

    const next1 = runCli(["auto-volume", "next", novelDir]);
    assert.equal(next1.status, 0);
    assert.equal(next1.json.action, "write");
    assert.equal(runCli(["workflow-next", novelDir]).json.action, next1.json.action);
    assert.equal(next1.json.chapter, 1);
    assert.ok(next1.json.hint.includes("无需每章派子智能体"));

    const chapters = [
      { title: "夜雨暗账", lead: "林辰在旧仓翻出第二本暗账，账页上记着三笔对不上的进项。", tag: "一仓", tension: 58, fn: "hook" },
      { title: "港口封锁", lead: "天刚亮，林辰赶去港口，发现稽查已经封了码头。", tag: "二仓", tension: 66, fn: "escalation" },
      { title: "甲栈破绽", lead: "午后，林辰在甲栈清点货物，发现封条被人换过。", tag: "三仓", tension: 74, fn: "payoff" },
    ];

    const draft1 = path.join(tmp, "draft1.md");
    const critic1 = path.join(tmp, "critic1.json");
    await writeFile(critic1, credentialCritic(chapters[0].lead.slice(0, 12), chapters[0].tension, chapters[0].fn), "utf8");

    // Bad style draft fails gate, consumes one repair attempt without writing files.
    await writeFile(draft1, cleanChapterText("他嘴角勾起一抹冷笑，把账本摔在桌上。", "坏仓"), "utf8");
    const badSubmit = runCli(["auto-volume", "submit", novelDir, "--draft", draft1, "--critic", critic1, "--short-title", chapters[0].title]);
    assert.equal(badSubmit.status, 2);
    assert.equal(badSubmit.json.code, "CHAPTER_STYLE_REJECTED");
    assert.equal(badSubmit.json.details.attempt, 1);
    assert.equal(badSubmit.json.details.exceeded, false);
    await assert.rejects(readFile(path.join(novelDir, "chapters/chapter-001.md"), "utf8"));

    const repairNext = runCli(["auto-volume", "next", novelDir]);
    assert.equal(repairNext.status, 0);
    assert.equal(repairNext.json.action, "repair");
    assert.equal(runCli(["workflow-next", novelDir]).json.action, repairNext.json.action);
    assert.equal(repairNext.json.attempt, 1);
    assert.ok(repairNext.json.lastIssues.some((x) => x.includes("套话")));

    // Good draft commits, uploads fanqie txt, updates table.
    await writeFile(draft1, cleanChapterText(chapters[0].lead, chapters[0].tag), "utf8");
    const memeBin=path.resolve(__dirname,"../scripts/meme_cli.mjs");
    const local=(...args)=>JSON.parse(execFileSync(process.execPath,[memeBin,...args],{encoding:"utf8"}));
    const source=path.join(tmp,"meme-local.json");
    await writeFile(source,JSON.stringify({observedAt:new Date().toISOString(),items:[{platform:"douyin",title:"账房的误会闹大了",url:"https://www.douyin.com/video/1"}]}));
    const selected=local("scan",novelDir,"--from-file",source).cards[0];
    local("pick",novelDir,"--chapter","1","--id",selected.id,"--adapt","账房误将第二本暗账当成了原本","--confirm");
    const proof=path.join(tmp,"used.json");
    await writeFile(proof,JSON.stringify([{id:selected.id,quote:chapters[0].lead}]));
    assert.deepEqual(local("history",novelDir).items,[]);
    const submit1 = runCli(["auto-volume", "submit", novelDir, "--draft", draft1, "--critic", critic1, "--short-title", chapters[0].title,"--meme-used",proof]);
    assert.equal(submit1.status, 0, JSON.stringify(submit1.json));
    assert.equal(local("history",novelDir).items[0].id,selected.id);
    assert.equal(submit1.json.chapter, 1);
    assert.equal(submit1.json.titleChars, 4);
    assert.equal(submit1.json.repairs, 1);
    assert.equal(submit1.json.runStatus, "running");
    assert.equal(submit1.json.upload.path, `05_番茄上传版/第1卷 旧仓翻盘/第001章_${chapters[0].title}.txt`);
    assert.equal(submit1.json.upload.firstLine, `第1章 ${chapters[0].title}`);
    const txt1 = await readFile(path.join(novelDir, submit1.json.upload.path), "utf8");
    assert.ok(txt1.startsWith(`第1章 ${chapters[0].title}\n\n`));
    assert.ok(!txt1.includes("##"));
    assert.ok(txt1.includes(chapters[0].lead));
    const table1 = await readFile(path.join(novelDir, "06_发布辅助/目录与分章对照表.md"), "utf8");
    assert.ok(table1.includes(`| 第1卷 旧仓翻盘 | 1 | ${chapters[0].title} |`));
    assert.equal(submit1.json.audit.passedNow, true, JSON.stringify(submit1.json.audit));

    // Chapter 2 & 3 straight through.
    for (const c of [2, 3]) {
      const info = chapters[c - 1];
      const n = runCli(["auto-volume", "next", novelDir]);
      assert.equal(n.status, 0);
      assert.equal(n.json.action, "write");
      assert.equal(n.json.chapter, c);
      const draftPath = path.join(tmp, `draft${c}.md`);
      const criticPath = path.join(tmp, `critic${c}.json`);
      await writeFile(draftPath, cleanChapterText(info.lead, info.tag), "utf8");
      await writeFile(criticPath, credentialCritic(info.lead.slice(0, 12), info.tension, info.fn), "utf8");
      const s = runCli(["auto-volume", "submit", novelDir, "--draft", draftPath, "--critic", criticPath, "--short-title", info.title]);
      assert.equal(s.status, 0, JSON.stringify(s.json));
      assert.equal(s.json.chapter, c);
      if (c === 3) assert.equal(s.json.audit.passedNow, true, JSON.stringify(s.json.audit));
    }

    // After the last planned chapter: review node must come first; submit is refused.
    const reviewNext = runCli(["auto-volume", "next", novelDir]);
    assert.equal(reviewNext.status, 0);
    assert.equal(reviewNext.json.action, "review");
    assert.equal(runCli(["workflow-next", novelDir]).json.action, reviewNext.json.action);
    assert.equal(reviewNext.json.scope, "volume");
    assert.equal(reviewNext.json.from, 1);
    assert.equal(reviewNext.json.to, 3);
    assert.ok(reviewNext.json.hint.includes("独立只读 Critic 子智能体"));
    const unexpected = runCli(["auto-volume", "submit", novelDir, "--draft", draft1, "--critic", critic1, "--short-title", chapters[0].title]);
    assert.equal(unexpected.status, 2);
    assert.equal(unexpected.json.code, "AUTO_VOLUME_UNEXPECTED_ACTION");

    // A real high finding triggers default auto-fix loop (fix_review) without blocking; --no-auto-fix-review blocks immediately.
    const blockingReport = path.join(tmp, "review-block.json");
    await writeFile(blockingReport, JSON.stringify({
      findings: [{ path: "chapters/chapter-001.md", excerpt: chapters[0].lead, severity: "high", category: "continuity", explanation: "真实存在的问题", recommendation: "重写对应段落" }],
    }), "utf8");
    const autoFixReview = runCli(["auto-volume", "review", novelDir, "--scope", "volume", "--from", "1", "--to", "3", "--report", blockingReport]);
    assert.equal(autoFixReview.status, 0, JSON.stringify(autoFixReview.json));
    assert.equal(autoFixReview.json.passed, false);
    assert.equal(autoFixReview.json.action, "fix_review");
    assert.equal(autoFixReview.json.autoFixAllowed, true);
    assert.equal(autoFixReview.json.reviewFixAttempt, 1);
    const fixNext = runCli(["auto-volume", "next", novelDir]);
    assert.equal(fixNext.json.action, "fix_review");
    assert.equal(runCli(["workflow-next", novelDir]).json.action, fixNext.json.action);
    assert.equal(fixNext.json.autoFixAllowed, true);

    const blockedReview = runCli(["auto-volume", "review", novelDir, "--scope", "volume", "--from", "1", "--to", "3", "--report", blockingReport, "--no-auto-fix-review"]);
    assert.equal(blockedReview.status, 0, JSON.stringify(blockedReview.json));
    assert.equal(blockedReview.json.passed, false);
    assert.equal(blockedReview.json.action, "blocked");
    assert.equal(blockedReview.json.counts.high, 1);
    const blockedNext = runCli(["auto-volume", "next", novelDir]);
    assert.equal(blockedNext.json.action, "blocked");
    assert.equal(runCli(["workflow-next", novelDir]).json.action, blockedNext.json.action);
    assert.equal(blockedNext.json.pausedReason, "REVIEW_BLOCKED");

    // Fake high evidence is dropped; only the verified low finding counts => pass.
    const passingReport = path.join(tmp, "review-pass.json");
    await writeFile(passingReport, JSON.stringify({
      findings: [
        { path: "chapters/chapter-001.md", excerpt: "这句摘录根本不存在于任何章节正文里", severity: "high", explanation: "伪造高优先级证据" },
        { path: "chapters/chapter-002.md", excerpt: chapters[1].lead, severity: "low", explanation: "真实的低优先级问题", recommendation: "可打磨" },
      ],
    }), "utf8");
    const passReview = runCli(["auto-volume", "review", novelDir, "--scope", "volume", "--from", "1", "--to", "3", "--report", passingReport]);
    assert.equal(passReview.status, 0, JSON.stringify(passReview.json));
    assert.equal(passReview.json.passed, true);
    assert.equal(passReview.json.action, "close");
    assert.equal(passReview.json.droppedFindings, 1);
    assert.equal(passReview.json.verifiedFindings, 1);
    assert.equal(passReview.json.counts.high, 0);
    assert.equal(passReview.json.counts.low, 1);
    const reviewJson = JSON.parse(await readFile(path.join(novelDir, passReview.json.reportPath), "utf8"));
    assert.equal(reviewJson.verifiedFindings.length, 1);
    assert.equal(reviewJson.droppedFindings.length, 1);
    await readFile(path.join(novelDir, passReview.json.reportMdPath), "utf8");

    const closeNext = runCli(["auto-volume", "next", novelDir]);
    assert.equal(closeNext.json.action, "close");
    assert.equal(runCli(["workflow-next", novelDir]).json.action, closeNext.json.action);

    const close = runCli(["auto-volume", "close", novelDir]);
    assert.equal(close.status, 0, JSON.stringify(close.json));
    assert.equal(close.json.status, "awaiting_author");
    assert.equal(close.json.action, "awaiting_author");
    assert.equal(close.json.reportPath, "workspace/reviews/volume-1-auto-run.md");
    assert.equal(close.json.summary.chapterCount, 3);
    assert.equal(close.json.summary.dashTotal, 0);
    assert.equal(close.json.summary.repairsTotal, 1);
    assert.equal(close.json.audit.passed, true);
    const report = await readFile(path.join(novelDir, close.json.reportPath), "utf8");
    assert.ok(report.includes("第1卷 旧仓翻盘"));
    assert.ok(report.includes("等待作者"));
    assert.ok(report.includes("advance-volume"));
    assert.ok(report.includes(chapters[2].title));

    // Must not auto-advance the volume or complete the novel.
    const stateAfter = parseYaml(await readFile(path.join(novelDir, "novel-state.yaml"), "utf8"));
    assert.equal(stateAfter.currentVolume, 1);
    assert.equal(stateAfter.nextChapter, 4);
    assert.equal(stateAfter.phase, "writing");

    const afterNext = runCli(["auto-volume", "next", novelDir]);
    assert.equal(afterNext.json.action, "awaiting_author");
    assert.equal(runCli(["workflow-next", novelDir]).json.action, afterNext.json.action);
    const status = runCli(["auto-volume", "status", novelDir]);
    assert.equal(status.status, 0);
    assert.equal(status.json.hasRun, true);
    assert.equal(status.json.run.status, "awaiting_author");
    assert.equal(status.json.totalChapters, 3);
  });
});

test("37. auto-volume honors pause/resume, max-repair blocking, plan-change guard and abort", async () => {
  await withTempDir(async (tmp) => {
    const novelDir = path.join(tmp, "auto-vol-guards");
    await seedOpeningNovel(novelDir, "milestone");
    assert.equal(runCli(["sync-hashes", novelDir, "--confirm-plan"]).status, 0);
    assert.equal(runCli(["auto-volume", "start", novelDir, "--volume", "1", "--confirm"]).status, 0);

    const pause = runCli(["auto-volume", "pause", novelDir]);
    assert.equal(pause.status, 0);
    assert.equal(pause.json.status, "paused");
    assert.equal(pause.json.pausedReason, "AUTHOR_PAUSED");
    assert.equal(runCli(["auto-volume", "next", novelDir]).json.action, "paused");
    const resume = runCli(["auto-volume", "resume", novelDir]);
    assert.equal(resume.status, 0);
    assert.equal(resume.json.status, "running");
    assert.equal(runCli(["auto-volume", "next", novelDir]).json.action, "write");

    // Three bad drafts exhaust maxRepair=2 (initial attempt + 2 repairs) -> blocked.
    const badDraft = path.join(tmp, "bad.md");
    const criticPath = path.join(tmp, "critic.json");
    await writeFile(badDraft, cleanChapterText("他嘴角勾起一抹冷笑，把账本摔在桌上。", "废稿"), "utf8");
    await writeFile(criticPath, credentialCritic("他嘴角勾起一抹冷笑", 58, "hook"), "utf8");
    for (let i = 1; i <= 3; i += 1) {
      const res = runCli(["auto-volume", "submit", novelDir, "--draft", badDraft, "--critic", criticPath, "--short-title", "夜雨暗账"]);
      assert.equal(res.status, 2);
      assert.equal(res.json.code, "CHAPTER_STYLE_REJECTED");
      assert.equal(res.json.details.attempt, i);
      assert.equal(res.json.details.exceeded, i > 2);
    }
    const blocked = runCli(["auto-volume", "next", novelDir]);
    assert.equal(blocked.json.action, "blocked");
    assert.equal(blocked.json.pausedReason, "MAX_REPAIR_EXCEEDED");

    // Resume after author intervention gives a fresh repair budget.
    const resumed = runCli(["auto-volume", "resume", novelDir]);
    assert.equal(resumed.status, 0);
    assert.equal(resumed.json.attemptReset, true);
    assert.equal(resumed.json.status, "running");
    assert.equal(resumed.json.cursor.attempt, 0);
    assert.equal(resumed.json.nextAction, "write");
    assert.equal(runCli(["auto-volume", "next", novelDir]).json.action, "write");

    // Plan tampering while running hard-stops with PLAN_CHANGED.
    const planPath = path.join(novelDir, "volumes/volume-001.md");
    const plan = await readFile(planPath, "utf8");
    await writeFile(planPath, `${plan}\n## 第 4 章：临时追加的章节\n\n- **goal**：擅自改计划\n`, "utf8");
    const changed = runCli(["auto-volume", "next", novelDir]);
    assert.equal(changed.status, 0);
    assert.equal(changed.json.action, "blocked");
    assert.equal(changed.json.pausedReason, "PLAN_CHANGED");
    assert.equal(changed.json.status, "blocked");

    const aborted = runCli(["auto-volume", "abort", novelDir]);
    assert.equal(aborted.status, 0);
    assert.equal(aborted.json.status, "aborted");
    assert.equal(runCli(["auto-volume", "next", novelDir]).json.action, "aborted");
  });
});

test("38. prompt contracts, rule cards, style sample, draft cleaning, snapshots and verifier merge work end-to-end", async () => {
  await withTempDir(async (tmp) => {
    const dir = path.join(tmp, "book");
    assert.equal(runCli(["init", dir, "--title", "试探", "--layout", "obsidian"]).json.ok, true);

    // rule cards: preset persists and can be listed
    const preset = runCli(["rule-cards", dir, "--preset", "original-12"]).json;
    assert.equal(preset.ok, true);
    assert.equal(preset.enabled.length, 12);
    const listed = runCli(["rule-cards", dir, "--list"]).json;
    assert.equal(listed.preset, "original-12");
    assert.equal(listed.enabledCount, 12);

    // style sample + build-prompt inject both rule cards and sample into Writer prompt
    const sample = runCli(["style-sample", dir, "--set", "雨夜旧仓，铁门半掩。"]).json;
    assert.equal(sample.ok, true);
    assert.equal(sample.chars, 10);
    const promptPath = path.join(tmp, "prompt.md");
    const bp = runCli(["build-prompt", dir, "--role", "writer", "--task", "write_chapter", "--chapter", "1", "--out", promptPath]).json;
    assert.equal(bp.ok, true);
    const promptText = await readFile(promptPath, "utf8");
    assert.ok(promptText.includes("雨夜旧仓"));
    assert.ok(promptText.includes("手机短段落"));
    assert.ok(promptText.includes("写作规则卡"));

    // gacha prompt generates A/B candidate prompt files without calling any model
    const gacha = runCli(["gacha-prompt", dir, "--chapter", "1", "--focus", "opening", "--out-dir", path.join(tmp, "gacha")]).json;
    assert.equal(gacha.ok, true);
    assert.equal(gacha.focus, "opening");

    // clean-draft strips preamble, closure marker and trailing self-check metadata
    const body = "雨点砸在铁皮棚上，林辰把账册塞进怀里，转身去拉卷帘门。门外停着一辆黑色面包车，车灯没开。".repeat(12);
    const dirty = path.join(tmp, "dirty.md");
    await writeFile(dirty, `以下是修改后的正文：\n\n## 第1章 雨夜\n\n${body}\n\n（本章完）\n字数统计：约2000字\n`, "utf8");
    const cleanedPath = path.join(tmp, "clean.md");
    const cd = runCli(["clean-draft", dirty, "--out", cleanedPath]).json;
    assert.equal(cd.ok, true);
    assert.equal(cd.skipped, false);
    const cleanText = await readFile(cleanedPath, "utf8");
    assert.ok(cleanText.startsWith("## 第1章 雨夜"));
    assert.ok(!cleanText.includes("以下是修改后的正文"));
    assert.ok(!cleanText.includes("本章完"));
    assert.ok(!cleanText.includes("字数统计"));

    // draft snapshots: write, list, show
    const snap = runCli(["snapshot-draft", dir, "--chapter", "1", "--draft", dirty, "--reason", "smoke", "--source", "gacha"]).json;
    assert.equal(snap.ok, true);
    assert.equal(snap.attempt, 1);
    const drafts = runCli(["list-drafts", dir, "--chapter", "1"]).json;
    assert.equal(drafts.total, 1);
    assert.equal(drafts.drafts[0].reason, "smoke");
    const shown = runCli(["show-draft", dir, "--chapter", "1"]).json;
    assert.equal(shown.ok, true);
    assert.equal(shown.attempt, 1);

    // verifier merge: all issues dismissed with continuityDelta/actualTension present -> accepted
    const critic = path.join(tmp, "critic.json");
    await writeFile(critic, JSON.stringify({
      verdict: "repair",
      issues: [{ id: "I1", severity: "high", category: "logic", quote: "林辰", problem: "x", fixDirection: "y" }],
      continuityDelta: { characters: [], timeline: [], threads: [] },
      actualTension: { chapter: 1, score: 60 },
      summary: "x",
    }), "utf8");
    const verifier = path.join(tmp, "verifier.json");
    await writeFile(verifier, JSON.stringify([{ id: "I1", verdict: "dismissed", reason: "复核不成立" }]), "utf8");
    const mergedPath = path.join(tmp, "merged.json");
    const av = runCli(["apply-verifier", dir, "--critic", critic, "--verifier", verifier, "--out", mergedPath]).json;
    assert.equal(av.ok, true);
    assert.equal(av.summary.finalVerdict, "accepted");
    const merged = JSON.parse(await readFile(mergedPath, "utf8"));
    assert.equal(merged.verdict, "accepted");
    assert.equal(merged.issues.length, 0);
    assert.ok(merged.verification.dismissed.includes("I1"));
  });
});

test("Fanqie multi-category discovery, rich metadata cache, rankDelta trends, context filters and upgraded HTML radar", async () => {
  assert.equal(parseReadCount("在读：24.4万"), 244000);
  assert.equal(parseReadCount("8500"), 8500);
  assert.equal(parseReadCount("1.2亿"), 120000000);
  assert.equal(isGoldenTitle("穿成强取豪夺哑巴男主作精"), false); // 12 chars
  assert.equal(isGoldenTitle("穿成强取豪夺哑巴男主的作精女"), true); // 14 chars

  const indexHtml = [
    '<a href="/rank/1_2_1141">西方奇幻</a>',
    '<a href="/rank/1_1_1141">西方奇幻</a>',
    '<a href="/rank/0_1_248">玄幻言情</a>',
    '<a href="/rank/0_1_267">现言脑洞</a>',
    '<a href="/rank/0_2_248">玄幻言情</a>',
  ].join("");

  const allDisc = discoverFanqieCategorySources(indexHtml);
  assert.equal(allDisc.length, 5);
  assert.equal(discoverFanqieCategorySources(indexHtml, { channel: "female", boards: "new" }).length, 2);
  assert.equal(discoverFanqieCategorySources(indexHtml, { channel: "female", categories: ["267"] }).length, 1);

  const catHtml1 = [
    '<div class="rank-book-item"><div class="book-item-index"><h1>01</h1><p>-</p></div><div class="title"><a href="/page/1001">穿成强取豪夺哑巴男主的作精女</a></div><div class="author"><span>作者甲</span></div><div class="book-item-footer"><span class="book-item-footer-status">连载中</span><div class="serial-divider byte-divider"></div><span class="book-item-count">在读：<!-- -->24.4万</span></div></div>',
    '<div class="rank-book-item"><div class="book-item-index"><h1>02</h1><p>-</p></div><div class="title"><a href="/page/1002">恶\uE4C4师尊</a></div><div class="author"><span>糖\uE500</span></div><div class="book-item-footer"><span class="book-item-footer-status">连载中</span><div class="serial-divider byte-divider"></div><span class="book-item-count">在读：3.2万</span></div></div>',
    '<div class="rank-book-item"><div class="book-item-index"><h1>03</h1><p>-</p></div><div class="title"><a href="/page/1003">普通书名稳稳留存</a></div><div class="author"><span>作者丙</span></div><div class="book-item-footer"><span class="book-item-count">在读：8.8万</span></div></div>',
  ].join("");
  const catHtml1Next = [
    '<div class="rank-book-item"><div class="book-item-index"><h1>01</h1><p>-</p></div><div class="title"><a href="/page/1003">普通书名稳稳留存</a></div><div class="author"><span>作者丙</span></div><div class="book-item-footer"><span>在读：10.5万</span></div></div>',
    '<div class="rank-book-item"><div class="book-item-index"><h1>02</h1><p>-</p></div><div class="title"><a href="/page/1001">穿成强取豪夺哑巴男主的作精女</a></div><div class="author"><span>作者甲</span></div><div class="book-item-footer"><span>连载中</span><span>在读：25.0万</span></div></div>',
    '<div class="rank-book-item"><div class="book-item-index"><h1>03</h1><p>-</p></div><div class="title"><a href="/page/1004">新上榜黑马故事</a></div><div class="author"><span>新人丁</span></div><div class="book-item-footer"><span>连载中</span><span>在读：6.1万</span></div></div>',
  ].join("");
  const detailMap = {
    "https://fanqienovel.com/page/1001": '<h1>穿成强取豪夺哑巴男主的作精女</h1><span class="author-name-text">作者甲</span><div class="info-count-word">27.4万字</div><span class="info-label-yellow">连载中</span><span class="info-label-yellow">玄幻言情</span><span class="info-label-grey">系统</span><span class="info-label-grey">双洁</span>',
    "https://fanqienovel.com/page/1002": '<h1>恶毒师尊</h1><span class="author-name-text">糖心</span><div class="info-count-word">19.2万字</div><span class="info-label-yellow">连载中</span><span class="info-label-grey">甜宠</span>',
    "https://fanqienovel.com/page/1004": '<h1>新上榜黑马故事</h1><span class="author-name-text">新人丁</span><div class="info-count-word">12.0万字</div><span class="info-label-yellow">连载中</span><span class="info-label-grey">系统</span><span class="info-label-grey">重生</span>',
  };

  await withTempDir(async (tmp) => {
    let detailFetches = 0;
    let round = 1;
    const fetcher = async (url) => {
      const u = String(url);
      if (u === "https://fanqienovel.com/rank") return new Response(indexHtml);
      if (u === "https://fanqienovel.com/rank/0_1_248") return new Response(round === 1 ? catHtml1 : catHtml1Next);
      if (u === "https://fanqienovel.com/rank/0_1_267") return new Response(catHtml1);
      if (u.startsWith("https://fanqienovel.com/page/")) {
        detailFetches += 1;
        if (u.endsWith("/1003")) return new Response("fail", { status: 500 });
        return new Response(detailMap[u] ?? "");
      }
      return new Response("", { status: 404 });
    };

    const snap1 = await scanMarketRadar(tmp, {
      platforms: ["fanqie"],
      fanqieChannel: "female",
      fanqieBoards: "new",
      fetcher,
    });
    assert.equal(snap1.sources.length, 2);
    assert.equal(snap1.items.length, 6);
    // Detail hydration deduplicates shared URLs across both category sub-boards: 1001, 1002, 1003, 1004 not in round 1 = 3 fetches
    assert.equal(detailFetches, 3);
    const repaired = snap1.items.find((i) => i.sourceUrl.endsWith("/1002"));
    assert.equal(repaired.title, "恶毒师尊");
    assert.equal(repaired.author, "糖心");
    assert.equal(repaired.wordCount, "19.2万字");
    assert.deepEqual(repaired.tags, ["甜宠"]);
    // Non-PUA item 1003 survives even though its detail page returned 500
    assert.ok(snap1.items.some((i) => i.sourceUrl.endsWith("/1003") && i.readCount === 88000));

    // Round 2: cached 1001 is NOT re-fetched; only missing 1003 (failed before) + new 1004 fetched!
    round = 2;
    const prevDetailFetches = detailFetches;
    const snap2 = await scanMarketRadar(tmp, {
      platforms: ["fanqie"],
      fanqieChannel: "female",
      fanqieBoards: "new",
      fetcher,
    });
    assert.equal(detailFetches - prevDetailFetches, 2, "cached 1001/1002 reused across scans");

    const risen = snap2.items.find((i) => i.sourceId === "fanqie-0-1-248" && i.sourceUrl.endsWith("/1003"));
    assert.equal(risen.rankDelta, 2);
    const newcomer = snap2.items.find((i) => i.sourceId === "fanqie-0-1-248" && i.sourceUrl.endsWith("/1004"));
    assert.equal(newcomer.isNew, true);

    const trends = summarizeMarketTrends(snap2, 2);
    assert.equal(trends.byChannel.female, 4);
    assert.ok(trends.goldenReadCount >= 3);
    assert.ok(trends.hotTags.some((t) => t.tag === "系统" && t.count === 2));

    const ctx = buildMarketContext(snap2, {
      channels: ["female"],
      boards: ["new"],
      minReadCount: 50000,
      tags: ["系统"],
      sort: "read",
      dedupeBooks: true,
    });
    assert.equal(ctx.selectedCount, 2);
    assert.equal(ctx.items[0].sourceUrl, "https://fanqienovel.com/page/1001");

    const ctxGolden = buildMarketContext(snap2, { goldenTitle: true, dedupeBooks: true });
    assert.equal(ctxGolden.selectedCount, 1);
    assert.equal(ctxGolden.items[0].sourceUrl, "https://fanqienovel.com/page/1001");

    // Upgraded HTML compiles cleanly with zero JS syntax errors and includes new filter controls
    const html = renderMarketRadarHtml(snap2, null);
    const match = html.match(/<script>([\s\S]*?)<\/script>/);
    assert.ok(match);
    assert.doesNotThrow(() => new vm.Script(match[1], { filename: "market-radar-v2-inline.js" }));
    assert.ok(html.includes('id="channelPills"'));
    assert.ok(html.includes('id="boardPills"'));
    assert.ok(html.includes('id="categoryPills"'));
    assert.ok(html.includes('id="tagPills"'));
    assert.ok(html.includes('id="quickChips"'));
    assert.ok(html.includes('id="sortSelect"'));
    assert.ok(html.includes('id="kpiGrid"'));
    assert.ok(html.includes('id="basketDock"'));
    assert.ok(html.includes('id="themeToggleBtn"'));
    assert.ok(html.includes('id="viewCardsBtn"'));
    assert.ok(html.includes('id="viewTableBtn"'));
    assert.ok(html.includes('id="overviewBody"'));
    assert.ok(html.includes('data-theme="light"'));

    // When all sources fail on a later scan, preserve the previous valid snapshot instead of overwriting with items: []
    await assert.rejects(
      () => scanMarketRadar(tmp, {
        platforms: ["fanqie"],
        fanqieChannel: "female",
        fanqieBoards: "new",
        fetcher: async () => new Response("rate limited", { status: 444 }),
      }),
      (err) => err?.code === "MARKET_SCAN_ALL_FAILED",
    );
  });
});

test("auto-volume batch review returns non-blocking contextRefreshHint and docs reflect subagent/rule-card boundaries", async () => {
  const ref12 = await readFile(path.resolve(__dirname, "../references/12-prompt-contracts.md"), "utf8");
  const ref06 = await readFile(path.resolve(__dirname, "../references/06-deconstruction-and-adaptation.md"), "utf8");
  const ref01 = await readFile(path.resolve(__dirname, "../references/01-discovery-and-market.md"), "utf8");
  assert.ok(ref12.includes("独立只读子智能体执行盲审"));
  assert.ok(ref06.includes("只读子智能体"));
  assert.ok(ref01.includes("original-12"));
  assert.ok(ref01.includes("novel_cli.mjs rule-cards"));

  await withTempDir(async (tmp) => {
    const novelDir = path.join(tmp, "auto-vol-batch-hint");
    await seedOpeningNovel(novelDir, "milestone");
    assert.equal(runCli(["sync-hashes", novelDir, "--confirm-plan"]).status, 0);
    assert.equal(runCli(["auto-volume", "start", novelDir, "--volume", "1", "--confirm", "--review-every", "2"]).status, 0);

    const chapters = [
      { title: "夜雨暗账", lead: "林辰在旧仓翻出第二本暗账，账页上记着三笔对不上的进项。", tag: "一仓", tension: 58, fn: "hook" },
      { title: "港口封锁", lead: "天刚亮，林辰赶去港口，发现稽查已经封了码头。", tag: "二仓", tension: 66, fn: "escalation" },
    ];
    for (let i = 0; i < 2; i += 1) {
      const info = chapters[i];
      const d = path.join(tmp, `d${i}.md`);
      const c = path.join(tmp, `c${i}.json`);
      await writeFile(d, cleanChapterText(info.lead, info.tag), "utf8");
      await writeFile(c, credentialCritic(info.lead.slice(0, 12), info.tension, info.fn), "utf8");
      assert.equal(runCli(["auto-volume", "submit", novelDir, "--draft", d, "--critic", c, "--short-title", info.title]).status, 0);
    }
    const batchNext = runCli(["auto-volume", "next", novelDir]);
    assert.equal(batchNext.json.action, "review");
    assert.equal(batchNext.json.scope, "batch");
    assert.ok(batchNext.json.hint.includes("独立只读 Critic 子智能体"));

    const passReport = path.join(tmp, "pass-batch.json");
    await writeFile(passReport, JSON.stringify({ findings: [] }), "utf8");
    const reviewed = runCli(["auto-volume", "review", novelDir, "--scope", "batch", "--from", "1", "--to", "2", "--report", passReport]);
    assert.equal(reviewed.status, 0);
    assert.equal(reviewed.json.passed, true);
    assert.equal(reviewed.json.action, "write");
    assert.ok(reviewed.json.contextRefreshHint.includes("/compact"));
  });
});

test("assemble-context slims duplicate openThreads/ledger.characters and auto-volume submit uses incremental upload audit", async () => {
  await withTempDir(async (tmp) => {
    const novelDir = path.join(tmp, "slim-and-incremental");
    await seedOpeningNovel(novelDir, "milestone");
    assert.equal(runCli(["sync-hashes", novelDir, "--confirm-plan"]).status, 0);

    // Seed bloated ledger: resolved + open threads, core char with 14 knowledge items & 12 items, plus unreferenced minor char.
    const ledgerPath = path.join(novelDir, "book/ledger.yaml");
    const ledger = parseYaml(await readFile(ledgerPath, "utf8"));
    ledger.openThreads = [
      { id: "t-resolved", kind: "mystery", title: "已回收旧线索", status: "resolved", introducedChapter: 1, lastAdvancedChapter: 1, summary: "已回收" },
      { id: "t-open", kind: "conflict", title: "未回收暗账", status: "open", introducedChapter: 1, lastAdvancedChapter: 1, summary: "待查" },
    ];
    ledger.characters = [
      {
        id: "hero",
        name: "林辰",
        role: "主角",
        goal: "查清旧仓暗账",
        state: "正常",
        knowledge: Array.from({ length: 14 }, (_, i) => `已知信息-${i + 1}`),
        items: Array.from({ length: 12 }, (_, i) => `持有物品-${i + 1}`),
        abilities: Array.from({ length: 10 }, (_, i) => `能力-${i + 1}`),
        relationships: Array.from({ length: 9 }, (_, i) => `npc-${i + 1}: 合作——第1章`),
      },
      {
        id: "ghost-npc",
        name: "冷门路人甲",
        role: "过场人物",
        goal: "路过",
        state: "已离场",
        knowledge: ["旧事一条"],
      },
    ];
    await writeFile(ledgerPath, stringifyYaml(ledger), "utf8");
    assert.equal(runCli(["sync-hashes", novelDir]).status, 0);

    const ctx = runCli(["assemble-context", novelDir, "--role", "writer", "--chapter", "1"]);
    assert.equal(ctx.status, 0, JSON.stringify(ctx.json));
    assert.equal("openThreads" in ctx.json.layers.ledger, false);
    assert.equal(ctx.json.layers.ledger.unresolvedThreads.length, 1);
    assert.equal(ctx.json.layers.ledger.unresolvedThreads[0].id, "t-open");
    assert.equal(ctx.json.layers.ledger.characters.length, 1);
    assert.equal(ctx.json.layers.ledger.characters[0].id, "hero");
    assert.equal(ctx.json.layers.ledger.characters[0].knowledge.length, 3);
    assert.equal(ctx.json.layers.ledger.characters[0].knowledge[0], "已知信息-12");
    assert.equal(ctx.json.layers.ledger.characters[0].items.length, 4);
    assert.equal(ctx.json.layers.ledger.characters[0].abilities.length, 3);
    assert.equal(ctx.json.layers.ledger.characters[0].relationships.length, 3);
    assert.equal("goal" in ctx.json.layers.ledger.characters[0], false);
    const rawCompact = execFileSync(process.execPath, [CLI, "assemble-context", novelDir, "--role", "writer", "--chapter", "1"], { encoding: "utf8" });
    assert.ok(!rawCompact.includes('\n  "layers"'), "assemble-context stdout defaults to compact JSON");
    assert.equal(ctx.json.budget.sections.ledgerCharactersTotal, 2);
    assert.equal(ctx.json.budget.sections.ledgerCharactersSelected, 1);
    assert.ok(ctx.json.budget.trimmed.some((t) => t.section === "ledger.characters.hero.knowledge"));
    assert.ok(ctx.json.budget.dropped.some((d) => d.section === "ledger.characters"));

    // --full restores wide budget caps without touching disk.
    const fullCtx = runCli(["assemble-context", novelDir, "--role", "writer", "--chapter", "1", "--full"]);
    assert.equal(fullCtx.status, 0);
    assert.equal(fullCtx.json.layers.ledger.characters[0].knowledge.length, 8);
    assert.equal(fullCtx.json.budget.maxChars, 32000);

    // build-prompt emits compact JSON (no 2-space pretty-printed ledger object).
    const bp = runCli(["build-prompt", novelDir, "--role", "writer", "--task", "write_chapter", "--chapter", "1"]);
    assert.equal(bp.status, 0);
    assert.ok(bp.json.prompt.includes('{"decisions":'));
    assert.ok(!bp.json.prompt.includes('{\n  "decisions":'));

    // Disk ledger stays untouched with full history.
    const diskLedger = parseYaml(await readFile(ledgerPath, "utf8"));
    assert.equal(diskLedger.openThreads.length, 2);
    assert.equal(diskLedger.characters.length, 2);
    assert.equal(diskLedger.characters[0].knowledge.length, 14);

    // auto-volume submit runs incremental audit; batch review refreshes full audit.
    assert.equal(runCli(["auto-volume", "start", novelDir, "--volume", "1", "--confirm", "--review-every", "2"]).status, 0);
    const chapters = [
      { title: "夜雨暗账", lead: "林辰在旧仓翻出第二本暗账，账页上记着三笔对不上的进项。", tag: "一仓", tension: 58, fn: "hook" },
      { title: "港口封锁", lead: "天刚亮，林辰赶去港口，发现稽查已经封了码头。", tag: "二仓", tension: 66, fn: "escalation" },
    ];
    for (let i = 0; i < 2; i += 1) {
      const info = chapters[i];
      const d = path.join(tmp, `inc-d${i}.md`);
      const c = path.join(tmp, `inc-c${i}.json`);
      await writeFile(d, cleanChapterText(info.lead, info.tag), "utf8");
      await writeFile(c, credentialCritic(info.lead.slice(0, 12), info.tension, info.fn), "utf8");
      const sub = runCli(["auto-volume", "submit", novelDir, "--draft", d, "--critic", c, "--short-title", info.title]);
      assert.equal(sub.status, 0, JSON.stringify(sub.json));
      assert.equal(sub.json.audit.passedNow, true);
      assert.equal(sub.json.audit.incremental, true);
      assert.equal(sub.json.audit.chapterCount, i + 1);
    }

    // Batch review refreshes lastAudit with a full-book scan (incremental omitted).
    const passReport = path.join(tmp, "inc-review.json");
    await writeFile(passReport, JSON.stringify({ findings: [] }), "utf8");
    const rev = runCli(["auto-volume", "review", novelDir, "--scope", "batch", "--from", "1", "--to", "2", "--report", passReport]);
    assert.equal(rev.status, 0, JSON.stringify(rev.json));
    const runState = parseYaml(await readFile(path.join(novelDir, ".ani-novel/autorun/volume-001.yaml"), "utf8"));
    assert.equal(runState.lastAudit.passed, true);
    assert.equal(runState.lastAudit.incremental, undefined);
    assert.equal(runState.lastAudit.chapterCount, 2);

    // Direct auditFanqieUpload incremental mode skips untouched chapter prose while keeping dashTotal via chapterStats.
    const { auditFanqieUpload } = await import("../scripts/lib/upload-audit.mjs");
    const ch1File = path.join(novelDir, "05_番茄上传版/第1卷 旧仓翻盘/第001章_夜雨暗账.txt");
    await writeFile(ch1File, (await readFile(ch1File, "utf8")).replace("账页上", "账页——上"), "utf8");
    const incSkip = await auditFanqieUpload(novelDir, {
      onlyChapters: [2],
      chapterStats: new Map([[1, { chars: 2050, dashHits: 0, dialogueChars: 100, dialogueRatio: 0.05, lengthStatus: "ok" }]]),
    });
    assert.equal(incSkip.incremental, true);
    assert.deepEqual(incSkip.auditedChapters, [2]);
    assert.equal(incSkip.passed, true);
    const fullCatch = await auditFanqieUpload(novelDir);
    assert.equal(fullCatch.incremental, undefined);
    assert.equal(fullCatch.passed, false);
  });
});

test("auto-volume next --with-context, precheck, fix_review cap and sync-upload streamline autonomous runs", async () => {
  await withTempDir(async (tmp) => {
    const novelDir = path.join(tmp, "fast-autofix");
    await seedOpeningNovel(novelDir, "milestone");
    assert.equal(runCli(["sync-hashes", novelDir, "--confirm-plan"]).status, 0);
    assert.equal(runCli(["auto-volume", "start", novelDir, "--volume", "1", "--confirm", "--review-every", "2", "--max-review-fix", "1"]).status, 0);

    // next --with-context returns slimmed writer context in 1 round-trip.
    const nxt = runCli(["auto-volume", "next", novelDir, "--with-context"]);
    assert.equal(nxt.status, 0, JSON.stringify(nxt.json));
    assert.equal(nxt.json.action, "write");
    assert.equal(nxt.json.context.chapter, 1);
    assert.equal(nxt.json.context.budget.maxChars, 15000);

    // precheck cleans draft, checks style and checks overlap in 1 call.
    const dirtyDraft = path.join(tmp, "dirty-ch1.md");
    const c1Lead = "林辰在旧仓翻出第二本暗账，账页上记着三笔对不上的进项。";
    await writeFile(dirtyDraft, `以下是修改后的正文：\n\n${cleanChapterText(c1Lead, "一仓")}\n\n（本章完）\n`, "utf8");
    const pc = runCli(["auto-volume", "precheck", novelDir, "--draft", dirtyDraft]);
    assert.equal(pc.status, 0, JSON.stringify(pc.json));
    assert.equal(pc.json.passed, true, JSON.stringify(pc.json));
    assert.equal(pc.json.cleaning.changed, true);

    const critic1 = path.join(tmp, "fc1.json");
    await writeFile(critic1, credentialCritic(c1Lead.slice(0, 12), 58, "hook"), "utf8");
    assert.equal(runCli(["auto-volume", "submit", novelDir, "--draft", dirtyDraft, "--critic", critic1, "--short-title", "夜雨暗账"]).status, 0);

    const d2 = path.join(tmp, "ch2.md");
    const c2Lead = "天刚亮，林辰赶去港口，发现稽查已经封了码头。";
    await writeFile(d2, cleanChapterText(c2Lead, "二仓"), "utf8");
    const pcOverlap = runCli(["auto-volume", "precheck", novelDir, "--draft", dirtyDraft, "--chapter", "2"]);
    assert.equal(pcOverlap.status, 0);
    assert.equal(pcOverlap.json.passed, false);
    assert.equal(pcOverlap.json.overlap.passed, false);

    const critic2 = path.join(tmp, "fc2.json");
    await writeFile(critic2, credentialCritic(c2Lead.slice(0, 12), 66, "escalation"), "utf8");
    assert.equal(runCli(["auto-volume", "submit", novelDir, "--draft", d2, "--critic", critic2, "--short-title", "港口封锁"]).status, 0);

    // Review finding enters fix_review (attempt 1/1), edit + sync-upload updates txt/table/hashes, second failing attempt blocks.
    const report = path.join(tmp, "fix-report.json");
    await writeFile(report, JSON.stringify({
      findings: [{ path: "chapters/chapter-001.md", excerpt: c1Lead, severity: "high", category: "isolation", explanation: "测试问题", recommendation: "修改" }],
    }), "utf8");
    const r1 = runCli(["auto-volume", "review", novelDir, "--scope", "batch", "--from", "1", "--to", "2", "--report", report]);
    assert.equal(r1.json.action, "fix_review");
    assert.equal(r1.json.status, "running");

    const ch1Path = path.join(novelDir, "chapters/chapter-001.md");
    await writeFile(ch1Path, (await readFile(ch1Path, "utf8")).replace("第二本暗账", "那本泛黄旧册"), "utf8");
    const sync = runCli(["auto-volume", "sync-upload", novelDir]);
    assert.equal(sync.status, 0, JSON.stringify(sync.json));
    assert.equal(sync.json.auditPassed, true);
    assert.deepEqual(sync.json.syncedChapters.map((s) => s.chapter), [1]);
    const txt1 = await readFile(path.join(novelDir, "05_番茄上传版/第1卷 旧仓翻盘/第001章_夜雨暗账.txt"), "utf8");
    assert.ok(txt1.includes("那本泛黄旧册"));

    // Passing review clears fix_review back to write.
    const passRep = path.join(tmp, "fix-pass.json");
    await writeFile(passRep, JSON.stringify({ findings: [] }), "utf8");
    const rPass = runCli(["auto-volume", "review", novelDir, "--scope", "batch", "--from", "1", "--to", "2", "--report", passRep]);
    assert.equal(rPass.json.passed, true);
    assert.equal(rPass.json.action, "write");

    // Exhausting maxReviewFix (1) transitions to blocked.
    const d3 = path.join(tmp, "ch3.md");
    const c3Lead = "午后，林辰在甲栈清点货物，发现封条被人换过。";
    await writeFile(d3, cleanChapterText(c3Lead, "三仓"), "utf8");
    const critic3 = path.join(tmp, "fc3.json");
    await writeFile(critic3, credentialCritic(c3Lead.slice(0, 12), 74, "payoff"), "utf8");
    assert.equal(runCli(["auto-volume", "submit", novelDir, "--draft", d3, "--critic", critic3, "--short-title", "甲栈破绽"]).status, 0);
    const volFail = path.join(tmp, "vol-fail.json");
    await writeFile(volFail, JSON.stringify({
      findings: [{ path: "chapters/chapter-003.md", excerpt: c3Lead, severity: "high", category: "continuity", explanation: "问题1", recommendation: "改" }],
    }), "utf8");
    const v1 = runCli(["auto-volume", "review", novelDir, "--scope", "volume", "--from", "1", "--to", "3", "--report", volFail]);
    assert.equal(v1.json.action, "fix_review");
    const v2 = runCli(["auto-volume", "review", novelDir, "--scope", "volume", "--from", "1", "--to", "3", "--report", volFail]);
    assert.equal(v2.json.action, "blocked");
    assert.equal(v2.json.pausedReason, "REVIEW_BLOCKED");
  });
});

test("project cooccurrence rules parse, serialize, gate, exempt, and persist through CLI management", async () => {
  await withTempDir(async (tmp) => {
    const novelDir = path.join(tmp, "style-rules");
    await seedOpeningNovel(novelDir, "milestone");
    const statePath = path.join(novelDir, "novel-state.yaml");

    // 1. Complex YAML round-trip: strings, arrays, Chinese, quotes, null, multiple rules
    const rule1 = {
      id: "world-isolation",
      name: "表里“隔离”规则",
      severity: "warning",
      scope: "paragraph",
      groupA: ["民警", "记者"],
      groupB: ["灵息", "里市"],
      allowIf: ["心里暗道", "传音"],
      fixDirection: "将“超凡词”移入内心或私下段落。",
    };
    const rule2 = {
      id: "dialogue-check",
      name: "对白禁忌",
      severity: "advisory",
      scope: "dialogue",
      groupA: ["银行"],
      groupB: ["夺寿"],
      allowIf: null,
      fixDirection: "改用日常说法。",
    };
    const roundTrip = parseYaml(stringifyYaml({ customStyleRules: { cooccurrenceRules: [rule1, rule2] } }));
    assert.deepEqual(roundTrip.customStyleRules.cooccurrenceRules, [rule1, rule2]);

    // 2. Scope semantics: paragraph (blank-line), sentence (CN + EN punctuation), dialogue (per-quote, no cross-merge, no match when no dialogue), allowIf
    assert.equal(analyzeCooccurrenceRules("民警站在门口，空气里有灵息。", [rule1]).warnings.length, 1);
    assert.equal(analyzeCooccurrenceRules("民警站在门口。\n\n空气里有灵息。", [rule1]).warnings.length, 0);
    assert.equal(analyzeCooccurrenceRules("民警低声传音，灵息沿门缝散开。", [rule1]).warnings.length, 0);
    assert.equal(analyzeCooccurrenceRules("民警站门口。灵息从窗外进来。", [{ ...rule1, scope: "sentence" }]).warnings.length, 0);
    assert.equal(analyzeCooccurrenceRules("民警 checked gate. 灵息 stayed outside.", [{ ...rule1, scope: "sentence" }]).warnings.length, 0);
    assert.equal(analyzeCooccurrenceRules("民警 checked gate, 灵息 inside.", [{ ...rule1, scope: "sentence" }]).warnings.length, 1);
    assert.equal(analyzeCooccurrenceRules("“民警看着灵息。”", [{ ...rule1, scope: "dialogue" }]).warnings.length, 1);
    assert.equal(analyzeCooccurrenceRules("“民警来了。”他说，“灵息还在。”", [{ ...rule1, scope: "dialogue" }]).warnings.length, 0);
    assert.equal(analyzeCooccurrenceRules("民警看着灵息，没有对白。", [{ ...rule1, scope: "dialogue" }]).warnings.length, 0);
    const advRes = analyzeCooccurrenceRules("民警站在门口，空气里有灵息。", [{ ...rule1, severity: "advisory" }]);
    assert.equal(advRes.warnings.length, 0);
    assert.equal(advRes.advisories.length, 1);

    // 3. Preserve unknown fields & CLI --list / --add (replace same ID) / --remove / error codes
    const stateObj = parseYaml(await readFile(statePath, "utf8"));
    stateObj.customMetaNote = "keep-me";
    await writeFile(statePath, stringifyYaml(stateObj), "utf8");

    const listEmpty = runCli(["style-rules", novelDir, "--list"]);
    assert.equal(listEmpty.status, 0);
    assert.deepEqual(listEmpty.json.rules, []);

    const badRulePath = path.join(tmp, "bad-rule.json");
    await writeFile(badRulePath, JSON.stringify({ id: "BAD_ID", severity: "warning", scope: "paragraph", groupA: ["a"], groupB: ["b"] }), "utf8");
    const badAdd = runCli(["style-rules", novelDir, "--add", badRulePath]);
    assert.notEqual(badAdd.status, 0);
    assert.equal(badAdd.json.code, "CUSTOM_STYLE_RULES_INVALID");

    const rulePath = path.join(tmp, "rule.yaml");
    await writeFile(rulePath, stringifyYaml(rule1), "utf8");
    const added = runCli(["style-rules", novelDir, "--add", rulePath]);
    assert.equal(added.status, 0);
    assert.equal(added.json.replaced, false);

    // Replace same ID atomically
    const rule1Updated = { ...rule1, name: "表里术语隔离" };
    await writeFile(rulePath, stringifyYaml(rule1Updated), "utf8");
    const replaced = runCli(["style-rules", novelDir, "--add", rulePath]);
    assert.equal(replaced.status, 0);
    assert.equal(replaced.json.replaced, true);

    const listed = runCli(["style-rules", novelDir, "--list"]);
    assert.equal(listed.json.rules.length, 1);
    assert.equal(listed.json.rules[0].name, "表里术语隔离");
    assert.equal(parseYaml(await readFile(statePath, "utf8")).customMetaNote, "keep-me");

    const missingRemove = runCli(["style-rules", novelDir, "--remove", "does-not-exist"]);
    assert.notEqual(missingRemove.status, 0);
    assert.equal(missingRemove.json.code, "STYLE_RULE_NOT_FOUND");

    // 4. warning blocks precheck, commit-chapter, and audit-upload
    assert.equal(runCli(["sync-hashes", novelDir, "--confirm-plan"]).status, 0);
    assert.equal(runCli(["auto-volume", "start", novelDir, "--volume", "1", "--confirm"]).status, 0);

    const violateLead = "民警站在旧仓门口核对单据，林辰发觉空气里有灵息在门缝外游走。";
    const violateDraft = path.join(tmp, "violate.md");
    const violateCritic = path.join(tmp, "violate-critic.json");
    await writeFile(violateDraft, cleanChapterText(violateLead, "违禁"), "utf8");
    await writeFile(violateCritic, credentialCritic(violateLead.slice(0, 12), 58, "hook"), "utf8");

    const preBlocked = runCli(["auto-volume", "precheck", novelDir, "--draft", violateDraft]);
    assert.equal(preBlocked.status, 0);
    assert.equal(preBlocked.json.passed, false);
    assert.ok(preBlocked.json.style.warnings.some((w) => w.includes("表里术语隔离")));
    assert.ok(preBlocked.json.repairInstructions.some((r) => r.ruleId === "world-isolation"));

    const commitBlocked = runCli(["commit-chapter", novelDir, "--chapter", "1", "--text", violateDraft, "--critic", violateCritic, "--title", "夜雨暗账"]);
    assert.equal(commitBlocked.status, 2);
    assert.equal(commitBlocked.json.code, "CHAPTER_STYLE_REJECTED");

    // audit-upload also catches warning rule on upload tree
    const uploadVolDir = path.join(novelDir, "05_番茄上传版/第1卷 旧仓风起");
    await mkdir(uploadVolDir, { recursive: true });
    await writeFile(path.join(uploadVolDir, "第001章_夜雨暗账.txt"), `第1章 夜雨暗账\n\n${cleanChapterText(violateLead, "上传")}\n`, "utf8");
    const auditBlocked = runCli(["audit-upload", novelDir]);
    assert.equal(auditBlocked.status, 0);
    assert.equal(auditBlocked.json.passed, false);
    assert.ok(auditBlocked.json.issues.some((i) => i.code === "STYLE_WARNING" && i.message.includes("表里术语隔离")));

    // 5. advisory does NOT block precheck or submit, and rules persist across commit-chapter state rewrite
    const advisoryRule = { ...rule1Updated, severity: "advisory" };
    await writeFile(rulePath, stringifyYaml(advisoryRule), "utf8");
    assert.equal(runCli(["style-rules", novelDir, "--add", rulePath]).status, 0);

    const preAdvisory = runCli(["auto-volume", "precheck", novelDir, "--draft", violateDraft]);
    assert.equal(preAdvisory.status, 0);
    assert.equal(preAdvisory.json.passed, true);
    assert.ok(preAdvisory.json.style.advisories.some((a) => a.includes("表里术语隔离")));
    assert.ok(preAdvisory.json.repairInstructions.some((r) => r.ruleId === "world-isolation"));

    const submitted = runCli(["auto-volume", "submit", novelDir, "--draft", violateDraft, "--critic", violateCritic, "--short-title", "夜雨暗账"]);
    assert.equal(submitted.status, 0);
    const stateAfterCommit = parseYaml(await readFile(statePath, "utf8"));
    assert.deepEqual(stateAfterCommit.customStyleRules.cooccurrenceRules[0], advisoryRule);
    assert.equal(stateAfterCommit.customMetaNote, "keep-me");

    // 6. Remove rule leaves empty list; corrupt rule in novel-state.yaml returns CUSTOM_STYLE_RULES_INVALID
    assert.equal(runCli(["style-rules", novelDir, "--remove", rule1.id]).status, 0);
    assert.deepEqual(parseYaml(await readFile(statePath, "utf8")).customStyleRules.cooccurrenceRules, []);
    const corruptState = parseYaml(await readFile(statePath, "utf8"));
    corruptState.customStyleRules = { cooccurrenceRules: [{ id: "bad", severity: "fatal", scope: "paragraph", groupA: ["a"], groupB: ["b"] }] };
    await writeFile(statePath, stringifyYaml(corruptState), "utf8");
    const corruptCheck = runCli(["check-style", violateDraft, "--novel", novelDir]);
    assert.notEqual(corruptCheck.status, 0);
    assert.equal(corruptCheck.json.code, "CUSTOM_STYLE_RULES_INVALID");
  });
});

test("ledger diagnostics dedupe only current identical state, preserve rollbacks, and emit CRITIC_BLOAT", async () => {
  const ledger = {
    version: 1,
    characters: [{ id: "hero", knowledge: ["知道旧账"], items: ["铜钥匙", "旧账本"], abilities: ["核账"], relationships: ["chen: 对立"] }],
    worldRules: [{ id: "r1", rule: "三联单", exceptions: [] }],
    openThreads: [{ id: "t1", kind: "mystery", text: "暗账", status: "open", dueFrom: 1, dueTo: 5 }],
    worldFacts: [{ chapter: 2, kind: "item", subject: "钥匙", change: "归林辰" }],
    timeline: [{ chapter: 2, time: "夜", event: "入仓" }],
    continuity: [{ chapter: 2, changes: ["拿到账页"] }],
  };
  const inputDelta = {
    characterUpdates: [{ id: "hero", knowledge: ["知道旧账"], items: ["铜钥匙", "旧账本"], abilities: ["核账"], relationships: ["chen: 对立"] }],
    worldRules: [{ id: "r1", rule: "三联单", exceptions: [] }],
    threads: [{ id: "t1", kind: "mystery", text: "暗账", status: "open", dueFrom: 1, dueTo: 5 }],
    worldFacts: [{ kind: "item", subject: "钥匙", change: "归林辰" }],
    timelineEvents: [{ time: "夜", event: "入仓" }],
    changes: ["拿到账页"],
  };
  const inputSnapshot = JSON.stringify(inputDelta);
  const merged = mergeLedgerWithDiagnostics(ledger, 2, inputDelta);
  assert.equal(JSON.stringify(inputDelta), inputSnapshot, "must not mutate caller delta");
  assert.ok(merged.dedupedCount >= 9);
  assert.deepEqual(merged.ledger.characters[0].items, ["铜钥匙", "旧账本"]);

  // Missing continuityDelta fields default cleanly to empty arrays
  const minimal = mergeLedgerWithDiagnostics(ledger, 3, {});
  assert.equal(minimal.dedupedCount, 0);

  // State change & rollback: thread open -> resolved -> open; item removed -> re-added; worldFact A -> B -> A
  const ch3 = mergeLedgerWithDiagnostics(ledger, 3, {
    characterUpdates: [{ id: "hero", items: ["铜钥匙"] }],
    threads: [{ id: "t1", kind: "mystery", text: "暗账", status: "resolved", dueFrom: 1, dueTo: 5 }],
    worldFacts: [{ kind: "item", subject: "钥匙", change: "转交陈管事" }],
  });
  assert.deepEqual(ch3.ledger.characters[0].items, ["铜钥匙"], "item removal must not be swallowed");
  assert.equal(ch3.ledger.openThreads[0].status, "resolved");
  assert.equal(ch3.ledger.worldFacts.length, 2);

  const ch4Rollback = mergeLedgerWithDiagnostics(ch3.ledger, 4, {
    characterUpdates: [{ id: "hero", items: ["铜钥匙", "旧账本"] }],
    threads: [{ id: "t1", kind: "mystery", text: "暗账", status: "open", dueFrom: 1, dueTo: 8 }],
    worldFacts: [{ kind: "item", subject: "钥匙", change: "归林辰" }],
  });
  assert.deepEqual(ch4Rollback.ledger.characters[0].items, ["铜钥匙", "旧账本"], "re-adding item must not be swallowed");
  assert.equal(ch4Rollback.ledger.openThreads[0].status, "open", "thread rollback must be kept");
  assert.equal(ch4Rollback.ledger.openThreads[0].dueTo, 8);
  assert.equal(ch4Rollback.ledger.worldFacts.length, 3, "worldFact rollback must append");

  // End-to-end commit-chapter & auto-volume submit emit dedupedCount + non-blocking CRITIC_BLOAT
  await withTempDir(async (tmp) => {
    const novelDir = path.join(tmp, "critic-bloat");
    await seedOpeningNovel(novelDir, "milestone");
    assert.equal(runCli(["sync-hashes", novelDir, "--confirm-plan"]).status, 0);
    const lead1 = "林辰在旧仓翻出第二本暗账，账页上记着三笔对不上的进项。";
    const d1 = path.join(tmp, "d1.md");
    const c1 = path.join(tmp, "c1.json");
    await writeFile(d1, cleanChapterText(lead1, "一仓"), "utf8");
    const bloatedCritic = {
      verdict: "accepted",
      summary: "通过。".padEnd(4200, "重复说明"),
      issues: [],
      continuityDelta: {
        worldFacts: [{ kind: "item", subject: "暗账", change: "林辰拿到第二本暗账" }],
      },
      newCharacterProfiles: [],
      actualTension: { tension: 58, emotion: { kind: "pressure", intensity: 3 }, function: "hook", evidence: [lead1.slice(0, 12)], confidence: 0.9 },
    };
    await writeFile(c1, JSON.stringify(bloatedCritic), "utf8");
    const committed = runCli(["commit-chapter", novelDir, "--chapter", "1", "--text", d1, "--critic", c1, "--title", "夜雨暗账"]);
    assert.equal(committed.status, 0);
    assert.equal(committed.json.dedupedCount, 0);
    assert.equal(committed.json.criticBloatWarning?.code, "CRITIC_BLOAT");
  });
});

test("delta context omits static layers only with a matching baseline and next resets it on resume or review", async () => {
  await withTempDir(async (tmp) => {
    const novelDir = path.join(tmp, "delta-context");
    await seedOpeningNovel(novelDir, "milestone");
    assert.equal(runCli(["sync-hashes", novelDir, "--confirm-plan"]).status, 0);
    assert.equal(runCli(["auto-volume", "start", novelDir, "--volume", "1", "--confirm", "--review-every", "2"]).status, 0);

    // 1. First call with --delta has NO_BASELINE fallback, writes digest, and status exposes baseline
    const noBaseline = runCli(["auto-volume", "next", novelDir, "--with-context", "--delta"]);
    assert.equal(noBaseline.status, 0);
    assert.equal(noBaseline.json.context.staticLayersOmitted, false);
    assert.equal(noBaseline.json.context.deltaFallbackReason, "NO_BASELINE");
    const runPath = path.join(novelDir, ".ani-novel/autorun/volume-001.yaml");
    let runState = parseYaml(await readFile(runPath, "utf8"));
    assert.equal(runState.lastContextStaticDigest, noBaseline.json.context.staticDigest);

    const statusWithBaseline = runCli(["auto-volume", "status", novelDir]);
    assert.equal(statusWithBaseline.status, 0);
    assert.equal(statusWithBaseline.json.run.lastContextStaticDigest, noBaseline.json.context.staticDigest);
    assert.equal(statusWithBaseline.json.run.contextBaseline.hasBaseline, true);

    // Author selection is dynamic. A matching baseline must neither hide it nor retain it after withdrawal.
    const memeCli = path.resolve(__dirname, "../scripts/meme_cli.mjs");
    const invokeMeme = (...args) => JSON.parse(execFileSync(process.execPath, [memeCli, ...args], { encoding: "utf8" }));
    const input = path.join(tmp, "meme-input.json");
    await writeFile(input, JSON.stringify({ items: [{ title: "闹了乌龙", platform: "douyin", url: "https://www.douyin.com/video/1", observedAt: new Date().toISOString() }] }));
    const { cards } = invokeMeme("scan", novelDir, "--from-file", input);
    const hint = "让管事把口信听岔，误将账本送回原处";
    const choice = [novelDir, "--chapter", "1", "--id", cards[0].id, "--confirm"];
    invokeMeme("pick", ...choice, "--adapt", hint);
    const nextWriter = () => runCli(["auto-volume", "next", novelDir, "--with-context", "--delta"]).json.context;
    const withHint = nextWriter();
    assert.equal(withHint.staticLayersOmitted, true);
    assert.equal(withHint.layers.memeHint, hint);
    invokeMeme("clear", ...choice);
    assert.equal(nextWriter().layers.memeHint, undefined);

    // 2. --full takes precedence over --delta
    const fullWins = runCli(["assemble-context", novelDir, "--delta", "--full", "--delta-baseline", noBaseline.json.context.staticDigest]);
    assert.equal(fullWins.status, 0);
    assert.equal(fullWins.json.staticLayersOmitted, undefined);
    assert.ok(fullWins.json.layers.globalDesign.blueprint);

    // 3. Matching baseline omits static layers
    const matched = runCli(["assemble-context", novelDir, "--delta", "--delta-baseline", noBaseline.json.context.staticDigest]);
    assert.equal(matched.json.staticLayersOmitted, true);
    assert.equal(matched.json.layers.globalDesign.staticLayersOmitted, true);
    assert.deepEqual(matched.json.layers.ledger.worldRules, []);
    assert.deepEqual(matched.json.layers.ledger.decisions, []);

    // 4. pause + resume clears lastContextStaticDigest so next --delta falls back to NO_BASELINE
    assert.equal(runCli(["auto-volume", "pause", novelDir]).status, 0);
    assert.equal(runCli(["auto-volume", "resume", novelDir]).status, 0);
    runState = parseYaml(await readFile(runPath, "utf8"));
    assert.equal(runState.lastContextStaticDigest, null);
    assert.equal(runCli(["auto-volume", "status", novelDir]).json.run.contextBaseline.hasBaseline, false);
    const afterResume = runCli(["auto-volume", "next", novelDir, "--with-context", "--delta"]);
    assert.equal(afterResume.json.context.deltaFallbackReason, "NO_BASELINE");

    // 5. Static blueprint change triggers STATIC_CHANGED fallback
    const planPath = path.join(novelDir, "book/blueprint.md");
    await writeFile(planPath, `${await readFile(planPath, "utf8")}\n静态设定补充。\n`, "utf8");
    const changed = runCli(["assemble-context", novelDir, "--delta", "--delta-baseline", noBaseline.json.context.staticDigest]);
    assert.equal(changed.json.deltaFallbackReason, "STATIC_CHANGED");
    assert.notEqual(changed.json.staticDigest, noBaseline.json.context.staticDigest);

    // 6. Regular next --with-context writes baseline, ch2 --delta omits static layers, passing review clears baseline
    const report = path.join(tmp, "pass.json");
    const d1 = path.join(tmp, "d1.md");
    const d2 = path.join(tmp, "d2.md");
    const c1 = path.join(tmp, "c1.json");
    const c2 = path.join(tmp, "c2.json");
    const infos = [{ title: "夜雨暗账", lead: "林辰在旧仓翻出第二本暗账，账页上记着三笔对不上的进项。", tag: "一仓" }, { title: "港口封锁", lead: "天刚亮，林辰赶去港口，发现稽查已经封了码头。", tag: "二仓" }];
    for (const [i, info] of infos.entries()) {
      const d = i ? d2 : d1;
      const c = i ? c2 : c1;
      await writeFile(d, cleanChapterText(info.lead, info.tag), "utf8");
      await writeFile(c, credentialCritic(info.lead.slice(0, 12), 58 + i * 8, i ? "escalation" : "hook"), "utf8");
      const n = runCli(["auto-volume", "next", novelDir, "--with-context", ...(i ? ["--delta"] : [])]);
      assert.equal(n.status, 0);
      if (i) assert.equal(n.json.context.staticLayersOmitted, true);
      assert.equal(runCli(["auto-volume", "submit", novelDir, "--draft", d, "--critic", c, "--short-title", info.title]).status, 0);
    }
    runState = parseYaml(await readFile(runPath, "utf8"));
    assert.ok(runState.lastContextStaticDigest);
    await writeFile(report, JSON.stringify({ findings: [] }), "utf8");
    const review = runCli(["auto-volume", "review", novelDir, "--scope", "batch", "--from", "1", "--to", "2", "--report", report]);
    assert.equal(review.status, 0);
    runState = parseYaml(await readFile(runPath, "utf8"));
    assert.equal(runState.lastContextStaticDigest, null);
  });
});

test("structural review findings block while local and Chinese category findings autofix", async () => {
  await withTempDir(async (tmp) => {
    const novelDir = path.join(tmp, "review-scope");
    await seedOpeningNovel(novelDir, "milestone");
    assert.equal(runCli(["sync-hashes", novelDir, "--confirm-plan"]).status, 0);
    assert.equal(runCli(["auto-volume", "start", novelDir, "--volume", "1", "--confirm", "--review-every", "2", "--max-review-fix", "3"]).status, 0);
    for (const [i, info] of [{ title: "夜雨暗账", lead: "林辰在旧仓翻出第二本暗账，账页上记着三笔对不上的进项。", tag: "一仓" }, { title: "港口封锁", lead: "天刚亮，林辰赶去港口，发现稽查已经封了码头。", tag: "二仓" }].entries()) {
      const draft = path.join(tmp, `chapter-${i}.md`);
      const critic = path.join(tmp, `critic-${i}.json`);
      await writeFile(draft, cleanChapterText(info.lead, info.tag), "utf8");
      await writeFile(critic, credentialCritic(info.lead.slice(0, 12), 60 + i * 6, i ? "escalation" : "hook"), "utf8");
      assert.equal(runCli(["auto-volume", "submit", novelDir, "--draft", draft, "--critic", critic, "--short-title", info.title]).status, 0);
    }
    const chapterPath = "chapters/chapter-001.md";
    const content = await readFile(path.join(novelDir, chapterPath), "utf8");
    const excerpt = content.split(/\r?\n/).find((line) => line.includes("林辰在旧仓"));
    const statePath = path.join(novelDir, ".ani-novel/autorun/volume-001.yaml");

    // 1. Chinese local categories ("称谓", "时间线") + explicit fixScope: "local" autofix into fix_review
    const localReport = path.join(tmp, "local.json");
    await writeFile(localReport, JSON.stringify({
      findings: [
        { path: chapterPath, excerpt, severity: "high", category: "称谓", explanation: "称呼前后不一致" },
        { path: chapterPath, excerpt, severity: "critical", category: "时间线", explanation: "日期差一天" },
        { path: chapterPath, excerpt, severity: "high", category: "replan", fixScope: "local", explanation: "显式声明为局部微修" },
      ],
    }), "utf8");
    const localRes = runCli(["auto-volume", "review", novelDir, "--scope", "batch", "--from", "1", "--to", "2", "--report", localReport]);
    assert.equal(localRes.status, 0);
    assert.equal(localRes.json.action, "fix_review");
    assert.equal(localRes.json.localFindings.length, 3);
    assert.equal(localRes.json.structuralFindings.length, 0);

    // 2. Chinese structural category ("核心CP") blocks immediately
    const zhStructuralReport = path.join(tmp, "zh-structural.json");
    await writeFile(zhStructuralReport, JSON.stringify({
      findings: [{ path: chapterPath, excerpt, severity: "high", category: "核心CP", explanation: "感情线反转需作者拍板" }],
    }), "utf8");
    const zhBlocked = runCli(["auto-volume", "review", novelDir, "--scope", "batch", "--from", "1", "--to", "2", "--report", zhStructuralReport]);
    assert.equal(zhBlocked.status, 0);
    assert.equal(zhBlocked.json.action, "blocked");
    assert.equal(zhBlocked.json.pausedReason, "REVIEW_STRUCTURAL_BLOCKED");
    assert.equal(zhBlocked.json.structuralFindings.length, 1);

    // 3. Explicit fixScope: "structural" overrides local category
    const explicitStructReport = path.join(tmp, "explicit-structural.json");
    await writeFile(explicitStructReport, JSON.stringify({
      findings: [{ path: chapterPath, excerpt, severity: "high", category: "continuity", fixScope: "structural", explanation: "需改大纲" }],
    }), "utf8");
    const expBlocked = runCli(["auto-volume", "review", novelDir, "--scope", "batch", "--from", "1", "--to", "2", "--report", explicitStructReport]);
    assert.equal(expBlocked.json.pausedReason, "REVIEW_STRUCTURAL_BLOCKED");
    assert.equal(expBlocked.json.structuralFindings.length, 1);

    // 4. critical with unknown category conservatively blocks as structural & persists structuralFindings in run YAML
    const report = path.join(tmp, "structural.json");
    await writeFile(report, JSON.stringify({ findings: [{ path: chapterPath, excerpt, severity: "critical", category: "未知类别", explanation: "需要作者判断" }] }), "utf8");
    const blocked = runCli(["auto-volume", "review", novelDir, "--scope", "batch", "--from", "1", "--to", "2", "--report", report]);
    assert.equal(blocked.json.pausedReason, "REVIEW_STRUCTURAL_BLOCKED");
    assert.equal(blocked.json.structuralFindings.length, 1);
    const savedRun = parseYaml(await readFile(statePath, "utf8"));
    assert.equal(savedRun.pausedReason, "REVIEW_STRUCTURAL_BLOCKED");
    assert.equal(savedRun.lastReview.structuralFindings.length, 1);
    assert.equal(savedRun.reviews.at(-1).structuralFindings.length, 1);
    const resumed = runCli(["auto-volume", "resume", novelDir]);
    assert.equal(resumed.json.code, "AUTO_VOLUME_NOT_RESUMABLE");
  });
});

test("build preflight protects old output on injected overflow, missing sources and linked destinations", async () => {
  await withTempDir(async (tmp) => {
    const root = await copyBuildSources(tmp);
    const previous = path.join(root, "skills/ani-novel-writer/SKILL.md");
    await mkdir(path.dirname(previous), { recursive: true });
    await writeFile(previous, "keep");
    const last = path.join(root, "templates/skills/ani-novel-publish/SKILL.md");
    const original = await readFile(last, "utf8");
    await writeFile(last, "文".repeat(2700) + "<!-- INCLUDE:handoff-footer -->");
    await assert.rejects(buildModularSkills(root), /超出字数上限/);
    await writeFile(last, "无占位符");
    await assert.rejects(buildModularSkills(root), /仅可包含一次/);
    await writeFile(last, original + "<!-- INCLUDE:handoff-footer -->");
    await assert.rejects(buildModularSkills(root), /仅可包含一次/);
    await writeFile(last, original);
    const ref = path.join(root, "references/14-fanqie-publisher-bridge.md");
    const backup = await readFile(ref);
    await rm(ref);
    await assert.rejects(buildModularSkills(root), { code: "ENOENT" });
    assert.equal(await readFile(previous, "utf8"), "keep");
    assert.deepEqual(await readdir(path.join(root, "skills")), ["ani-novel-writer"]);
    await writeFile(ref, backup);
    const foreign = path.join(tmp, "external");
    await mkdir(foreign);
    await writeFile(path.join(foreign, "keep"), "untouched");
    const linked = path.join(root, "skills/ani-novel-auto");
    await symlink(foreign, linked, "junction");
    await assert.rejects(buildModularSkills(root), /目录链接/);
    assert.equal(await readFile(previous, "utf8"), "keep");
    assert.deepEqual(await readdir(foreign), ["keep"]);
  });
});
