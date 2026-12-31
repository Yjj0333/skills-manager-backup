// Rule cards are optional supplementary author preferences. ANI hard rules (04/10/platform-rules/prose-style) and
// the per-chapter card / author's brief always take precedence when they conflict.

import { CliError } from "./common.mjs";

export const RULE_CARDS_VERSION = "2026-12-29";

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
  {
    id: "urban-absurd-comedy",
    name: "都市脑洞反差喜剧",
    group: "文风卡",
    defaultOn: false,
    text: "设定离谱，人物一本正经。用一本正经的语气写荒诞的事，制造反差笑点。主角内心吐槽密集，带网络梗但不过时，吐槽要短、狠、准。配角对离谱事件的反应要夸张又合理。笑点藏在细节和对话节奏里，不靠旁白解释“这很好笑”。每 300–500 字至少一个笑点，同时剧情要往前推，喜剧之下保留一条正经主线。",
    compatNote: "文风卡默认关闭且彼此互斥，建议每书只启用 1 张；可配合 ani-meme-radar 的 comedy/absurd 风格，仍以 04/10 硬红线、章节卡与作者 brief 为准。",
  },
  {
    id: "modern-sweet-light",
    name: "现言甜宠轻快风",
    group: "文风卡",
    defaultOn: false,
    text: "糖分高，节奏轻松。语气轻快俏皮，女主有个性、会怼人，男主外冷内热、宠而不腻。日常互动多，甜点藏在小细节里：顺手递的外套、记得的口味、吃醋时别扭的语气。对话占比高，来回拉扯有节奏感。少用虐点，矛盾很快化解。每章至少一处让读者姨母笑的瞬间。",
    compatNote: "文风卡彼此互斥，建议每书只启用 1 张；与 no-cp-career、regret-angst-chase 互斥，可与 female-emotion-push-pull 搭配；仍遵守对话与段长硬门禁。",
  },
  {
    id: "suspense-cold-narrative",
    name: "悬疑灵异冷叙事",
    group: "文风卡",
    defaultOn: false,
    text: "克制、诡异、细节藏线索。叙述冷静克制，越恐怖越平静。气氛靠细节营造：不该出现的声音、对不上的时间、照片里多出的人影。线索要公平地藏在文中，读者回看能发现伏笔。每章揭开一点真相，同时抛出更大的疑问。对话简短，多留白。少用“恐怖”“诡异”这类直接定性的词，让读者自己感到不对劲。",
    compatNote: "文风卡彼此互斥，建议每书只启用 1 张；独处探案或低对话章节可在章节卡声明 dialogueMode: solo 以按至少 4 轮校验。",
  },
  {
    id: "system-banter",
    name: "系统流吐槽风",
    group: "文风卡",
    defaultOn: false,
    text: "系统和主角斗嘴，奖励给得爽。系统有鲜明的性格（毒舌、抠门或戏精），和主角的对话是主要笑点。系统面板、任务、奖励用简洁的格式写出，例如【任务完成：奖励 xxx】，每次奖励都要立刻派上用场。主角吐槽系统的同时利用系统规则钻空子。节奏快，任务驱动剧情，一章至少触发一次任务或奖励。",
    compatNote: "文风卡彼此互斥，建议每书只启用 1 张；与 cheat-secrecy 同时启用时注意系统界面与对话仅主角可见，且避免正文出现 Markdown 符号残留。",
  },
  {
    id: "historical-intrigue",
    name: "历史权谋沉稳风",
    group: "文风卡",
    defaultOn: false,
    text: "以智取胜，大局观强。叙述沉稳，节奏张弛有度。主角靠谋略和知识取胜，每一步都写清楚动机和后手。朝堂、军事、经济等细节有考据感，但不堆砌史料。人物各有立场，没有纯粹的傻白甜反派。对话机锋暗藏，一句话里有多层意思。大事件前要有铺垫，高潮时多条线索同时收束。",
    compatNote: "文风卡彼此互斥，建议每书只启用 1 张；谋略拆解与朝堂辩论仍须遵守单人发言 ≤45 字（硬上限 75 字）与段长 ≤75 字硬上限，避免长段说明文。",
  },
  {
    id: "ancient-household-subtle",
    name: "古言宅斗细腻风",
    group: "文风卡",
    defaultOn: false,
    text: "步步为营，绵里藏针。语言雅致，带古风韵味。人物说话含蓄，表面客气，话里有话，靠潜台词交锋。衣饰、器物、礼仪细节写得讲究，但服务于身份和局势。女主聪慧隐忍，后发制人，不靠金手指硬碾压。每一次反击都有布局和铺垫，读者能看懂她怎么赢的。情绪用细微动作表达，比如指尖一顿、茶盏轻放。",
    compatNote: "文风卡彼此互斥，建议每书只启用 1 张；注意衔接上一章的古言尊卑称呼与关系温度，弱模板词仍按 prose-style 预算控制。",
  },
  {
    id: "era-slice-of-life",
    name: "年代文烟火气",
    group: "文风卡",
    defaultOn: false,
    text: "七八十年代的生活质感。语言朴实接地气，带年代特有的口语和称呼（同志、票证、供销社、大队）。生活细节真实：粮票布票、自行车、搪瓷缸、集体劳动。主角靠勤劳和头脑改善生活，赚钱、置业、搞事业的过程写得具体可信。邻里关系有温度也有算计，极品亲戚要有分寸地打脸。整体温暖向上。",
    compatNote: "文风卡彼此互斥，建议每书只启用 1 张；用词与台词须服从年代语境，避免现代网络流行语出戏。",
  },
  {
    id: "apocalypse-survival",
    name: "末世求生压迫感",
    group: "文风卡",
    defaultOn: false,
    text: "资源紧张、步步惊心。环境描写冷硬：废墟、断电、腐臭、低温，细节真实。时刻强调资源：剩几发子弹、几包压缩饼干、几小时电量。危险随时出现，丧尸、异兽和人心都不可信。主角冷静、算计，靠准备和判断活下来。节奏紧张，少写抒情，多写动作和决策。每章至少一次生死危机，结尾留下新的威胁。",
    compatNote: "文风卡彼此互斥，建议每书只启用 1 张；独行搜寻或潜行章节可在章节卡声明 dialogueMode: solo 以按至少 4 轮校验。",
  },
  {
    id: "xianxia-classical",
    name: "东方仙侠古典白描",
    group: "文风卡",
    defaultOn: false,
    text: "清冷有古意，适合正统仙侠。语言简练，带适度文言韵味但不晦涩，多用四字短语和意象（剑气、云海、青灯、寒潭）。景物描写服务于意境，一两句点到为止。人物对白克制含蓄，师徒、同门之间称谓规范（师尊、师兄、道友）。战斗写气势和意境，少写招式名堆砌。情绪内敛，用动作代替直白抒情，如“他握剑的手紧了紧”。",
    compatNote: "文风卡彼此互斥，建议每书只启用 1 张；注意章节短标题保持单一事件/动作/意象，避免写成四字+四字工整对偶。",
  },
  {
    id: "urban-wealth-wish",
    name: "都市神豪爽文风",
    group: "文风卡",
    defaultOn: false,
    text: "钱与面子，花得越狠越爽。节奏极快，三五句一个小高潮。叙述口语化，句子短，信息直给。金钱用具体数字写（转账 500 万、整层买下），并立刻接上旁人的反应：服务员手抖、前任脸色发白、对手当场改口。主角说话少而淡定，越平静越显得有底气，常用反问和一句话收尾（“就这？”“不用找了。”）。配角的震惊用动作和表情写，不用形容词堆砌。每章结尾抛出更大的场面或更强的对手。",
    compatNote: "文风卡彼此互斥，建议每书只启用 1 张；快节奏短句仍须避免无意义碎片单句分行与连续裸对白超限。",
  },
  {
    id: "fantasy-hotblooded",
    name: "玄幻热血少年感",
    group: "文风卡",
    defaultOn: false,
    text: "燃，越挫越勇。主角是不服输的少年，台词直接、有冲劲（“我偏要试试！”）。战斗场面画面感强：先写压迫，再写主角咬牙坚持，最后写爆发逆转，节奏层层加速。修炼突破要写身体感受和外界异象。同伴之间的情谊用行动体现。多用短句和动词制造冲击感，高潮段落可以一句一段。",
    compatNote: "文风卡彼此互斥，建议每书只启用 1 张；高潮短段仅用于爆发瞬间，常态段落仍遵守 04/check-style 段长与防碎片分行口径。",
  },
  {
    id: "regret-angst-chase",
    name: "追妻火葬场虐感",
    group: "文风卡",
    defaultOn: false,
    text: "前期虐得狠，后期追得惨。前期男主冷漠、误会女主，虐点落在具体细节上：被忽视的生日、当众的维护给了别人。女主从隐忍到心死再到清醒离开，转变要有层次。后期男主追悔，用行动证明，女主不轻易原谅。情绪描写细腻但不矫情，用克制写痛感，如“她没哭，只是把那条围巾叠好放回了衣柜”。",
    compatNote: "文风卡彼此互斥，建议每书只启用 1 张；与 modern-sweet-light、no-cp-career 互斥，且与 female-emotion-push-pull 的“连续虐不超过 2 章”存在节奏差异，冲突时以章节卡与作者 brief 为准。",
  },
]);

export const RULE_CARD_MAP = new Map(RULE_CARDS.map((c) => [c.id, c]));
export const ORIGINAL_TWELVE_PRESET = Object.freeze(RULE_CARDS.filter((c) => c.defaultOn).map((c) => c.id));
export const STYLE_RULE_CARD_IDS = Object.freeze(RULE_CARDS.filter((c) => c.group === "文风卡").map((c) => c.id));
export const WRITING_RULE_CARD_IDS = Object.freeze(RULE_CARDS.filter((c) => c.group !== "文风卡").map((c) => c.id));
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

export function buildInitRuleCardsPrompt(mode = "milestone") {
  const styleCards = RULE_CARDS.filter((c) => c.group === "文风卡").map((c) => ({ id: c.id, name: c.name }));
  const writingRuleCards = RULE_CARDS.filter((c) => c.group !== "文风卡").map((c) => ({ id: c.id, name: c.name, group: c.group }));
  const required = mode !== "autonomous_opening";
  return {
    required,
    message: required
      ? "建书后必须先向作者展示并提示选择：1）文风卡（12 张，默认关闭，建议每书单选 1 张）；2）写作规则卡（15 张，或快捷套餐 female-core/female-nocp/core-lean/original-12）；或明确回复暂不启用。未经作者选择不得自动开启。"
      : "全自动开篇模式未获显式选择时保持文风卡与写作规则卡关闭；若作者在指令中指定则按指令写入。",
    presets: ["female-core", "female-nocp", "core-lean", "original-12", "none"],
    styleCards,
    writingRuleCards,
    commandHint: "node <skill_dir>/scripts/novel_cli.mjs rule-cards <novel-dir> --preset <套餐> --enable <文风卡id>（或 --only <id列表> / --preset none）",
  };
}
