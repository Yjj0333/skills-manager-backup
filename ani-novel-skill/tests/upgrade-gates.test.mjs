import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { chapterDialogueModeResolver, CONTEXT_BUDGET_DEFAULTS, parseDialogueModeOverride } from "../scripts/lib/novel-store.mjs";
import {
  DIALOGUE_CONFLICT_INSULTS,
  DIALOGUE_RHYTHM,
  DIALOGUE_INSULT_BUDGET,
  STRICT_SENSITIVE_WORDS,
} from "../scripts/lib/platform-rules.mjs";
import {
  ORIGINAL_TWELVE_PRESET,
  RULE_CARDS,
  STYLE_RULE_CARD_IDS,
  WRITING_RULE_CARD_IDS,
  getEnabledRuleCards,
  parseRuleCardIdList,
  resolveRuleCardPreset,
} from "../scripts/lib/rule-cards.mjs";
import { analyzeChapterTitle, analyzeDialogueRhythm, analyzeProseStyle } from "../scripts/lib/prose-style.mjs";
import { buildPromptContract, PROMPT_CONTRACT_VERSION } from "../scripts/lib/prompt-contracts.mjs";

function fillerParagraphs(count = 34) {
  return Array.from({ length: count }, (_, index) => (
    `记录${index + 1}，灯影落在纸页边角，旧钥匙压住账册，门外脚步停在台阶下。`
  ));
}

function style(text, options = {}) {
  return analyzeProseStyle(text, 3, [], { title: "夜雨账本", ...options });
}

function bodyWithDialogue(lines) {
  return [...lines, ...fillerParagraphs()].join("\n\n");
}

test("dialogue rhythm filters inline labels and gates ordinary, solo, and workplace chapters", () => {
  const inline = analyzeDialogueRhythm(["她提到“白月光”三个字，随后合上账册。"]);
  assert.equal(inline.dialogueParagraphCount, 0);

  const ordinary = style(bodyWithDialogue(Array.from({ length: 18 }, (_, i) => `“先看第${i + 1}页账本。”`)));
  assert.equal(ordinary.dialogueTurns, 9);
  assert.ok(ordinary.warnings.some((message) => message.includes("普通题材对话轮数")));

  const solo = style(bodyWithDialogue(Array.from({ length: 8 }, (_, i) => `“我先把第${i + 1}处证据记下来。”`)), { dialogueMode: "solo" });
  assert.equal(solo.dialogueTurns, 4);
  assert.equal(solo.warnings.some((message) => message.includes("对话轮数")), false);

  const workplace = style(bodyWithDialogue(Array.from({ length: 22 }, (_, i) => `“会议第${i + 1}项先按这份回执执行。”`)), { workplace: true });
  assert.equal(workplace.dialogueTurns, 11);
  assert.ok(workplace.warnings.some((message) => message.includes("职场类对话轮数")));
});

test("chapter dialogue mode follows each chapter card and persists explicit normal overrides", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "ani-dialogue-mode-"));
  try {
    const volumeDir = path.join(dir, "volumes");
    await mkdir(volumeDir, { recursive: true });
    await writeFile(path.join(volumeDir, "volume-001.md"), "## 第1章 独处\ndialogueMode: solo\n一段独处章节卡。\n\n## 第2章 对手登场\ndialogueMode: normal\n一段有对手戏的章节卡。\n", "utf8");
    const state = { currentVolume: 1, scope: "long" };
    const layout = { volumePlanRel: () => "volumes/volume-001.md", blueprintRel: "book/blueprint.md" };
    const resolve = chapterDialogueModeResolver(dir, state, layout);
    assert.equal(await resolve(1), "solo");
    assert.equal(await resolve(2), "normal");
    state.chapterDialogueModes = { 1: "normal" };
    assert.equal(await resolve(1), "normal");
    assert.equal(parseDialogueModeOverride("solo"), "solo");
    assert.equal(parseDialogueModeOverride(undefined), undefined);
    assert.throws(() => parseDialogueModeOverride("other"), /仅支持 normal 或 solo/u);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("bare dialogue and long speech thresholds produce advisory versus blocking warnings", () => {
  const fourBare = style(bodyWithDialogue(["“第一句交给我。”", "“账本在这里。”", "“你先别动。”", "“门外有人。”"]));
  assert.equal(fourBare.maxConsecutiveBareDialogue, 4);
  assert.ok(fourBare.advisories.some((message) => message.includes("连续裸对白 4 段")));
  assert.equal(fourBare.warnings.some((message) => message.includes("连续裸对白 4 段")), false);

  const fiveBare = style(bodyWithDialogue(["“第一句交给我。”", "“账本在这里。”", "“你先别动。”", "“门外有人。”", "“我已经看见了。”"]));
  assert.equal(fiveBare.maxConsecutiveBareDialogue, 5);
  assert.ok(fiveBare.warnings.some((message) => message.includes("连续裸对白 5 段")));

  const longSpeech = `“${"这段发言必须拆开并让对方即时回应，不能让一个人连续念完所有解释和判断。".repeat(8)}”\n\n${fillerParagraphs().join("\n\n")}`;
  const long = style(longSpeech);
  assert.ok(long.longSpeechCount >= 1);
  assert.ok(long.warnings.some((message) => message.includes("单人发言")));
});

test("same-paragraph dialogue blocks crowded exchanges and advises on long ambiguous exchanges", () => {
  assert.equal(DIALOGUE_RHYTHM.maxSameParagraphSpeechesHard, 3);
  assert.equal(DIALOGUE_RHYTHM.sameParagraphMiddleNarrationAdvisoryChars, 20);
  const adjacent = analyzeDialogueRhythm("“往后退。”“凭什么？”");
  assert.equal(adjacent.sameParagraphDialogue.hardViolationCount, 1);
  const crowded = analyzeDialogueRhythm("“我不同意。”“等我说完。”“现在轮到我。”");
  assert.equal(crowded.sameParagraphDialogue.hardViolationCount, 1);
  assert.ok(crowded.sameParagraphDialogue.hardViolations[0].reasons.some((reason) => reason.includes("3 组")));
  const crowdedStyle = style(bodyWithDialogue(["“我不同意。”“等我说完。”“现在轮到我。”"]));
  assert.ok(crowdedStyle.warnings.some((message) => message.includes("同段多对话违规")));
  assert.ok(crowdedStyle.repairInstructions.some((item) => item.severity === "high" && item.rule.includes("同段多对话") && item.quote.includes("现在轮到我")));
  const turnSignal = analyzeDialogueRhythm("“我不同意。”对方反问：“那你要怎么办？”");
  assert.equal(turnSignal.sameParagraphDialogue.hardViolationCount, 1);
  assert.ok(turnSignal.sameParagraphDialogue.hardViolations[0].reasons.some((reason) => reason.includes("换人")));
  const longMiddle = analyzeDialogueRhythm("“我不同意。”她垂眼看着摊开的账本，指腹沿着密密的墨迹慢慢划过，纸页边缘被压出一道浅浅的折痕，随后才把视线转向门口。“那我来解释。”");
  assert.equal(longMiddle.sameParagraphDialogue.hardViolationCount, 0);
  assert.equal(longMiddle.sameParagraphDialogue.advisoryCount, 1);
  const sameSpeakerAside = analyzeDialogueRhythm("“别急，”她把账本推过去，“这页还没算完。”");
  assert.equal(sameSpeakerAside.sameParagraphDialogue.hardViolationCount, 0);
  assert.equal(sameSpeakerAside.sameParagraphDialogue.advisoryCount, 0);
  const violations = style(bodyWithDialogue(["“往后退。”“凭什么？”"]));
  assert.ok(violations.warnings.some((message) => message.includes("同段多对话违规")));
  assert.ok(violations.repairInstructions.some((item) => item.severity === "high" && item.rule.includes("同段多对话") && item.quote.includes("往后退")));
  assert.equal(violations.repairInstructions.filter((item) => item.rule.includes("同段多对话")).length, 1);
  const signalResult = style(bodyWithDialogue(["“我不同意。”对方反问：“那你要怎么办？”"]));
  assert.ok(signalResult.warnings.some((message) => message.includes("同段多对话违规")));
  assert.ok(signalResult.repairInstructions.some((item) => item.severity === "high" && item.rule.includes("同段多对话")));
  const advisoryResult = style(bodyWithDialogue(["“我不同意。”她垂眼看着摊开的账本，指腹沿着密密的墨迹慢慢划过，纸页边缘被压出一道浅浅的折痕，随后才把视线转向门口。“那我来解释。”"]));
  assert.equal(advisoryResult.warnings.some((message) => message.includes("同段多对话违规")), false);
  assert.ok(advisoryResult.advisories.some((message) => message.includes("中间叙述较长")));
  assert.ok(advisoryResult.repairInstructions.some((item) => item.severity === "medium" && item.rule.includes("同段完整发言")));
  const asideResult = style(bodyWithDialogue(["“别急，”她把账本推过去，“这页还没算完。”"]));
  assert.equal(asideResult.warnings.some((message) => message.includes("同段多对话违规")), false);
  assert.equal(asideResult.advisories.some((message) => message.includes("同段")), false);
  assert.equal(asideResult.repairInstructions.some((item) => item.rule.includes("同段多对话") || item.rule.includes("同段完整发言")), false);
});

test("workplace short same-speaker action dialogue is exempt from short narration advisory", () => {
  const paragraph = "她摇头：“先看这个。”";
  assert.ok(paragraph.length < 15);
  assert.ok("先看这个。".length / paragraph.length < 0.6);
  const text = bodyWithDialogue([paragraph]);
  const result = style(text, { workplace: true });
  assert.ok(result.dialogueRhythm.dialogueParagraphs.length > 0);
  assert.equal(result.advisories.some((message) => message.includes("不足 15 字的纯叙述段")), false);
  assert.equal(result.repairInstructions.some((item) => item.rule.includes("叙述段偏短")), false);
  assert.ok(style("她放下文件。", { workplace: true }).advisories.some((message) => message.includes("不足 15 字的纯叙述段")));
  assert.equal(style("她".repeat(45), { workplace: true }).overTargetParagraphCount, 0);
  const threeMid = style(["她".repeat(55), "他".repeat(68), "风".repeat(75)].join("\n\n"));
  assert.equal(threeMid.overTargetParagraphCount, 3);
  assert.equal(threeMid.longParagraphCount, 0);
  assert.equal(threeMid.overTargetParagraphOverLimit, 0);
  assert.equal(threeMid.passed, true);
  const fourMid = style(["她".repeat(55), "他".repeat(62), "风".repeat(70), "门".repeat(75)].join("\n\n"));
  assert.equal(fourMid.overTargetParagraphCount, 4);
  assert.equal(fourMid.longParagraphCount, 0);
  assert.equal(fourMid.overTargetParagraphOverLimit, 1);
  assert.equal(fourMid.passed, false);
  assert.ok(fourMid.warnings.some((message) => message.includes("超过每章最多 3 处")));
  const long = style("她".repeat(76));
  assert.equal(long.longParagraphCount, 1);
  assert.equal(long.passed, false);
  assert.ok(long.warnings.some((message) => message.includes("超过 75 字")));
});

test("rule-card prompt and reference descriptions stay aligned", async () => {
  const document = await readFile(path.resolve("references/13-rule-card-presets.md"), "utf8");
  assert.equal(RULE_CARDS.length, 27);
  assert.equal(ORIGINAL_TWELVE_PRESET.length, 12);
  assert.equal(STYLE_RULE_CARD_IDS.length, 12);
  for (const id of STYLE_RULE_CARD_IDS) {
    const card = RULE_CARDS.find((item) => item.id === id);
    assert.equal(card.group, "文风卡");
    assert.equal(card.defaultOn, false);
  }
  for (const id of ["mobile-short-paragraphs", "dialogue-drives-plot", ...STYLE_RULE_CARD_IDS]) {
    const card = RULE_CARDS.find((item) => item.id === id);
    assert.ok(document.includes(card.text), id + " text missing");
    assert.ok(document.includes(card.compatNote), id + " compatNote missing");
  }
  for (let number = 1; number <= RULE_CARDS.length; number += 1) {
    const heading = number + ". **" + RULE_CARDS[number - 1].name + "**";
    assert.equal(document.split(heading).length - 1, 1);
  }
  assert.equal(resolveRuleCardPreset("original-12").length, 12);
  assert.equal(resolveRuleCardPreset("all").length, 27);
  assert.deepEqual(
    parseRuleCardIdList("regret-angst-chase,urban-absurd-comedy"),
    ["urban-absurd-comedy", "regret-angst-chase"],
  );
  const styleLayers = { ruleCards: getEnabledRuleCards({ ruleCards: { enabled: ["urban-wealth-wish"] } }) };
  const writerWithStyle = buildPromptContract({ state: {}, layers: styleLayers, role: "writer", task: "write_chapter", chapter: 1 });
  const criticWithStyle = buildPromptContract({ state: {}, layers: styleLayers, role: "critic", task: "critic", chapter: 1, draft: "## 第1章 夜雨账本\n\n她停下脚步。" });
  assert.ok(writerWithStyle.prompt.includes("都市神豪爽文风"));
  assert.ok(criticWithStyle.prompt.includes("都市神豪爽文风"));
  const source = await readFile(path.resolve("scripts/lib/rule-cards.mjs"), "utf8");
  const reference = await readFile(path.resolve("references/13-rule-card-presets.md"), "utf8");
  const cardOne = "单段最好控制在 45 字左右（手机 1–3 排），46–75 字（4–5 排）每章最多 2–3 处（硬上限 3 处），单段绝不超过 75 字（5 排）；一句完整的动作或对话单独成段；段落之间空一行；换人说话必换行；对话前后的动作描写不超过 1 句，同一人的简短动作/神态（≤1 句）可与该人对话同段；关键反转、打脸台词必须单独成段，放在段首。";
  const cardEight = "换人说话必换行，同一人简短动作/神态可与该人对话同段";
  assert.ok(source.includes(cardOne));
  assert.ok(reference.includes(cardOne));
  assert.ok(source.includes(cardEight));
  assert.ok(reference.includes(cardEight));
});

test("short 1-3 char standalone replies count as dialogue while inline quoted terms stay excluded", () => {
  const shortTurns = analyzeDialogueRhythm(["小周问老陈：“走吗？”", "“走。”", "“就这？”", "她冷声：“滚！”"]);
  assert.equal(shortTurns.dialogueParagraphCount, 4);
  assert.equal(shortTurns.dialogueTurns, 2);

  for (const nonDialogue of [
    "她提到“白月光”三个字，随后合上账册。",
    "“白月光”三个字让她顿住。",
    "她把“废物”两个字写在纸上。",
    "这叫“班味”，年轻人常挂在嘴边。",
    "账本上印着“一、二”两栏。",
    "门牌上写着：“仓库”。",
    "她写下“快跑！”。",
    "“……”",
  ]) {
    assert.equal(analyzeDialogueRhythm([nonDialogue]).dialogueParagraphCount, 0, nonDialogue);
  }

  const fiveBare = style(bodyWithDialogue(["“第一句交给我。”", "“账本在这里。”", "“走。”", "“门外有人。”", "“我已经看见了。”"]));
  assert.equal(fiveBare.maxConsecutiveBareDialogue, 5);
  assert.ok(fiveBare.warnings.some((message) => message.includes("连续裸对白 5 段")));

  for (const samePara of ["“走。”“滚！”", "林岚盯着他：“走。”“滚！”", "“走。”对方反问：“凭什么？”"]) {
    const result = style(samePara);
    assert.equal(result.sameParagraphDialogueHardCount, 1, samePara);
    assert.equal(result.passed, false, samePara);
  }

  const shortAside = style("“对，”她推过账本，“就是这样。”");
  assert.equal(shortAside.passed, true);
  assert.deepEqual(shortAside.warnings, []);
  assert.deepEqual(shortAside.advisories, []);

  const workplaceShort = style(bodyWithDialogue(["“走。”", "她问：“走？”"]), { workplace: true });
  assert.equal(workplaceShort.advisories.some((message) => message.includes("不足 15 字的纯叙述段")), false);
  const workplaceTerm = style("她把“废物”两个字写在纸上。", { workplace: true });
  assert.ok(workplaceTerm.advisories.some((message) => message.includes("不足 15 字的纯叙述段")));
});

test("writer prompt and exported prompt version include dialogue paragraph boundary rule", () => {
  const result = buildPromptContract({ state: {}, layers: {}, role: "writer", task: "write_chapter", chapter: 1 });
  assert.equal(PROMPT_CONTRACT_VERSION, "1.4.0");
  assert.ok(result.prompt.includes("对话单独成段"));
  assert.ok(result.prompt.includes("换人说话必换行"));
  assert.ok(result.prompt.includes("同一人简短动作/神态可与该人台词同段"));
  assert.ok(result.prompt.includes("一句完整的动作或对话单独成段"));
  assert.ok(result.prompt.includes("对话前后的动作描写不超过 1 句"));
  assert.ok(result.prompt.includes("段落之间空一行"));
  assert.ok(result.prompt.includes("关键反转、打脸台词必须单独成段，放在段首"));
  assert.ok(result.prompt.includes("最多 3 处"));
  assert.ok(result.prompt.includes("75 字"));
  const critic = buildPromptContract({ state: {}, layers: {}, role: "critic", task: "critic", chapter: 1, draft: "## 第1章 夜雨账本\n\n她停下脚步。" });
  assert.ok(critic.prompt.includes("是否存在换人说话未换行、不同角色台词混挤在同一段"));
  assert.ok(critic.prompt.includes("一句完整的动作或对话未单独成段"));
  assert.ok(critic.prompt.includes("46–75 字偏长段超过每章 3 处"));
});

test("same-paragraph boundaries preserve asides and enforce deterministic hard cases", () => {
  for (const paragraph of [
    "“你先往后退” “凭什么？”",
    "“往后退。”， “凭什么？”",
    "“先听我说。”她捏着笔，“证据在这里。”她翻开账本，“你自己看看。”",
    "“先听我说。”她打断道：“证据在这里。”",
  ]) {
    const result = style(paragraph);
    assert.equal(result.passed, false);
    assert.equal(result.sameParagraphDialogueHardCount, 1);
    const repairs = result.repairInstructions.filter((item) => item.rule === "同段多对话/换人未换段");
    assert.equal(repairs.length, 1);
    assert.equal(repairs[0].severity, "high");
  }
  for (const paragraph of [
    "“别急，”她推过账本，“这页还没算完。”",
    "“你先别急”她推过账本，“这页还没算完。”",
    "“先听我说。”她推过账本，“这页还没算完。”",
  ]) {
    const result = style(paragraph);
    assert.equal(result.passed, true);
    assert.deepEqual(result.warnings, []);
    assert.deepEqual(result.advisories, []);
  }
  const threshold = DIALOGUE_RHYTHM.sameParagraphMiddleNarrationAdvisoryChars;
  for (const middleChars of [threshold, threshold + 1]) {
    const result = style("“先听我说。”" + "她".repeat(middleChars) + "。“证据在这里。”");
    const expected = middleChars > threshold ? 1 : 0;
    assert.equal(result.passed, true);
    assert.equal(result.sameParagraphDialogueAdvisoryCount, expected);
    const repairs = result.repairInstructions.filter((item) => item.rule === "同段完整发言需复核换人");
    assert.equal(repairs.length, expected);
    if (repairs.length) assert.equal(repairs[0].severity, "medium");
  }
});

test("short title analysis blocks split and symmetric titles while allowing natural titles", () => {
  assert.deepEqual(analyzeChapterTitle("## 第12章 夜雨账本").warnings, []);
  assert.ok(analyzeChapterTitle("深夜密谈，真相浮出").warnings.some((message) => message.includes("分隔符")));
  assert.ok(analyzeChapterTitle("A：B").warnings.some((message) => message.includes("分隔符")));
  assert.ok(analyzeChapterTitle("一边等雨一边等人").warnings.some((message) => message.includes("对称")));
  assert.ok(analyzeChapterTitle("第一回风云初起").warnings.some((message) => message.includes("章回体")));
  assert.ok(analyzeChapterTitle("旧爱重逢新欢登门").advisories.some((message) => message.includes("四字+四字")));
  assert.deepEqual(analyzeChapterTitle("夜雨账本").warnings, []);
});

test("sensitive words are layered by context and budget", () => {
  assert.ok(STRICT_SENSITIVE_WORDS.includes("卧槽"));
  assert.ok(DIALOGUE_CONFLICT_INSULTS.includes("废物"));
  assert.equal(DIALOGUE_INSULT_BUDGET.maxPerChapterInDialogue, 2);

  const allowed = style(bodyWithDialogue(["“你这个废物。”", "“别喊我废物。”"]));
  assert.equal(allowed.dialogueConflictInsultHits, 2);
  assert.equal(allowed.warnings.some((message) => message.includes("超过每章")), false);

  const overflow = style(bodyWithDialogue(["“废物。”", "“蠢货。”", "“混蛋。”"]));
  assert.ok(overflow.warnings.some((message) => message.includes("超过每章")));

  const narration = style(bodyWithDialogue(["旁白把他写成废物。"]));
  assert.ok(narration.warnings.some((message) => message.includes("旁白叙述")));

  const quotedNarration = style(bodyWithDialogue(["她把“废物”两个字写在纸上。"]));
  assert.ok(quotedNarration.warnings.some((message) => message.includes("旁白叙述")));

  const strict = style(bodyWithDialogue(["她骂了一句卧槽。"]));
  assert.ok(strict.warnings.some((message) => message.includes("严格高敏")));
});

test("female cliché calibration and context/rule-card defaults are wired", () => {
  const weak = style(bodyWithDialogue(["她眼底有一点光，声线仍然平稳，宛如风擦过窗纸。"]));
  assert.equal(weak.strongClicheHits, 0);
  const strong = style(bodyWithDialogue(["周身气压骤降，心跳漏了一拍。"]));
  assert.ok(strong.strongClicheHits >= 2);

  assert.equal(CONTEXT_BUDGET_DEFAULTS.maxCharacters, 4);
  assert.equal(CONTEXT_BUDGET_DEFAULTS.maxCharacterChars, 3500);
  assert.deepEqual(getEnabledRuleCards({}), []);
  assert.deepEqual(resolveRuleCardPreset("core-lean"), ["mobile-short-paragraphs", "no-setting-dump", "dialogue-drives-plot"]);
  assert.equal(resolveRuleCardPreset("female-core").length, 4);
  assert.equal(resolveRuleCardPreset("female-nocp").at(-1), "no-cp-career");
});

test("init leaves ruleCards absent and legacy state without the field stays disabled", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "ani-upgrade-init-"));
  const autoDir = await mkdtemp(path.join(os.tmpdir(), "ani-upgrade-init-auto-"));
  try {
    const cli = path.resolve("scripts/novel_cli.mjs");
    const out = execFileSync(process.execPath, [cli, "init", dir, "--title", "自选规则卡测试", "--layout", "standard"], { encoding: "utf8" });
    const result = JSON.parse(out);
    assert.equal(result.state.ruleCards, undefined);
    const stateText = await readFile(path.join(dir, "novel-state.yaml"), "utf8");
    assert.equal(stateText.includes("ruleCards:"), false);
    assert.deepEqual(getEnabledRuleCards(result.state), []);
    assert.equal(result.ruleCardsPrompt.required, true);
    assert.ok(result.ruleCardsPrompt.message.includes("文风卡"));
    assert.ok(result.ruleCardsPrompt.message.includes("规则卡"));
    assert.equal(result.ruleCardsPrompt.styleCards.length, 12);
    assert.equal(result.ruleCardsPrompt.writingRuleCards.length, 15);
    assert.equal(WRITING_RULE_CARD_IDS.length, 15);

    const autoOut = execFileSync(process.execPath, [cli, "init", autoDir, "--title", "自动开篇规则卡测试", "--layout", "standard", "--mode", "autonomous_opening"], { encoding: "utf8" });
    const autoResult = JSON.parse(autoOut);
    assert.equal(autoResult.state.ruleCards, undefined);
    assert.equal(autoResult.ruleCardsPrompt.required, false);
  } finally {
    await rm(dir, { recursive: true, force: true });
    await rm(autoDir, { recursive: true, force: true });
  }
});
