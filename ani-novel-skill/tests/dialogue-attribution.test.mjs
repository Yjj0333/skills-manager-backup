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

// Human reading cases, not a text classifier. The tests exercise delivery of unlabelled
// excerpts to the reviewer and the handling of confirmed vs dismissed findings.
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
    const { warnings, advisories } = analyzeProseStyle(draft);
    const preflight = { warnings, advisories };
    assert.deepEqual(preflight, { warnings: [], advisories: [] }, "短片段的语义留给独立阅读判断");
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
