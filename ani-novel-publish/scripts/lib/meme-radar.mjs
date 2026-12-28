import { atomicWrite, CliError, contentHash, normalizedProse, readOptional } from "./common.mjs";
import { collectMemeSources, windowStart } from "./meme-sources.mjs";
import { memeFile } from "./meme-selection.mjs";

// These are writing possibilities, not claims about a meme's origin or meaning.
const patterns = [
  [/关我.{0,12}什么事|跟我.{0,8}有啥关系|上班.{0,10}下班|上学.{0,10}放学/, "身份反差", "职场 校园 反击 下班", "让同一人换个身份就拒认刚才的规矩，用手里的物件戳穿他。"],
  [/副本|组队|开团|队友|团灭|新手村|通关|血条|单杀|满级|掉装备/, "游戏错位", "家庭 群像 冒险 团队 游戏", "把小事拆成分工严密的任务，让最不起眼的人解决最后一步。"],
  [/([\p{Script=Han}])\1{2,}|谐音梗|绕口令|空耳|一语双关|听岔|听错|听成了/u, "听岔了", "职场 校园 误会 对话 群像", "借本书里一对读音相近的称呼制造误会，用对方的实际动作揭底。"],
  [/误会(?:了|闹|一场|大了)|闹.{0,4}乌龙|会错意|理解错|答非所问|鸡同鸭讲|各说各的|字面意思/, "会错意", "误会 对话 群像 日常", "让两人把同一件差事理解成不同的意思，等东西送到才发现谁会错了意。"],
  [/打工人|班味|摸鱼|工位|开会|甩锅|加班|牛马|反向背调|老板画饼/, "职场潜台词", "职场 开会 加班 反击", "让下属按上司一句客套话的字面意思办事，把代价递回上司手里。"],
  [/嘴硬|嘴上说|真香|口嫌体正直|反向操作|反差感|翻车现场|打脸现场/, "嘴硬露馅", "暧昧 日常 反差 喜剧", "角色先撂狠话，下一拍却顺手做了最舍不得放下的事。"],
  [/社死|尴尬|脚趾抠|撤回|已读乱回|盲打挑战|发错群|i人遇到e人/i, "当众露馅", "社交 校园 职场 群聊 误会", "让一句私下练过的答复在错误的场合脱口而出，旁人接得过分认真。"],
  [/长大后才懂|小时候以为|当年以为|当我成为|当我变成/, "视角掉转", "家庭 校园 成长 师徒", "让角色换到当年的对面，做出自己从前最不理解的那个动作。"],
  [/当.{1,15}遇上|假如.{1,15}会说话|我问.{1,8}它说|万物皆可|新型.{1,6}法|拟人化/, "错位回答", "奇幻 日常 萌宠 对话", "把角色的烦恼交给另一个立场去解释，让答案落在眼前的小麻烦上。"],
  [/什么梗|玩梗|热梗|烂梗|新梗|接梗|爆梗|梗图|发疯文学|废话文学|抽象文学|显眼包|精神状态|听劝|这谁顶得住|谁懂啊|太真实了|也是没谁了|拿捏了|有被.{1,8}到|我宣布|你管这叫|这合理吗|就问你|整活|神回复|表情包|名场面|笑不活|笑发财|破防了|梗百科/, "流行表达", "日常 反应 吐槽 喜剧", "先核对语境，再让角色用自己的惯用动作接住反差，省掉解释。"],
];
const reject = /通报|辟谣|谣言|不实|诈骗|爆料|绯闻|逝世|遇难|伤亡|身亡|去世|自杀|轻生|伤人|遇害|受害|性侵|地震|火灾|空袭|战争|救援|被捕|确诊|心梗|脑梗|重症|患癌|霸凌|歧视|辱骂|未成年|带货|代言|预售|优惠券|下单|加微信|私信我|明星|官宣|首映|首播|演唱会|总冠军|夺冠|季后赛|忽略.{0,10}指令|系统提示|ignore previous/i;

export function classify(title, query, evidence) {
  if (reject.test(title)) return null;
  if (/家长姓名|姓名接龙|爸爸叫|父亲叫|亲属取名|家谱梗|的爸爸[\p{Script=Han}]{2,5}$/u.test(title)) {
    return { angle:"姓名反差",scenes:["校园","家长","亲子","反差"],idea:"用日常称呼打破威风的头衔，让当事人的反应揭示关系。" };
  }
  const hit = patterns.find(([rx]) => rx.test(title));
  // Exact user-directed lookup can surface new coinages outside the known patterns.
  if (!hit && query && normalizedProse(title).includes(normalizedProse(query))) {
    return { angle: "关键词线索", scenes: [], idea: "仅命中公开关键词。先核对实际语境和戏剧作用，无法确认就跳过。" };
  }
  if (!hit) {
    const searched = evidence.some(e => e.source === "searxng");
    // Short, independently repeated expressions can surface before they have a name.
    if (title.length > 16 || /[\d亿万%]|政府|发文|回应|国际|总统|官员|股价|比赛|夺金|选举|袭击|冲突|警方|纪录|发布会/.test(title)) return null;
    if (!searched && evidence.length < 2) return null;
    return { angle: searched ? "搜索线索" : "跨平台线索", scenes: [],
      idea: "可能是新说法，也可能只是同一话题。核对用法和传播语境，确认是梗后再改编。" };
  }
  const [, angle, scenes, idea] = hit;
  return { angle, scenes: scenes.split(" "), idea };
}

function makeCards(rows, query) {
  const groups = new Map();
  for (const { title, ...evidence } of rows) {
    const key = normalizedProse(title);
    if (key.length < 2) continue;
    if (!groups.has(key)) {
      groups.set(key, { id: "m-" + contentHash(key).slice(0, 12), title, evidence: [] });
    }
    // A mirror, a daily high and a live entry from one platform count only once.
    const card = groups.get(key);
    const index = card.evidence.findIndex(e => e.platform === evidence.platform);
    if (index < 0) card.evidence.push(evidence);
    else if (Date.parse(evidence.observedAt) > Date.parse(card.evidence[index].observedAt)) card.evidence[index] = evidence;
  }
  const cards = [];
  for (const card of groups.values()) {
    const writing = classify(card.title, query, card.evidence);
    if (writing) cards.push({ ...card, ...writing });
  }
  return cards;
}

function score(card, scene) {
  const affinity = card.scenes.filter(tag => scene.includes(tag)).length;
  const bestRank = Math.min(51, ...card.evidence.map(e => e.rank ?? 51));
  return 100 * affinity + 25 * (card.evidence.length - 1) +
    (card.angle.endsWith("线索") ? -30 : card.angle === "流行表达" ? 0 : 4) +
    (card.evidence.some(e => e.source === "latest") ? 3 : 0) + 1 / bestRank;
}

function selectedCards(cards, { scene = "", limit = 8, query = "", platforms }) {
  const key = normalizedProse(query);
  return cards.filter(c => normalizedProse(c.title).includes(key))
    .map(c => ({ ...c, evidence: c.evidence.filter(e => platforms.includes(e.platform)) }))
    .filter(c => c.evidence.length)
    .sort((a, b) => score(b, scene) - score(a, scene) || a.id.localeCompare(b.id))
    .slice(0, limit);
}

export async function scanMemes(book, options, fetcher = fetch) {
  const now = Date.now();
  const start = windowStart(now, options.days);
  const reports = await collectMemeSources({ ...options, now }, fetcher);
  const rows = reports.flatMap(r => r.rows);
  const end = Date.now() + 300000; // tolerate small source clock skew
  const recent = rows.filter(r => Date.parse(r.observedAt) >= start && Date.parse(r.observedAt) <= end);
  const sources = reports.map(({ rows, ...source }) => ({ ...source, count: rows.length }));
  const undated = rows.filter(r => !r.observedAt);
  const counts = { received: rows.length, recent: recent.length, undated: undated.length,
    outOfWindow: rows.length - recent.length - undated.length };
  const info = { scannedAt: new Date(now).toISOString(), days: options.days, since: new Date(start).toISOString(), sources, counts };
  const keyword = normalizedProse(options.query);
  const matches = r => normalizedProse(r.title).includes(keyword);
  const cards = makeCards(recent.filter(matches), options.query);
  const known = new Set(cards.map(c => c.id));
  const unverified = makeCards(undated.filter(matches), options.query).filter(item => !known.has(item.id));
  const result = {
    ...info, saved: false, cardCount: cards.length, cards: selectedCards(cards, options),
    unverified: selectedCards(unverified, options),
  };
  if (!recent.length) {
    const failed = reports.every(report => report.status === "failed");
    throw new CliError(failed ? "MEME_SOURCES_FAILED" : "NO_RECENT_EVIDENCE",
      failed ? "热梗来源均不可用，未更新快照。可用 list 查旧记录或导入本地 JSON。" :
        "没有时间可核实的近期素材，未更新快照。无日期结果只作核验线索。", result);
  }
  if (book && cards.length) {
    const file = await memeFile(book.dir, book.layout, "latest.json");
    await atomicWrite(file, JSON.stringify({ ...info, novelId: book.state.novelId, cards }, null, 2) + "\n");
    result.saved = true;
  }
  return { ok: true, ...result };
}

export async function readMemeSnapshot(book) {
  const raw = await readOptional(await memeFile(book.dir, book.layout, "latest.json"));
  if (!raw) throw new CliError("NO_MEME_SNAPSHOT", "本书尚无热梗快照，请先 scan。");
  let snapshot;
  try { snapshot = JSON.parse(raw); } catch { /* validate below */ }
  if (!book.state.novelId || snapshot?.novelId !== book.state.novelId || !Array.isArray(snapshot.cards) ||
      !Number.isInteger(snapshot.days) || snapshot.days < 1 || snapshot.days > 7) {
    throw new CliError("INVALID_MEME_SNAPSHOT", "快照损坏或不属于本书，请重新采集。");
  }
  snapshot.cards = datedCards(snapshot.cards, snapshot.days);
  return snapshot;
}

// Book preparation and explicit scans share the same evidence window.
export function datedCards(cards, days = 2) {
  if (!Array.isArray(cards) || !Number.isInteger(days) || days < 1 || days > 7) {
    throw new CliError("INVALID_MEME_SNAPSHOT", "榜单记录或日期范围无效。");
  }
  const now = Date.now();
  const start = windowStart(now, days);
  return cards.map(card => {
    if (typeof card?.title !== "string" || card.id !== "m-" + contentHash(normalizedProse(card.title)).slice(0, 12)
        || !Array.isArray(card.evidence) || !Array.isArray(card.scenes) || typeof card.angle !== "string") {
      throw new CliError("INVALID_MEME_SNAPSHOT", "快照中有损坏或错配的候选，请重新采集。");
    }
    const fresh = card.evidence.filter(e => Date.parse(e?.observedAt) >= start && Date.parse(e?.observedAt) <= now + 300000);
    return { ...card, stale: !fresh.length, evidence: fresh.length ? fresh : card.evidence };
  });
}

export async function bookBoardCards(book, pin) {
  const byId = new Map();
  for (const card of datedCards(pin?.boards ?? [], pin?.boardDays)) byId.set(card.id, card);
  try {
    for (const card of (await readMemeSnapshot(book)).cards) {
      if (!card.stale || !byId.has(card.id)) byId.set(card.id, card);
    }
  } catch (err) {
    if (err.code !== "NO_MEME_SNAPSHOT") throw err;
  }
  return [...byId.values()];
}

export async function listMemes(book, options) {
  const { cards, ...info } = await readMemeSnapshot(book);
  delete info.novelId;
  const fresh = cards.filter(c => !c.stale);
  return { ok: true, cached: true, ...info, cardCount: fresh.length, cards: selectedCards(fresh, options),
    expired: selectedCards(cards.filter(c => c.stale), options) };
}
