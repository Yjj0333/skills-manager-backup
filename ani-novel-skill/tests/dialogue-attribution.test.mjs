import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { buildGachaPrompt, buildPromptContract, PROMPT_CONTRACT_VERSION } from "../scripts/lib/prompt-contracts.mjs";
import { analyzeProseStyle } from "../scripts/lib/prose-style.mjs";
import { applyVerifierToCritic } from "../scripts/lib/verifier.mjs";

const base = { state: {}, layers: {}, chapter: 1 };
const load = (file) => readFile(new URL("../" + file, import.meta.url), "utf8");

test("speaker cues reach ordinary, solo, workplace, short and candidate drafts without rule cards", () => {
  const prompts = [
    buildPromptContract(base),
    buildPromptContract({ ...base, state: { genre: "workplace" } }),
    buildPromptContract({ ...base, state: { scope: "short" }, task: "short_write" }),
    buildPromptContract({ ...base, layers: { chapterCard: "dialogueMode: solo" } }),
    buildGachaPrompt({ ...base, focus: "opening" }),
  ];
  for (const { prompt } of prompts) {
    assert.ok(prompt.includes("说话人清晰 ＞ 对白自然流畅 ＞ 减少专名重复 ＞ 精简提示语"));
    for (const cue of ["回忆", "转述", "三人", "短对答", "悬念"]) assert.ok(prompt.includes(cue), cue);
    assert.ok(!prompt.includes("dialogue_attribution"), "内部问题分类不应进入初稿指令");
  }
});

test("manual and automatic writing both keep attribution through polishing and re-review", async () => {
  for (const mode of ["draft", "auto"]) {
    const entry = await load("templates/skills/ani-novel-" + mode + "/SKILL.md");
    assert.ok(entry.includes("dialogue_attribution"));
    assert.ok(entry.includes("保留必要的说话人提示"));
    assert.ok(entry.includes("复验"));
  }
  const guide = await load("references/04-chapter-production-and-critique.md");
  const polish = guide.slice(guide.indexOf("### Step B2"), guide.indexOf("### Step C"));
  assert.ok(polish.includes("保留必要的说话人提示"));
  assert.ok(polish.includes("独立 Critic"));
  const reference = await load("references/12-prompt-contracts.md");
  assert.ok(reference.includes(PROMPT_CONTRACT_VERSION));
  assert.ok(reference.includes("dialogue_attribution"));
});

// Only the reviewer gets to confirm a reading. Never turn a cue into a repair by itself.
const scenes = [
  {
    scene: "双人短对答", draft: "小周问老陈：“走吗？”\n\n“走。”\n\n“带伞吗？”",
    quote: "“走。”", reason: "问答关系足以辨认老陈，末句由小周接问。",
  },
  {
    scene: "同性角色", draft: "林岚把票递给周蓉，她摇了摇头。\n\n“我不去了。”",
    quote: "她摇了摇头。", reason: "递票者和接票者都可能摇头拒绝。", fix: "按情节明确摇头的是谁，让拒绝和本人动作相连。",
  },
  {
    scene: "三人争论", draft: "林岚问小严和老吴：“谁要撤单？”\n\n“我。”\n\n“你凭什么？”",
    quote: "“我。”", reason: "两名被问者均可认领撤单。", fix: "在认领和质问处各补能辨认发言者的线索。",
  },
  {
    scene: "电话切回当下", draft: "听筒里，父亲问起钥匙。\n\n小严想起早上母亲把钥匙塞进他兜里的情形。\n\n“爸，找到了。”小严对着手机说。",
    quote: "“爸，找到了。”", reason: "称呼和通话动作已把读者带回父子通话。",
  },
  {
    scene: "嵌套转述", draft: "小严对姐姐说：“小周托我给你带句话，他说‘我明天还车’。”",
    quote: "‘我明天还车’", reason: "外层的小严转述给姐姐，内层承诺还车的是小周。",
  },
  {
    scene: "刻意隐藏身份", draft: "门外那人压低了声音：“别开灯。”\n\n小严隔着门问：“你是谁？”",
    quote: "“别开灯。”", reason: "门外的声音方位清楚，无需提前揭晓身份。",
  },
  {
    scene: "同一人继续", draft: "小周问老陈：“签字了吗？”\n\n没等老陈回答，小周又问：“章盖了吗？”",
    quote: "“章盖了吗？”", reason: "续问动作已指明两句均出自小周。",
  },
  {
    scene: "回忆中断后转述", draft: "电话里，林岚问周蓉：“你哥怎么说？”\n\n周蓉想起昨晚，哥哥正在给同事打电话。\n\n“我妈说别去了。”",
    quote: "“我妈说别去了。”", reason: "可能是回忆里的哥哥在说，也可能是周蓉在电话里回答。", fix: "给当下的回答补通话提示，或用引语明确原话主人。",
  },
];

for (const { scene, draft, quote, reason, fix } of scenes) {
  test("dialogue review handoff / " + scene, () => {
    const { warnings, advisories, dialogueAttributionHints } = analyzeProseStyle(draft);
    const preflight = { warnings, advisories, dialogueAttributionHints };
    assert.deepEqual(warnings, []);
    assert.equal(advisories.length, fix ? 1 : 0);
    const { prompt } = buildPromptContract({ ...base, role: "critic", draft, extra: { preflight } });
    assert.ok(prompt.includes(draft) && prompt.includes("dialogue_attribution"));
    assert.ok(prompt.includes("后文反推") && prompt.includes("短对答"));
    assert.ok(!prompt.includes(reason), "审稿时不可泄露人工标注");
    assert.ok(draft.includes(quote));
    const issue = { id: "I1", severity: "high", category: "dialogue_attribution", quote,
      problem: "此处发言人可能不清楚", fixDirection: "复核归属" };
    const review = { verdict: "repair", issues: [issue], continuityDelta: {}, actualTension: { tension: 50 } };
    const verification = buildPromptContract({ ...base, role: "verifier", issues: review.issues, draft });
    assert.ok(verification.prompt.includes(quote) && verification.prompt.includes("刻意匿名"));
    const { review: result } = applyVerifierToCritic(review, [
      { id: issue.id, verdict: fix ? "confirmed" : "dismissed", reason, minimalFix: fix },
    ]);
    if (!fix) {
      assert.equal(result.verdict, "accepted");
      assert.deepEqual(result.issues, []);
      return;
    }
    assert.equal(result.verdict, "repair");
    assert.equal(result.issues[0].category, "dialogue_attribution");
    assert.equal(result.issues[0].quote, quote);
    assert.equal(result.issues[0].fixDirection, fix);
    const repaired = buildPromptContract({ ...base, task: "repair", draft, repairInstructions: result.issues });
    assert.ok(repaired.prompt.includes(fix) && repaired.prompt.includes(draft));
    assert.ok(repaired.prompt.includes("只修点名的歧义"));
  });
}

test("trimming and expanding protect cues without erasing task-specific scope", () => {
  const draft = "小周对着听筒问：“她还在吗？”";
  for (const [task, scope] of [["trim", "高字数精简"], ["expand", "不得重写已有段落"]]) {
    const { prompt } = buildPromptContract({ ...base, task, draft });
    assert.ok(prompt.includes(scope) && prompt.includes(draft));
    assert.ok(prompt.includes("保留必要的说话人提示"));
  }
});

const risks = [
  {
    name: "听者动作插在两句之间", kind: "listener_action",
    before: ["顾姨说：“晚班车早停了。”", "小邓顺着她的目光看向值班室。"],
    line: "“我替你叫辆车吧。”", cue: "顾姨接着说：",
  },
  {
    name: "传音与现场说话交错", kind: "voice_channel",
    before: ["耳畔响起师叔的传音：“别回头。”", "小徒弟低头攥住了衣摆。"],
    line: "「他们就在身后。」", cue: "师叔又传音道：",
  },
  {
    name: "动物心声被人的动作隔开", kind: "voice_channel",
    before: ["她听见了白鹭的心声。", "『岸边有人。』", "船夫停下了手里的橹。"],
    line: "『我去引开他。』", cue: "白鹭的声音又在她心里响起：",
  },
  {
    name: "两人交谈时的突然插话", kind: "interjection",
    before: ["店主问：“车票卖完了？”", "售票员答：“最后一张也卖了。”"],
    line: "“那我怎么办呀！”", cue: "队尾的姑娘抢着问：",
  },
  {
    name: "不同人接连点同一个人回答", kind: "multiple_speakers",
    before: ["林叔一指门口：“阿远，你来说！”", "小关拦住他：“阿远哥，车呢？”"],
    line: '"我没开车。"', cue: "阿远摊手：",
  },
  {
    name: "同姓称谓可能指两人", kind: "ambiguous_reference", names: ["秦桥", "秦岭"],
    before: ["秦桥和秦岭都是木匠，今天一道来量窗。"],
    line: "秦师傅说：“这扇归我。”", cue: "秦桥说：",
  },
  {
    name: "同姓发言人之后用代词", kind: "ambiguous_reference", names: ["连志", "连平"],
    before: ["连志说：“我带了伞。”", "连平说：“我也带了。”"],
    line: "他补了一句：“你拿去吧。”", cue: "连平补了一句：",
  },
  {
    name: "三位发言人之后的无主回答", kind: "multiple_speakers",
    before: ["孟航说：“天黑之前要走。”", "许扬答：“我往北。”", "秦师傅问：“谁跟我往南？”"],
    line: "“我也去。”", cue: "孟航点头：",
  },
  {
    name: "插话后有逗号", kind: "interjection",
    before: ["前台问：“全员到齐了？”", "班长说：“一个不少。”"],
    line: "“等等，还有我！”", cue: "门口有人喊：",
  },
  {
    name: "代词发言承接两人动作", kind: "ambiguous_reference", names: ["苏荷", "程琳"],
    before: ["苏荷扶住程琳，两人靠着墙站稳了。"],
    line: "她问：“能走吗？”", cue: "苏荷问：",
  },
];

for (const { name, kind, before, line, cue, names = [] } of risks) {
  test("first reading / " + name, () => {
    const style = (last, ...suffix) => analyzeProseStyle(
      ["## 第3章 夜班车", ...before, last, ...suffix].join("\r\n\r\n"), 3, [], { names },
    );
    const original = style(line);
    const hints = original.dialogueAttributionHints;
    assert.equal(original.passed, true);
    assert.deepEqual(original.warnings, []);
    assert.equal(hints.length, 1);
    const [hint] = hints;
    assert.equal(hint.kind, kind);
    assert.equal(hint.paragraphIndex, before.length + 1);
    assert.equal(hint.fromParagraphIndex, 1);
    assert.ok(hint.reason && hint.quote && line.endsWith(hint.quote));
    assert.ok(original.advisories.some((msg) => msg.includes("第" + hint.paragraphIndex + "段") && msg.includes(hint.reason)));
    assert.deepEqual(style(line, "直到这时，众人才听出是门外的人在说话。").dialogueAttributionHints, hints);
    const fixed = style(cue + hint.quote);
    assert.deepEqual(fixed.dialogueAttributionHints, []);
    // These short extracts have a genuine length repair. Its word deficit changes with the cue.
    assert.deepEqual(original.repairInstructions.map((r) => r.rule), fixed.repairInstructions.map((r) => r.rule));
    assert.ok(original.repairInstructions.every((r) => r.repairTask === "expand" || r.rule === "连续裸对白预警"));
    assert.deepEqual(original.repairSummary, fixed.repairSummary);
  });
}

test("clear replies, a named interruption, an anonymous voice and quoted terms stay clear", () => {
  for (const lines of [
    ["师姐问小李：“还能走吗？”", "“能！”", "“那就走吧。”"],
    ["司机问：“转弯吗？”", "乘客说：“对。”", "“好！”"],
    ["阿勇问：“还有座吗？”", "小刘说：“有。”", "“那太好了呀！”"],
    ["阿勇说：“天要黑了。”", "小刘答：“走吧。”", "阿勇问：“带灯了？”", "“带了。”"],
    ["老师问：“你们班的班长是谁？”", "“是小吴。”"],
    ["“你们俩把这包衣服带回去。”", "“明天再来拿鞋。”"],
    ["老板问：“还有谁去？”", "小方说：“就我。”", "窗边的女孩插了句嘴。", "“等等，还有我！”"],
    ["老谭问两位邻居：“你们谁来？”", "“我来。”阿绣应声。"],
    ["门后那人说：“钥匙归你。”", "我顺着他的目光看向柜子。", "门后那人又道：“先别开锁。”"],
    ["她听见师父的传音：“找把伞。”", "她从桌上拿起画册。", "纸上印着“荷花”二字。"],
    ["师父说：“窗沿歪了。”", "弟子抬头看向窗户。", "师父继续说道。", "“垫一垫就成。”"],
  ]) assert.deepEqual(analyzeProseStyle(lines.join("\n\n")).dialogueAttributionHints, [], lines.join("/"));
});

test("overlapping aliases and non-character terms do not create extra speakers", () => {
  const text = "柳清溪在码头买了船票。\n\n她说：“明天见。”";
  for (const characterNames of [["柳清溪", "清溪", "柳清溪"], ["柳清溪"]]) {
    const style = analyzeProseStyle(text, 3, [], { names: ["柳清溪", "清溪", "码头", "船票"], characterNames });
    assert.deepEqual(style.dialogueAttributionHints, []);
  }
});
