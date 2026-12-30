// Rule cards are optional supplementary author preferences. ANI hard rules (04/10/platform-rules/prose-style) and
// the per-chapter card / author's brief always take precedence when they conflict.

import { CliError } from "./common.mjs";

export const RULE_CARDS_VERSION = "2026-12-26";

export const RULE_CARDS = Object.freeze([
  {
    id: "mobile-short-paragraphs",
    name: "手机短段落（番茄阅读器）",
    group: "格式节奏",
    defaultOn: true,
    text: "单段最好控制在 45 字左右（手机 1–3 排），46–75 字（4–5 排）每章最多 2–3 处（硬上限 3 处），单段绝不超过 75 字（5 排）；一句完整的动作或对话单独成段；段落之间空一行；换人说话必换行；对话前后的动作描写不超过 1 句，同一人的简短动作/神态（≤1 句）可与该人对话同段；关键反转、打脸台词必须单独成段，放在段首。",
    compatNote: "手机阅读器按每行 15–16 字计，常规段目标 15–45 字（1–3 排），46–75 字（4–5 排）每章最多 3 处，绝对硬上限 75 字（5 排）；独立对白及含简短动作的单人对话段不受 15 字下限约束，不得把同一人的动作与台词拆成无意义碎段。",
  },
  {
    id: "ban-ai-cliches",
    name: "禁用 AI 套话",
    group: "去 AI 味",
    defaultOn: true,
    text: "严禁出现：嘴角勾起一抹弧度、眼神闪烁、不由得、仿佛、宛如、刹那间、空气仿佛凝固、一丝不易察觉、深吸一口气、心中一震、眸光微动、不禁、缓缓开口、带着几分。少用“仿佛……一般”式比喻，用具体动作和细节代替抽象形容。",
    compatNote: "ANI 的硬门禁以 04 与 prose-style 的禁用/预算口径为准：weak 词与比喻保留人类区间预算，本卡作为更严格的作者倾向；不要因本卡把自然单次用词改成病句。",
  },
  {
    id: "golden-three-opening",
    name: "黄金三章开局铁律",
    group: "开篇与前三章",
    defaultOn: true,
    text: "第 1 章前 300 字必须出现核心冲突或金手指，禁止开头写天气、环境、世界观介绍；主角在第 1 章内就要做出一个主动选择；前三章每章至少 1 个爽点兑现；不出现超过 3 个新名字的群像介绍；第 3 章结尾必须抛出贯穿前期的大目标或大悬念。",
    compatNote: "仅作第 1–3 章的补充约束；不覆盖章节卡、作者 brief 或里程碑确认，非爽文题材可忽略“金手指/爽点”措辞。",
  },
  {
    id: "no-setting-dump",
    name: "设定不注水",
    group: "信息与设定",
    defaultOn: true,
    text: "禁止连续超过 3 段的世界观、功法、规则说明；新设定必须通过人物对话、冲突或主角亲身经历带出来，一次只介绍当前剧情马上用得到的部分；回顾前情不超过 2 句。",
    compatNote: "与 04 展示而非告知、防说明文一致。",
  },
  {
    id: "content-safety-line",
    name: "过审安全线",
    group: "平台合规",
    defaultOn: true,
    text: "不写血腥、虐杀、器官特写与露骨亲密描写（用拉灯转场代替）；国内外地名、官职、机构一律架空，严禁出现真实海外地区+在任王室/政要名、现役国家航天/军工代号；严禁现实政治梗及敏感数字动作组合；不影射现实金融/政治事件，不写“永远不生病”等绝对化医疗承诺；前 20 章剧情顺序原创打散，严禁贴章仿写单一对标书。",
    compatNote: "与 10 的平台签约红线一致；不改变 ANI“不说教/不道德化”的协作原则，仅用于签约/平台合规。",
  },
  {
    id: "character-no-ooc",
    name: "人设锁定防 OOC",
    group: "人物一致",
    defaultOn: true,
    text: "主要角色的性格、说话方式、底线必须与人物卡一致，不能为了推动剧情突然降智或性格大变；冷漠的人不突然话多，聪明的人不犯低级错误；如果角色确实要转变，必须提前铺垫诱因，并在文中写出转变的过程。",
    compatNote: "与 04 人物一致/知情边界一致；人物状态以 ledger 已提交事实为准。",
  },
  {
    id: "payoff-density",
    name: "爽点密度",
    group: "节奏与爽点",
    defaultOn: true,
    text: "每章至少 2 个爽点：打脸、反转、获得宝物或能力、身份碾压、被认可、实力突破，任选其二；两次爽点之间不超过 1500 字；主角受挫的情节不能连续超过 1 章，受挫后下一章必须开始反击。",
    compatNote: "软性节奏倾向；与章节卡/张力曲线冲突时以章节卡和作者 brief 为准，不要求每章机械塞两个爽点。",
  },
  {
    id: "dialogue-drives-plot",
    name: "对话推进剧情",
    group: "对话",
    defaultOn: true,
    text: "普通题材单章至少 10 轮真实来回，推荐 12–24 轮；职场/强对手戏至少 12 轮；换人说话必换行，同一人简短动作/神态可与该人对话同段。每段对话必须推进剧情、暴露信息或制造冲突，删掉打招呼、重复确认这类无效对话。连续裸对白不超过 3 段，单人发言建议不超过 45 字，超过 75 字必须拆分；人物说话符合身份和性格，不同角色口吻要有区分。",
    compatNote: "与 platform-rules.mjs 的 DIALOGUE_RHYTHM、check-style 和 Critic 预检对齐；dialogueMode: solo 章节按至少 4 轮豁免，职场类仍须满足 ≥50% 对话占比。",
  },
  {
    id: "chapter-end-hook",
    name: "章尾钩子必须卡住",
    group: "章尾钩子",
    defaultOn: true,
    text: "每章最后 2–3 句必须停在以下任意一种瞬间：冲突即将爆发、身份或秘密即将揭露、强敌登场、局势反转。禁止用总结、感悟、睡觉、明天再说之类的平静结尾；最后一句尽量是台词或动作，不写心理感叹。",
    compatNote: "与 04 结尾落在实际事件钩子一致；全书终章必须是真结局与伏笔回收，不适用“悬念钩子”要求。",
  },
  {
    id: "face-slap-three-beats",
    name: "打脸三段式节奏",
    group: "爽点桥段",
    defaultOn: true,
    text: "打脸情节按三段写：①对方嚣张挑衅或看不起主角（最多 3 段，别压太久）；②主角用实力或底牌干脆反击，不拖泥带水；③必须写出对手、围观者的震惊反应和后果（道歉、失去利益、被打脸）。打完要有实际收获，如资源、名声或关系变化。",
    compatNote: "爽文向参考；非打脸桥段/其他题材不强套模板，不能为套桥段牺牲章节卡因果。",
  },
  {
    id: "cheat-secrecy",
    name: "金手指防泄密（防配角开天眼）",
    group: "信息差",
    defaultOn: true,
    text: "主角的金手指/系统/外挂/面板/空间仅主角与读者知晓，全书任何配角、反派、长辈及检测仪器均无法看见、感知、探测或猜出其存在，严禁非主角角色台词或心理提及系统/外挂/面板或“你身上有逆天秘密”；主角实力暴涨或反常碾压时，周围人只能按本世界常识合理误读脑补（如武道奇才/藏拙/高人传承/运气）；主角城府沉稳，严禁在非独处场合对空气说话或自曝底牌。",
    compatNote: "对应严格保密取向；若本书立项明确为允许曝光/公开金手指，按项目设定与作者 brief 调整，不默认泄露。",
  },
  {
    id: "power-no-regression",
    name: "战力境界不倒退",
    group: "设定连续性",
    defaultOn: true,
    text: "严格遵守设定集里的境界划分和战力体系：主角当前境界只能上升不能倒退（除非剧情明确写出受伤或封印）；越级挑战必须交代底牌或代价；已经用掉的宝物、丹药不能凭空再出现；同一境界的强弱描写前后一致。",
    compatNote: "与 02/04 稳定事实与连续性台账一致。",
  },
  {
    id: "female-emotion-push-pull",
    name: "女频情绪拉扯",
    group: "感情线",
    defaultOn: false,
    text: "感情线靠细节推进：眼神、动作、欲言又止的台词，少用直白的“我喜欢你”；每章至少 1 处让读者心动或心疼的瞬间；误会和矛盾要有合理原因，不靠降智制造；甜虐交替，连续虐不超过 2 章；严格遵守本书主角的性别和 CP 设定。",
    compatNote: "仅适用于有男女/女频情绪线的作品；BL/GL/无 CP 项目不要启用或按作者设定调整。",
  },
  {
    id: "no-cp-career",
    name: "无 CP 纯事业线",
    group: "感情线",
    defaultOn: false,
    text: "本书无感情线：不写暧昧、告白、心动、吃醋、亲密接触；异性角色只作为队友、对手、合作伙伴出现；人物关系的张力来自利益、立场和实力差距；主线只围绕成长、事业、复仇或解谜推进。",
    compatNote: "与有 CP/女频情绪拉扯互斥；仅在作者明确选择无 CP 时启用。",
  },
  {
    id: "first-person-immersion",
    name: "第一人称沉浸视角",
    group: "叙事视角",
    defaultOn: false,
    text: "全文用第一人称「我」叙述，只写我能看到、听到、想到的内容，不写其他人的内心活动；内心吐槽要接地气、有梗；关键信息通过我的观察和推理揭示，不用旁白式交代；全程不切换视角。",
    compatNote: "与项目既定第三人称/多视角互斥；仅在本书明确采用第一人称时启用。",
  },
]);

export const RULE_CARD_MAP = new Map(RULE_CARDS.map((c) => [c.id, c]));
export const ORIGINAL_TWELVE_PRESET = Object.freeze(RULE_CARDS.filter((c) => c.defaultOn).map((c) => c.id));
export const ALL_RULE_CARD_IDS = Object.freeze(RULE_CARDS.map((c) => c.id));
export const LEAN_PRESETS = Object.freeze({
  "core-lean": ["mobile-short-paragraphs", "no-setting-dump", "dialogue-drives-plot"],
  "female-core": ["mobile-short-paragraphs", "no-setting-dump", "dialogue-drives-plot", "female-emotion-push-pull"],
  "female-nocp": ["mobile-short-paragraphs", "no-setting-dump", "dialogue-drives-plot", "no-cp-career"],
});

export function parseRuleCardIdList(input) {
  const raw = Array.isArray(input) ? input : String(input ?? "").split(/[,，\s]+/);
  const ids = [...new Set(raw.map((x) => String(x ?? "").trim()).filter(Boolean))];
  const unknown = ids.filter((id) => !RULE_CARD_MAP.has(id));
  if (unknown.length) {
    throw new CliError("RULE_CARD_UNKNOWN", `未知规则卡 id：${unknown.join("、")}。可用：${ALL_RULE_CARD_IDS.join("、")}`, { unknown, available: ALL_RULE_CARD_IDS }, 2);
  }
  // Keep canonical library order for deterministic prompts/tests.
  return ALL_RULE_CARD_IDS.filter((id) => ids.includes(id));
}

export function resolveRuleCardPreset(preset) {
  const p = String(preset ?? "").trim().toLowerCase();
  if (p === "original-12" || p === "original12" || p === "default") return [...ORIGINAL_TWELVE_PRESET];
  if (LEAN_PRESETS[p]) return [...LEAN_PRESETS[p]];
  if (p === "all") return [...ALL_RULE_CARD_IDS];
  if (p === "none" || p === "off" || p === "") return [];
  throw new CliError("RULE_CARD_PRESET_UNKNOWN", `未知规则卡预设：${preset}。可用：original-12、all、none、core-lean、female-core、female-nocp`, { available: ["original-12", "all", "none", ...Object.keys(LEAN_PRESETS)] }, 2);
}

export function getEnabledRuleCards(state) {
  const enabledIds = Array.isArray(state?.ruleCards?.enabled) ? state.ruleCards.enabled : [];
  return ALL_RULE_CARD_IDS.filter((id) => enabledIds.includes(id)).map((id) => RULE_CARD_MAP.get(id));
}

export function describeRuleCards(state) {
  const enabled = getEnabledRuleCards(state);
  const enabledIds = enabled.map((c) => c.id);
  return {
    ok: true,
    version: RULE_CARDS_VERSION,
    preset: state?.ruleCards?.preset ?? null,
    enabled: enabledIds,
    enabledCount: enabledIds.length,
    cards: RULE_CARDS.map((c) => ({ ...c, enabled: enabledIds.includes(c.id) })),
  };
}
