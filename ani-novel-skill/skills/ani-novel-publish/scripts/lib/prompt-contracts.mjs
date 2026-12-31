// Deterministic prompt contracts for ANI Writer / Critic / Verifier / Repair.
// Thresholds are sourced from platform-rules.mjs and prose-style.mjs to avoid drift with check-style.

import {
  CHAPTER_LENGTH,
  DASH_LIMIT,
  DIALOGUE_INSULT_BUDGET,
  DIALOGUE_RHYTHM,
  FANQIE_TITLE,
  FORBIDDEN_ENDING_MARKERS,
  STRICT_SENSITIVE_WORDS,
  DIALOGUE_CONFLICT_INSULTS,
  NAME_REPEAT,
  WORKPLACE_RULES,
} from "./platform-rules.mjs";
import { STRONG_CLICHES, WEAK_CLICHES } from "./prose-style.mjs";

export const PROMPT_CONTRACT_VERSION = "1.4.0";

function compact(text) {
  return String(text ?? "").replace(/\r\n/g, "\n").trim();
}

function renderJson(value) {
  return JSON.stringify(value);
}

function proseCharCount(text) {
  const raw = String(text ?? "").replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, "");
  const withoutHeading = raw.replace(/^#{1,6}\s+[^\r\n]*\r?\n?/, "");
  return withoutHeading.replace(/\s+/g, "").length;
}

function section(title, body) {
  const value = compact(body);
  return value ? `## ${title}\n${value}\n` : "";
}

function renderRuleCards(layers) {
  const cards = Array.isArray(layers?.ruleCards) ? layers.ruleCards : [];
  if (!cards.length) return "";
  const lines = cards.map((c, i) => `${i + 1}. 【${c.name}】${c.text}${c.compatNote ? `\n   兼容提示：${c.compatNote}` : ""}`);
  return `以下为作者显式启用的补充写作偏好；与 04/10 硬红线、platform-rules/prose-style 门禁、本章章节卡、作者 brief 或项目设定冲突时，一律以硬规则/章节卡/作者 brief/设定为准；互斥规则卡只有作者显式启用才生效，不要擅自叠加互斥项。\n\n${lines.join("\n")}`;
}

function buildHardRules(state) {
  const lines = [
    `- 正文字数：目标 ${CHAPTER_LENGTH.targetMin}–${CHAPTER_LENGTH.targetMax} 字，硬下限 ${CHAPTER_LENGTH.hardMin}，硬上限 ${CHAPTER_LENGTH.hardMax}；超过硬区间或低于硬下限视为未完成。`,
    `- 破折号：单章 ${DASH_LIMIT.perChapter} 处，全书累计 ≤${DASH_LIMIT.book} 处；禁止用破折号拼碎句或代替标点。`,
    `- 高敏词分层：严格脏话/低俗侮辱全文 0 处（${STRICT_SENSITIVE_WORDS.length} 个）；剧情口角词（${DIALOGUE_CONFLICT_INSULTS.slice(0, 10).join("、")} 等）只允许出现在引号对白内，每章 ≤${DIALOGUE_INSULT_BUDGET.maxPerChapterInDialogue} 处，旁白 0 处。`,
    `- 禁用句式：不是……而是 / 不是……，是 / 并非……而是，0 处。`,
    `- 高辨识度 AI 套话/模板词：0 处（如 ${STRONG_CLICHES.slice(0, 10).join("、")} 等；完整词表见 prose-style.mjs）。`,
    `- 弱模板词（${WEAK_CLICHES.join("、")}）：每千字 ≤1 处，全章保底允许 2 处；预算 = max(2, floor(字数÷1000))，只替换重复或连段堆叠，不逐词清零。`,
    "- 比喻/比拟：每千字 ≤3 处且全章至少允许 2 处；优先白描与精准动词。",

    `- 对话节奏：正文 ≥${DIALOGUE_RHYTHM.minCharCountForTurnGate} 字时，普通题材至少 ${DIALOGUE_RHYTHM.generalTurnHardMin} 轮，推荐 ${DIALOGUE_RHYTHM.generalTurnTargetMin}–${DIALOGUE_RHYTHM.generalTurnTargetMax} 轮；职场至少 ${DIALOGUE_RHYTHM.workplaceTurnHardMin} 轮且对话占比 ≥${Math.round(WORKPLACE_RULES.dialogueRatio * 100)}%；章节卡显式 dialogueMode: solo 时放宽至 ≥${DIALOGUE_RHYTHM.soloChapterTurnHardMin} 轮。禁止寒暄凑轮数；对话单独成段，换人说话必换行，不同角色台词不得混在同一段；对话前后的动作描写不超过 1 句，同一人简短动作/神态可与该人台词同段。相邻双引号真实发言之间无叙述、完整发言后出现明确换人/应答信号、同段真实发言达到 ${DIALOGUE_RHYTHM.maxSameParagraphSpeechesHard} 组均为硬阻断；两组完整发言中间叙述超过 ${DIALOGUE_RHYTHM.sameParagraphMiddleNarrationAdvisoryChars} 字且无明确换人词时提示复核，同一人以逗号收尾的插入语放行。连续裸对白建议 ≤3 段，达到 ${DIALOGUE_RHYTHM.maxConsecutiveBareDialogueHard} 段硬阻断；单人发言建议 ≤${DIALOGUE_RHYTHM.singleSpeechAdvisoryMaxChars} 字，超过 ${DIALOGUE_RHYTHM.singleSpeechHardMaxChars} 字硬阻断。`,
    `- 段落：一句完整的动作或对话单独成段；对话前后的动作描写不超过 1 句；段落之间空一行；关键反转、打脸台词必须单独成段，放在段首。常规段目标 ${WORKPLACE_RULES.paragraphTargetMin}–${WORKPLACE_RULES.paragraphTargetMax} 字（手机约 1–3 排），${WORKPLACE_RULES.paragraphTargetMax + 1}–${WORKPLACE_RULES.paragraphHardMax} 字（4–5 排）偏长段每章建议 2–3 处、硬上限最多 ${WORKPLACE_RULES.overTargetParagraphMaxPerChapter} 处，单段绝对硬上限 ${WORKPLACE_RULES.paragraphHardMax} 字（最多 5 排）（独立对白短句及含简短动作的单人对话段不受 ${WORKPLACE_RULES.paragraphTargetMin} 字下限约束，整段仍不得超过硬上限）；禁止行尾逗号/顿号/分号处硬换行，禁止无意义碎片单句分行。`,
    `- 章节名：目标 ${FANQIE_TITLE.targetMin}–${FANQIE_TITLE.targetMax} 字，硬上限 ${FANQIE_TITLE.hardMax} 字，至少 ${FANQIE_TITLE.min} 字；用单一事件、单一动作、单一意象或角色短台词，严禁长句剧透、逗号/冒号/空格切分的双半句、对称对仗与章回体结构。`,
    "- 对白归属与指代清晰（所有题材）。说话人清晰 ＞ 对白自然流畅 ＞ 减少专名重复 ＞ 精简提示语。初读到本句就能分清谁对谁说。开场点清双方，电话、语音或隔门交谈分清两端。回忆结束先接回眼前的声音或动作，换话题时若可能跟丢，及时点明谁接话。",
    "- 转述分清当前发言者、听者与原话主人。写完逐句盲读，暂时遮住后文。三人以上换人、听者动作后原人续说、第三人插话、动物心声或传音切回现场时，若会错接，把称呼、独有动作或声源放在易误读的第一句或紧前一段。同姓或代词多指时可直写姓名。",
    "- 归属明确的短对答可省标签。有意隐藏身份时保留悬念，仍要能跟住说话的是哪一方。不要为凑动作反复喝水、抬头、挑眉。",
    `- 专名复读：每千字 ≤${NAME_REPEAT.maxPer1k} 次、同段 ≤${NAME_REPEAT.maxInParagraph} 次、连续含名段落 <${NAME_REPEAT.maxConsecutiveParagraphs}；仅在指向唯一时改用代词。超限先删别处冗余称名或换清楚的称呼，保留必要的说话人提示。`,
    "- 结尾：最后两段落在实际事件钩子上，禁止哲理解读/顿悟总结拔高。",
    "- 视角与事实：严格限制视角与知情边界；只写正文已经发生的事实，不把计划、猜测、梦境当作已发生。",
    "- 连续性：不得复演上一章，不复制/近似改写上一章主体事件；上一章只作承接锚点。",
    "- 称呼与关系温度：主要角色的尊称/姓氏/名字/小名/自称及情绪距离，必须衔接上一章台账；没有剧情铺垫不得突然换称呼或跳变感情/敌意阶段。",
  ];
  if (state?.genre && /workplace|职场/i.test(state.genre)) {
    lines.push(
      `- 职场类专项：行业操作只作背景板；开篇 ${WORKPLACE_RULES.openingWindowChars} 字内抛出生活化身份落差/反差冲突；活人对话占比 ≥${Math.round(WORKPLACE_RULES.dialogueRatio * 100)}%；每章至少 1 个强情绪钩子；非全书终章禁结局标记（${FORBIDDEN_ENDING_MARKERS.join(" ")}）。`,
    );
  }
  return lines.join("\n");
}

function renderContextForWriter(layers) {
  const parts = [];
  if (layers?.brief) parts.push(section("作者本次 brief（最高优先级）", layers.brief));
  parts.push(section("当前章节卡（唯一职责来源）", layers?.chapterCard ?? "（缺失章节卡；请先回到卷规划补卡，不要凭空捏造本章职责。）"));
  if (Array.isArray(layers?.tensionWindow) && layers.tensionWindow.length) {
    parts.push(section("当前张力窗口（只作方向约束，不在正文输出分数）", layers.tensionWindow.map((p) => `- 第${p.chapter}章：tension=${p.tension ?? "未定"}，function=${p.function ?? "未定"}${p.emotion?.kind ? `，emotion=${p.emotion.kind}` : ""}`).join("\n")));
  }
  if (layers?.nextRoadmap?.chapters?.length) {
    parts.push(section("下一章只读路标（只控制章尾钩子与伏笔方向，禁止把下一章事件提前写完）", layers.nextRoadmap.text));
  }
  if (layers?.rollingMemory?.text) {
    parts.push(section("滚动前情记忆（仅已提交章节摘要；按开篇锚点 + 近期进展压缩）", layers.rollingMemory.text));
  }
  if (layers?.previousChapter?.content) {
    const prefix = layers.previousChapter.truncated ? "（仅保留上一章结尾锚点，前文已截断；不得把截断当作情节缺失）\n" : "";
    parts.push(section("上一章承接锚点（只承接，不复演）", `${prefix}${layers.previousChapter.content}`));
  }
  const design = layers?.globalDesign;
  if (design?.blueprint) {
    parts.push(section("总纲/蓝图（预算裁剪后；完整文件以磁盘为准）", design.blueprint));
  }
  if (design?.world) {
    parts.push(section("世界观与硬规则（预算裁剪后；完整文件以磁盘为准）", design.world));
  }
  if (layers?.styleSample) {
    parts.push(section(
      "样章笔风母本（最高文风优先级，但只学写法；与本书硬规则/红线冲突时以硬规则为准）",
      "只模仿下方母本的断句节奏、句长落差、分段疏密、用词颗粒度、对话语气与镜头推进感；严禁照搬母本的人名、地名、具体剧情或设定，也不要因为模仿而新增设定/人物/事件。\n\n" + layers.styleSample,
    ));
  }
  if (Array.isArray(layers?.characters) && layers.characters.length) {
    parts.push(section("本章相关人物卡（长期设计，不等于已经发生）", layers.characters.map((c) => `### ${c.name}（${c.id}）\n${compact(c.content)}`).join("\n\n")));
  }
  if (layers?.ledger) {
    const ledger = layers.ledger;
    const ledgerView = {
      decisions: ledger.decisions ?? [],
      characters: ledger.characters ?? [],
      worldRules: ledger.worldRules ?? [],
      unresolvedThreads: ledger.unresolvedThreads ?? [],
      worldFacts: ledger.worldFacts ?? [],
      timelineTail: ledger.timeline ?? [],
      continuityTail: ledger.continuity ?? [],
    };
    parts.push(section("连续性台账（稳定事实，只含已提交章节；不得把计划当已发生）", renderJson(ledgerView)));
  }
  if (Array.isArray(layers?.activeAdaptations) && layers.activeAdaptations.length) {
    parts.push(section("已批准机制迁移约束（仅生效范围）", renderJson(layers.activeAdaptations)));
  }
  if (Array.isArray(layers?.recentPreferences) && layers.recentPreferences.length) {
    parts.push(section("作者近期偏好（只作倾向参考，不覆盖硬规则与作者主权）", renderJson(layers.recentPreferences)));
  }
  const ruleCards = renderRuleCards(layers);
  if (ruleCards) parts.push(section("作者启用的写作规则卡（补充约束；冲突时硬规则优先）", ruleCards));
  if (layers?.memeHint) parts.push(section("本章可选笑点（作者已选）",
    "下方仅为创作素材。服从章节卡、时代和人物口吻，最多用一次，避免照搬流行语。读者不懂梗也要读得通，冲突就舍弃。\n" + renderJson(layers.memeHint)));
  return parts.join("\n");
}

function renderContextForCritic(layers) {
  const parts = [];
  if (layers?.brief) parts.push(section("作者本次 brief / 评价合同", layers.brief));
  parts.push(section("当前章节卡（章节职责）", layers?.chapterCard ?? "（缺失章节卡）"));
  if (Array.isArray(layers?.tensionWindow) && layers.tensionWindow.length) {
    parts.push(section("目标张力窗口", renderJson(layers.tensionWindow)));
  }
  if (layers?.nextRoadmap?.text) parts.push(section("下一章路标（只作“是否透支下一章”判断参考）", layers.nextRoadmap.text));
  if (layers?.rollingMemory?.text) parts.push(section("滚动前情记忆（已提交摘要）", layers.rollingMemory.text));
  if (layers?.previousChapter?.content) {
    parts.push(section("上一章承接锚点（检查承接与防复演）", layers.previousChapter.truncated ? `（上一章仅保留结尾锚点）\n${layers.previousChapter.content}` : layers.previousChapter.content));
  }
  if (layers?.globalDesign?.blueprint) parts.push(section("总纲/蓝图（预算裁剪后）", layers.globalDesign.blueprint));
  if (layers?.globalDesign?.world) parts.push(section("世界观与硬规则（预算裁剪后）", layers.globalDesign.world));
  if (Array.isArray(layers?.characters) && layers.characters.length) {
    parts.push(section("本章相关人物卡（核对言行/知情边界/外貌一致）", layers.characters.map((c) => `### ${c.name}（${c.id}）\n${compact(c.content)}`).join("\n\n")));
  }
  if (layers?.ledger) {
    const ledger = layers.ledger;
    parts.push(section("连续性台账（稳定事实；只以正文已发生为准）", renderJson({
      decisions: ledger.decisions ?? [],
      characters: ledger.characters ?? [],
      worldRules: ledger.worldRules ?? [],
      unresolvedThreads: ledger.unresolvedThreads ?? [],
      worldFacts: ledger.worldFacts ?? [],
      timelineTail: ledger.timeline ?? [],
      continuityTail: ledger.continuity ?? [],
    })));
  }
  if (Array.isArray(layers?.activeAdaptations) && layers.activeAdaptations.length) {
    parts.push(section("已批准机制迁移约束（仅生效范围）", renderJson(layers.activeAdaptations)));
  }
  const ruleCards = renderRuleCards(layers);
  if (ruleCards) parts.push(section("作者启用的写作规则卡（Critic 亦据此检查；冲突时硬规则/章节卡/作者 brief 优先）", ruleCards));
  return parts.join("\n");
}

function writerPrompt({ state, layers, chapter, task }) {
  const taskLabel = task === "short_write" ? "短篇章节" : "章节";
  const outputFormat = `## 输出合同（最后强调）
 - 只输出第 ${chapter} 章的完整草稿：首行 \`## 第${chapter}章 <短标题>\`（短标题 ${FANQIE_TITLE.targetMin}–${FANQIE_TITLE.targetMax} 字，硬上限 ${FANQIE_TITLE.hardMax}，禁止双半句/对称对仗），空一行后直接接纯净正文。
- 不输出 frontmatter、摘要、创作说明、节拍提纲、自检清单、字数统计、解释、英文思考过程、\`<think>\` 标签、Markdown 粗体/列表/代码围栏或 \`（本章完）\` 之类的元标记。`;
  return `# ANI Writer 提示词合同（v${PROMPT_CONTRACT_VERSION}）

## 身份与唯一任务
你是 ANI 网文工作流的 Writer。只创作《${state?.title ?? "未命名"}》第 ${chapter} 章（${taskLabel}），只执行【当前章节卡】的职责与作者 brief；写完本章即停，绝不续写下一章。

## 项目硬约束
- 书名：${state?.title ?? "未命名"}；频道/模式：见任务元数据；题材：${state?.genre ?? "未指定"}；scope：${state?.scope ?? "long"}；layout：${state?.layout ?? "standard"}。
- 作者主权：涉及主要角色死亡、核心 CP 确立/反转、结局走向等重大转折，如章节卡未明确授权，先停下来提出 2–3 个方向；不得擅自决定。计划不是事实，连续性台账只以已提交正文为准。

${buildHardRules(state)}

## 本次写作方法
1. 落笔前先在内部列出 3–5 个场景节拍（每拍：场景目标 → 遭遇阻力 → 局面变化）；节拍提纲绝不写入最终正文。
  2. 开头直接进入上一章结尾后的新行动、压力或决定；写前先在内部列出 3–5 个节拍，把核心冲突和情绪拉扯优先落到实时对话交锋上，均匀分布对话来回，不写流水账和背景说明。
  3. 展示而非告知；对白有目的、贴合身份与当下权力关系；落笔前核对最多 4 位出场角色的口吻区分、彼此当前称呼与关系阶段，删减后重读上一轮到下一次接话，确认说者与听者未变，避免连续裸对白和总结式心理结论。
4. 每章至少一项不可撤回推进：新信息、新冲突、关系变化、资源/能力变化或危机升级。
5. 只写本章；不得提前透支下一章路标，不得复演上一章，不得在正文写出“第X章/上一章/细纲/大纲/前文”等元文本字眼。

${renderContextForWriter(layers)}

${outputFormat}
`;
}

function criticPrompt({ state, layers, chapter, draft, extra = {} }) {
  const draftText = compact(draft) || "（请在此处附上待验收的完整章节草稿；若未提供草稿，不得凭空给出 accepted。）";
  const preflight = extra.preflight ? section("调用方预检结果（check-overlap / check-style；硬门禁不可由 Critic 撤销）", typeof extra.preflight === "string" ? extra.preflight : renderJson(extra.preflight)) : "";
  return `# ANI Critic 独立验收提示词合同（v${PROMPT_CONTRACT_VERSION}）

## 身份与边界
你是独立、只读、无聊天历史的 Critic。只验收，不改写、不补写、不产出正文，也不执行工具写文件。只能依据下方权威上下文、待验收草稿与调用方预检结果作出裁决。

## 放行优先（避免过度返工）
- 如果草稿没有真实影响阅读、逻辑自洽、连续性、签约/平台红线或作者本次 brief 的硬伤，直接判 \`accepted\`；不要为了显得严格而硬找毛病、扩写审美偏好。
- \`repair\` 只用于可通过保留既定事件结果的局部修订解决的问题；\`replan\` 只用于章节目标与总纲/卷计划/人物长期设计/稳定事实结构性冲突，仅改文字无法解决。
- 只列有原文证据的问题；每条 evidence 必须能在下方草稿中逐字核对。无法定位的指控不要写。
- 先对草稿逐句盲读，读到每次发言就判断谁对谁说、依据在哪。先保留初读判断，再看下文、预检提示和人物卡，不能用后文反推来消除当时的歧义。

## 待验收草稿
\`\`\`markdown
${draftText}
\`\`\`

${preflight}
${renderContextForCritic(layers)}

## 验收清单
1. 章节职责：是否完成当前章节卡的核心事件、阻力、转折/钩子；是否抢写下一章、漏掉必须职责或复演上一章。
2. 连续性：人物言行/外貌/称呼/关系/知情边界/物品与能力/时间线/伏笔是否符合人物卡与账本；是否把计划、猜测、梦境、谣言写成已发生事实。
3. 去 AI 味与阅读质感：按硬规则核查 AI 套话、禁用句式、弱模板词预算、比喻密度、段落、破折号、对话占比（如题材适用）、专名复读；不要重述整篇文档，只列违规证据与最小修法。
4. 逻辑与节奏：冲突是否具体、因果是否成立、爽点/回报是否兑现、章尾钩子是否落在真实事件上。
5. 作者本次 brief 是否被尊重；已批准机制迁移约束是否被落实且未带原文证据。
  6. 对话轮数、段落边界与拉扯质量：结合 preflight 的 dialogueTurns / maxConsecutiveBareDialogue / longSpeechCount / sameParagraphDialogue / overTargetParagraphCount / longParagraphCount，核查是否存在换人说话未换行、不同角色台词混挤在同一段、一句完整的动作或对话未单独成段、对话前后的动作描写超过 1 句、段落之间未空一行、关键反转/打脸台词未单独成段放在段首、46–75 字偏长段超过每章 3 处或单段超过 75 字；同一人简短动作/神态可与其台词同段。排查寒暄注水、长篇念经、连续裸对白、用概括代替现场交锋与角色口吻趋同。
  7. 章节名核查：长标题（>${FANQIE_TITLE.hardMax} 字）、双半句拼接、对称/排比或四字+四字工整标题，直接判 repair，并给出 2 个 ${FANQIE_TITLE.targetMin}–${FANQIE_TITLE.targetMax} 字替代短标题。
  8. 称呼与关系温度连续性：核对主要角色互称、古言尊卑自称及感情/敌意阶段是否自然衔接上一章台账。无铺垫跳变直接判 repair，并标出具体位置。
  9. 对白归属检查。核对转述原话、回忆切回、电话两端、心声或传音的来源。听者动作夹在两句之间，原人续说还是换人？多人接话或第三人插话时，同姓称呼和代词能否唯一指人？对照 dialogueAttributionHints 逐处复核，提示只定位，未提示的台词也要读。正常短对答、能辨发言方的刻意匿名放行，不能因缺少姓名或标签报错。
     确认有两种合理读法或读者会先认错人才判 repair。沿用 issues，category 填 dialogue_attribution，quote 逐字摘录最早误读处，problem 写明可能错接的双方与当时线索，fixDirection 给出最小局部修法。

## 输出合同（只输出一个 JSON 对象，不要解释或 Markdown 围栏）
字段按 references/07-file-contracts-and-schemas.md 的 Critic JSON 合同：
- \`verdict\`: "accepted" | "repair" | "replan"
- \`summary\`: 一句话验收结论
- \`issues\`: 数组；每项含唯一 \`id\`（如 "I1"、"I2"）、\`severity\`（critical/high/medium/low）、\`category\`、\`quote\`（原文短摘录）、\`problem\`、\`fixDirection\`；无问题为 []。若启用二审，Verifier 将按这些 id 逐条给出 confirmed/dismissed。
- \`continuityDelta\`: 只记录最终草稿中已经发生的事实净变化。未变化子字段可省略（缺省按空数组处理）；严禁抄写未变化的人物设定、旧物品清单和完整台账。极简 diff 示例：
  \`\`\`json
  {
    "verdict": "accepted",
    "summary": "完成本章事件，无连续性硬伤。",
    "issues": [],
    "continuityDelta": {
      "worldFacts": [{"kind": "item", "subject": "铜钥匙", "change": "交给林辰保管"}],
      "changes": ["林辰拿到铜钥匙并发现暗格"]
    },
    "actualTension": {"tension": 62, "emotion": {"kind": "pressure", "intensity": 3}, "function": "escalation", "evidence": ["原文短摘录"], "confidence": 0.9}
  }
  \`\`\`
- \`newCharacterProfiles\`: 新长期角色档案（最多 5 份；正文必须给出可引用外貌特征），无则 []
- \`actualTension\`: \`{tension: 0-100, emotion:{kind,intensity}, function, evidence:[逐字短摘录], confidence:0-1}\`

目标元数据：title=${state?.title ?? "未命名"}；scope=${state?.scope ?? "long"}；genre=${state?.genre ?? "未指定"}；chapter=${chapter}。
`;
}

function verifierPrompt({ state, layers, chapter, draft, issues, extra = {} }) {
  const issueText = issues ? compact(typeof issues === "string" ? issues : renderJson(issues)) : "（调用方未提供初审 issues；请直接输出空数组并说明无待核验项。）";
  const draftText = compact(draft) || "（请附上被审章节真实原文；没有原文无法核验。）";
  return `# ANI Verifier 二审提示词合同（v${PROMPT_CONTRACT_VERSION}）

## 身份与边界
你是独立、只读、无聊天历史的 Verifier（二审复核）。初审 Critic 已提出下方问题清单；你只对照真实原文和权威上下文逐条核验问题是否真的成立，不重写章节、不新增写作建议清单、不执行写文件。

## 核验铁律
1. 对初审清单每个 id 都必须给出 \`"confirmed"\` 或 \`"dismissed"\`：
   - 问题真实存在、会影响阅读/逻辑/连续性/平台红线或章节职责 → \`confirmed\`，并给最小修法 \`minimalFix\`（不改既定事件）；
   - 初审误读原文、忽略上下文/角色说谎/可接受悬念，或纯属吹毛求疵 → \`dismissed\`，写明 \`reason\`；
2. 不因“想显得严格”而确认问题；对已达标且证据不足的条目直接 dismissed。
3. 只输出一个 JSON 数组，覆盖初审每一个 id，不要输出 Markdown 围栏或解释；缺失条目的覆盖率不足视为复核失败。
4. 不修改正文，不改变作者已确认的设定/结局/CP/主要角色死亡安排。
5. 对 dialogue_attribution 先遮住后文，独立判断当句的说者、听者与依据，再查初审。后文揭晓不能消除当时的误读。只有机检提示、正常短对答或能辨发言方的刻意匿名应驳回。

## 待验收草稿（真实原文）
\`\`\`markdown
${draftText}
\`\`\`

## 初审问题清单
\`\`\`json
${issueText}
\`\`\`

${renderContextForCritic(layers)}
${extra.preflight ? section("调用方预检结果", typeof extra.preflight === "string" ? extra.preflight : renderJson(extra.preflight)) : ""}

## 输出合同
只输出如下 JSON 数组（不要外层对象）：
[
  {"id":"对应初审id","verdict":"confirmed"|"dismissed","reason":"核验结论，≤80字","minimalFix":"confirmed时的最小局部改法，≤100字；dismissed留空"}
]
目标：${state?.title ?? "未命名"} 第 ${chapter} 章。
`;
}

function repairPrompt({ state, layers, chapter, draft, repairInstructions, task, extra = {} }) {
  const draftText = compact(draft) || "（请附上需要处理的原文全文）";
  const rawCount = proseCharCount(draftText);
  const isExpand = task === "expand";
  const isTrim = task === "trim";
  const targetMin = CHAPTER_LENGTH.targetMin;
  const targetMax = CHAPTER_LENGTH.targetMax;
  let taskInstruction;
  if (isExpand) {
    const needLow = Math.max(0, targetMin - rawCount);
    const needHigh = Math.max(needLow, targetMax - rawCount);
    taskInstruction = `本次是【低字数补写】：原文约 ${rawCount} 字。请紧接最后一句后的情节无缝补写约 ${needLow}–${needHigh} 字，使全文落在 ${targetMin}–${targetMax} 字（绝不超过 ${CHAPTER_LENGTH.hardMax} 字）。严禁重复已写内容、不得重写已有段落、不得另起下一章；补写应推进当前章节卡未完成的冲突/动作细节/爽点，并在章尾落到真实钩子。`;
  } else if (isTrim) {
    taskInstruction = `本次是【高字数精简】：原文约 ${rawCount} 字。请在不删核心事件、关键台词、打脸反转、伏笔物证与章尾钩子的前提下，删去重复情绪渲染、废话副词、解释性旁白与多余景物铺陈，将全文收紧到 ${targetMin}–${targetMax} 字（绝不低于 ${CHAPTER_LENGTH.hardMin} 字，不超过 ${CHAPTER_LENGTH.hardMax} 字）；保留原作鲜活口语与长短句呼吸感，直接输出完整正文。`;
  } else {
    taskInstruction = `本次是【定向微修】：只处理下方编号清单列出的问题，保留主线事件结果、人物姓名/关系、设定事实、对白信息与章尾钩子；未点名的正常段落尽量保留原句与原有语感，严禁整体重写成另一种文风。全文目标字数 ${targetMin}–${targetMax} 字（硬区间 ${CHAPTER_LENGTH.hardMin}–${CHAPTER_LENGTH.hardMax}），不要大幅扩写或删成摘要。`;
  }
  const items = repairInstructions
    ? compact(typeof repairInstructions === "string" ? repairInstructions : renderJson(repairInstructions))
    : "（调用方未提供 repairInstructions；请把 check-style/check-overlap/audit-upload 的具体问题逐条附在此处。）";
  return `# ANI Repair 提示词合同（v${PROMPT_CONTRACT_VERSION}）

## 身份与唯一任务
你是 ANI 网文工作流的定向修改编辑。${taskInstruction}

## 不可违背的事实/文风锁
- 只修改问题清单点名的句子或局部；保留已成立的事件因果、人物姓名与称呼、设定与知情边界、对白信息、关键强度与章尾钩子。
- 禁止新增主要事件、主要角色、未获授权的重大转折（主要角色死亡、核心 CP 确立/反转、结局走向）；如问题清单与这些事实冲突，停止修改并在正文外说明冲突（仅这一次允许说明）。
- 定向修稿、扩写、精简和去 AI 味都要保留必要的说话人提示。遇 dialogue_attribution 只修点名的歧义，在最早误读处或紧前一段补最短的称呼、发言动作或声音来源。不要逐句加标签，不改发言者、听者、原意或悬念。修后从上一轮到下一次接话逐句盲读复验。扩写只检查新增内容和衔接，不回改原文。
- 遵守本文件附带的红线；不得引入新的套话/高敏词/破折号/超长段。字数按上面本次任务要求控制。

${buildHardRules(state)}

## 待处理问题清单
${items}

${renderContextForWriter({ ...layers, memeHint: null })}

## 原文 / 待处理正文
\`\`\`markdown
${draftText}
\`\`\`

## 输出合同
只输出处理后的完整章节草稿：首行保留 \`## 第${chapter}章 <短标题>\`（若原文已有标题则沿用），空一行后接纯净正文；不要输出修改说明、自检、字数统计、解释、Markdown 围栏或 \`<think>\`。
`;
}

export function buildPromptContract({
  state,
  layers,
  role = "writer",
  task,
  chapter,
  draft = null,
  issues = null,
  repairInstructions = null,
  extra = {},
}) {
  const normalizedRole = String(role || "writer");
  const normalizedTask = String(task || (normalizedRole === "critic" ? "critic" : normalizedRole === "verifier" ? "verify" : "write_chapter"));
  let prompt;
  if (normalizedRole === "writer" && ["repair", "expand", "trim"].includes(normalizedTask)) {
    prompt = repairPrompt({ state, layers, chapter, draft, repairInstructions, task: normalizedTask, extra });
  } else if (normalizedRole === "writer") {
    prompt = writerPrompt({ state, layers, chapter, task: normalizedTask });
  } else if (normalizedRole === "critic") {
    prompt = criticPrompt({ state, layers, chapter, draft, extra });
  } else if (normalizedRole === "verifier") {
    prompt = verifierPrompt({ state, layers, chapter, draft, issues, extra });
  } else {
    throw new Error(`不支持的 prompt role：${normalizedRole}`);
  }
  return {
    promptVersion: PROMPT_CONTRACT_VERSION,
    role: normalizedRole,
    task: normalizedTask,
    chapter,
    charCount: prompt.length,
    prompt: prompt.trim() + "\n",
  };
}

/**
 * Read-only golden-three-chapters diagnosis prompt (番茄过签/首秀留存).
 * Deterministic preflight stats are included so the reviewer checks evidence instead of guessing.
 */
export function buildGoldenThreeAuditPrompt({
  state,
  chapters = [],
  brief = null,
  synopsis = null,
  designPreview = "",
}) {
  const chapterBlocks = chapters.map((ch) => {
    const reps = Array.isArray(ch.repairInstructions) ? ch.repairInstructions.slice(0, 16) : [];
    const repLines = reps.length
      ? reps.map((r, i) => `${i + 1}. [${r.severity ?? "info"}] ${r.rule ?? "问题"}${r.quote ? `（原文：${r.quote}）` : ""}：${r.problem ?? ""} → ${r.fixDirection ?? ""}`).join("\n")
      : "（确定性体检未发现硬告警；仍请结合语境判断。）";
    const stats = [
      `正文字数=${ch.chars ?? "?"}`,
      ch.style ? `破折号=${ch.style.dashHits ?? "?"}` : "",
      ch.style ? `对话占比=${Math.round((ch.style.dialogueRatio ?? 0) * 100)}%` : "",
      ch.style ? `对话轮数≈${ch.style.dialogueTurns ?? "?"}轮` : "",
      ch.style?.lengthStatus ? `字数状态=${ch.style.lengthStatus}` : "",
    ].filter(Boolean).join("；");
    const text = String(ch.text ?? ch.excerpt ?? "").trim();
    return `### 第${ch.chapter}章 ${ch.title ?? ""}（${stats}）
确定性体检指令（不替代你的阅读判断）：
${repLines}

正文${ch.truncated ? "（超出送审节选上限，仅展示前部）" : ""}：
\`\`\`markdown
${text}
\`\`\``;
  }).join("\n\n");

  const prompt = `# ANI 黄金三章过签 & 首秀留存诊断（v${PROMPT_CONTRACT_VERSION}）

## 身份与边界
你是番茄小说资深签约责编，同时模拟 3 位挑剔的番茄老书虫。对《${state?.title ?? "未命名新书"}》的前 ${chapters.length} 章做一次**实战级「黄金三章过签 & 首秀留存率综合诊断」**。
- 只读诊断：不直接改写章节、不修改设定/大纲/账本，不替作者重新规划后续剧情；只输出一份 Markdown 诊断报告。
- 放行优先：如果整体已达 S/A 且没有真实影响签约/留存的硬伤，必须明确写「✅ 前三章已达过签标准，可直接进入后续写作，无需反复回炉」，最多补 0–1 条可选锦上添花建议；不要为了显得严格而硬挑毛病。
- 只列能从送审正文、设定或确定性体检中举证的问题；每条扣分点给出章号、位置/原文短摘录与影响。

## 送审资料
- 频道/模式/题材：${state?.channel ?? "未指定"} / ${state?.scope ?? "long"} / ${state?.genre ?? "未指定"}
- 书名：${state?.title ?? "未命名"}
- 作者补充 brief：${brief || "（无）"}
- 简介/卖点：${synopsis || "（未提供；不要编造，按正文与设定判断）"}
- 设定/总纲节选：${compact(designPreview).slice(0, 1200) || "（无）"}

## 第 1–3 章正文与确定性预检
${chapterBlocks || "（未找到已提交的前三章正文；无法诊断，请先写完并提交第 1–3 章。）"}

## 必须输出的 5 块结构（Markdown 报告）
1. **【综合过签评级与留存预估】**：给出 S（必签爆款潜质）/ A（稳过签约，可直接定稿）/ B（有明显硬伤需修）/ C（极易拒签）评级、前三章读完留存率预估（%），以及一句话总判（能否过签 / 能否过 10 万字首秀验证）。
2. **【开篇 300 字与核心钩子检验】**：第 1 章前 300 字有没有立刻立住冲突/悬念/金手指/身份反差？书名、简介与开篇预期是否一致？若不合格，指出具体缺失。
3. **【3 个真实读者弃书卡点定位】**：精准点名「第 X 章」哪一段节奏拖沓、铺垫太慢、爽点延后、信息过载、对白发虚或人物发飘；老书虫大概率在哪里划走，引用原文定位。
4. **【3 条可立刻照改的「拉升留存」爆改方案】**：每条给“改哪里 + 怎么改 + 预期效果”；至少 1 条直接写一段 **150 字以内、可直接替换的开篇/钩子示范稿**（示范稿只能作为替换参考，不要整章重写）。能按章区分时逐章给出最小改动顺序。
5. **【前三章人物/性别/设定一致性与合规自查】**：核查人物姓名/性别/称呼/关系/知情边界是否漂移，设定与金手指是否前后一致，是否命中番茄签约红线/高敏词/去 AI 味硬伤；列出必须修的硬伤（若有）与可保留的优点。

## 输出纪律
- 先读完三章正文再判断；体检指令（禁用套话/破折号/字数等）只是辅助，不得用体检统计代替阅读结论，也不要漏掉体检已指出的真实硬伤。
- 明确区分「必须修的硬伤」与「可选的锦上添花」；不要把个人审美偏好伪装成硬伤。
- 最终只输出诊断报告 Markdown，不要输出解释、寒暄、JSON 围栏或无证据的泛泛建议。
`;
  return {
    promptVersion: PROMPT_CONTRACT_VERSION,
    role: "reviewer",
    task: "golden3_audit",
    charCount: prompt.length,
    prompt: prompt.trim() + "\n",
  };
}

/**
 * Optional two-variant "gacha" prompt for chapter opening / beats planning only (P2).
 * It never auto-calls a model and never auto-replaces the normal single-draft workflow.
 */
export function buildGachaPrompt({
  state,
  layers,
  chapter,
  focus = "opening",
  variant = "A",
  brief = null,
}) {
  const v = String(variant).toUpperCase() === "B" ? "B" : "A";
  const isBeats = focus === "beats";
  const label = v === "A" ? "冲突直给版" : "悬念/人物反差版";
  const direction = v === "A"
    ? "Variant A【冲突直给】：第一句就进入具体冲突/压力/行动，前 300 字给出清晰目标、阻力与代价；短句推进、信息密度高，不用天气/背景铺垫开场，结尾抛出实际事件钩子。"
    : "Variant B【悬念/人物反差】：从一个具体场景细节、动作或一句带潜台词的对话切入，用身份反差/异常信息制造追问；但前 300 字内必须出现明确冲突信号，禁止慢热写景、哲理铺垫或纯氛围开场。与 Variant A 的切入方式与节奏应明显不同，服从同一章卡与硬规则。";
  const taskText = isBeats
    ? `请先不要写完整正文。只产出第 ${chapter} 章的 3–5 个候选场景节拍（每拍：场景目标 → 遭遇阻力 → 局面变化 → 章尾钩子方向），并注明这一版如何落实本章章节卡与作者 brief。`
    : `请产出第 ${chapter} 章的两部分候选：① 3–5 个场景节拍（场景目标 → 遭遇阻力 → 局面变化 → 章尾钩子方向）；② 开篇前 300 字左右的候选样稿（纯正文、可直接评估的强钩子开场，不要续写全章）。`;
  const prompt = `# ANI 双稿抽卡候选提示词（v${PROMPT_CONTRACT_VERSION}｜${v} ${label}）

## 身份与任务边界
你是 ANI 网文工作流的候选策划 Writer。${taskText}
- 这是可选的候选方案阶段，默认关闭；只生成候选，不直接落盘为章节，不替代正常 Writer→Critic→commit 流程。
- 作者选定其中一版后，才进入正常单章写作（build-prompt --role writer --task write_chapter）；不要把两版拼接，不要一次输出完整章节。
- 重大转折（主要角色死亡、核心 CP 确立/反转、结局走向）若未获授权，先停下给 2–3 个方向，不擅自决定；计划不是事实。

## 本版差异化方向
${direction}

## 项目硬约束
${buildHardRules(state)}

${renderContextForWriter({ ...layers, brief: brief ?? layers?.brief ?? null })}

## 输出合同
- 只输出候选节拍/开篇样稿本身（Markdown 小标题可用）：不输出解释、寒暄、自检、字数统计、英文思考或 \`<think>\`。
- 开篇样稿必须遵守上面全部红线（字数不会单独校验，但不要用破折号、禁用语、高敏词或超长段）；节拍提纲不写入样稿正文。
- 候选只供作者选择；不要声称已通过 Critic，不要修改任何稳定章节、台账或世界事实。
`;
  return {
    promptVersion: PROMPT_CONTRACT_VERSION,
    role: "writer",
    task: "gacha",
    chapter,
    focus: isBeats ? "beats" : "opening",
    variant: v,
    label,
    charCount: prompt.length,
    prompt: prompt.trim() + "\n",
  };
}
