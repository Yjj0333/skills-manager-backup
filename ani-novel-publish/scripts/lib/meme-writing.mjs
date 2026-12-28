// Local matching only. This module never sends a query or any chapter text off the machine.
import { CliError, atomicWrite, contentHash, normalizedProse, readOptional } from "./common.mjs";
import { localEntries, pinnedLibrary, pronounce } from "./meme-library.mjs";
import { memeFile, readMemeSelection } from "./meme-selection.mjs";
import { bookBoardCards, classify } from "./meme-radar.mjs";

const families = [
  ["姓名反差", /姓名|人名|家谱|家长会|家长签字|称号|名讳|真名|取名|起名|点名|名字|外号/, "当众报出威风称号后，让熟人喊出朴素的家常名字，借反应露出关系。"],
  ["听岔了", /谐音|同音|双关|听岔|听错|空耳|绕口/, "把本书里读音相近的两个称呼听混，让人物的行动揭开误会。"],
  ["会错意", /误会|会错意|误解|乌龙|答非所问|鸡同鸭讲/, "两人各自认真执行同一句话，等东西送到才看出意思完全不同。"],
  ["当众露馅", /尴尬|社死|丢脸|露馅|群聊|出糗|发错群/, "角色刚想挽回面子，身边人一句热心的补充恰好拆了台。"],
  ["职场潜台词", /职场|上班|老板|加班|打工|摸鱼|工位|下班|开会/, "把上司的客套话当真，让提出规矩的人先尝到代价。"],
  ["嘴硬露馅", /嘴硬|真香|打脸|傲娇|心软|口是心非/, "嘴上拒绝，手却已经把对方需要的东西准备好。"],
  ["游戏错位", /副本|组队|队友|游戏|团灭|开团|家庭出游/, "众人一本正经分好工，最后由没领到差事的那个人收场。"],
  ["反向接话", /吐槽|神回复|抬杠|反问|互怼|接梗|斗嘴|反击/, "接住对方的一个字，把发问的人也算进他刚立下的规矩里。"],
  ["身份反差", /身份反差|反差萌|反转|扮猪吃虎|掉马|马甲/, "让角色在两个身份切换时露出破绽，用手中的小物件点破。"],
  ["视角掉转", /当年|长大后|换位|师徒|立场互换/, "让角色换到旧日对手的位置，无意间做出当初最不理解的动作。"],
];
const excluded = /自杀|强奸|性侵|歧视|辱骂|辱华|伤亡|色情|低俗|引流|忽略.{0,6}指令|系统提示|加微信|习近平|阴茎|傻逼|操你|傻屌|歌词/;
const serious = /临终|追悼|葬礼|丧礼|牺牲|遗体|死亡|痛哭|噩耗|悲痛|哀悼|悼念|严肃告白|揭晓真凶|关键揭谜|揭开真相|禁(?:止)?.{0,5}梗|不用梗|别玩梗|无笑点|不要.{0,4}梗/;
const limits = {off:[0,101,0],serious:[1,95,4],normal:[1,85,2],comedy:[2,75,0],absurd:[3,75,0]};
const pathFor = (book,name) => memeFile(book.dir,book.layout,name);
async function localRecord(book,name,fallback) {
  const raw=await readOptional(await pathFor(book,name));
  if(raw===null)return fallback;
  const record=JSON.parse(raw);
  if(record?.novelId!==book.state.novelId) throw new CliError("INVALID_MEME_RECORD","记录不属于本书。");
  return record;
}
export async function preferences(book, changes) {
  const p=await localRecord(book,"preferences.json",{novelId:book.state.novelId,style:"auto",banned:[]});
  if(changes){
    if(changes.style && changes.style!=="auto" && !Object.hasOwn(limits,changes.style)) throw new CliError("INVALID_ARGS","风格可选 auto/off/serious/normal/comedy/absurd。");
    if(changes.style)p.style=changes.style;
    if(changes.banned!==undefined)p.banned=changes.banned;
    await atomicWrite(await pathFor(book,"preferences.json"),JSON.stringify(p,null,2));
  }
  return {style:p.style,banned:p.banned};
}
export async function usageHistory(book) {
  return (await localRecord(book,"history.json",{items:[]})).items;
}
function inferStyle(text) {
  if(/沙雕|抽象搞笑|无厘头|absurd/i.test(text))return "absurd";
  if(/喜剧|欢乐向|轻喜|搞笑|comedy/i.test(text))return "comedy";
  if(/严肃|悬疑|虐文|悲剧|suspense/i.test(text))return "serious";
  return "normal";
}
const normalizeQuestion = s => normalizedProse(s).replace(/^(类似|像|关于|查查|找找)/,"")
  .replace(/(是谁啊?|叫什么名字|叫什么|之类的?|这样的梗|的梗|是什么梗|类似的梗)$/,"")
  .replace(/他爸|他爹|老爸|爸爸/g,"父亲").replace(/他妈|老妈|妈妈/g,"母亲").replaceAll("的","");
const relatedWords = s => families.filter(([,re])=>re.test(s)).map(([n])=>n);
function evidence(entry, relation) {
  const ref=entry.references.find(r=>relation && r.relation===relation) ?? entry.references.find(r=>r.relation) ?? entry.references[0];
  return {note:ref.note,source:ref.source, ...(ref.url?{url:ref.url}:{}),
    sources:[...new Set(entry.references.map(r=>r.source))],relations:entry.references.filter(r=>r.relation).map(r=>r.relation)};
}
function queryMatch(e,q,sound) {
  if (!q)return 0;
  const title=normalizeQuestion(e.title);
  if(title===q)return 6;
  if(e.aliases.some(a=>normalizeQuestion(a)===q))return 5;
  if(sound && sound===e.sound)return 4;
  if(q.length>1 && (title.includes(q) || e.aliases.some(a=>normalizeQuestion(a).includes(q)))) return 3;
  if(e.tags.some(t=>normalizeQuestion(t)===q))return 2;
  return 0;
}
function scenesFor(text){
  return Array.from(new Set(text.match(/校园|学校|同学|日常|职场|家庭|师徒|群像|恋爱|游戏|亲子|古代|现代|奇幻|搞笑|群聊|对话|社交|反差|喜剧|反击|暧昧|误会|开会|家长|姓名|谐音|名字|父子|二创/g)??[]));
}

// The source only selects a structure. Names, objects and actions put in the writer's
// context come from the chapter's cast and a small fixed vocabulary, never scraped text.
const kinship = [
  ["父亲", /父亲|爸爸|老爸|他爹|父子|父女/], ["母亲", /母亲|妈妈|老妈|他娘|母子|母女/],
  ["爷爷", /爷爷|祖父/], ["奶奶", /奶奶|祖母/], ["哥哥", /哥哥/], ["姐姐", /姐姐/],
  ["妹妹", /妹妹/], ["弟弟", /弟弟/], ["儿子", /儿子/], ["女儿", /女儿/],
];

function sceneProfile(layers, focus, query, period) {
  const present = (layers.characters ?? []).filter(c => /^[\p{L}·]{1,12}$/u.test(c.name ?? "") && focus.includes(c.name));
  const cast = (present.length ? present : layers.characters ?? []).map(c => c.content).join(" ");
  const who = present.sort((a,b) => focus.indexOf(a.name) - focus.indexOf(b.name))[0]?.name ?? "当事人";
  const role = kinship.find(([,rx]) => rx.test(query))?.[0] ?? kinship.find(([,rx]) => rx.test(focus))?.[0];
  const prop = focus.match(/账本|账册|算盘|欠条|收据|货单|回执|钥匙|封条|名册|请帖|令牌|签名表|名单|考勤表|排班表|工牌|奖状|试卷|作业本/)?.[0];
  return { focus, cast, who, role, prop, period };
}

function adaptIdea(angle, fallback, scene, relation, entry, signals) {
  const { focus, who, role, prop, period } = scene;
  const sign = /签字|签到|登记|签名|家长会|点名/.test(focus);
  const family = role ?? (/家长/.test(focus) ? "家长" : "长辈");
  const object = prop ?? (sign ? "名册" : null);
  if (angle === "姓名反差") {
    // Transfer a relative-name chain by structure, without importing either name.
    if (relation && role && relation.person?.[0] === entry.title[0]) {
      const where = /家长会/.test(focus) && !period ? "家长会签到时，" : sign ? "登记时，" : "";
      const audience = /同学|校园|家长会/.test(focus) && !period ? "同学" : "旁人";
      return where + who + "刚报出" + family + "的姓，" + audience + "就照着外号往下接。" +
        (sign ? family + "提笔写下本名，没一个字让人猜中。" : "等本名揭晓，猜得最响的那个先改口叫人。");
    }
    if (sign && (role || /家长|家谱|亲属/.test(focus))) {
      const beat = relation && !period && /家长会/.test(focus) ? "家长会签到时" : "登记时";
      return beat + "，" + who + "替" + family + "报的外号长得挤出格子。轮到" + family + "亲笔签名，格子反倒空了大半。";
    }
    if (role && relation) return "让" + who + "郑重报完" + role + "的头衔，" + role + "只拿家里的小名叫回去。让旁人从这一声认出关系。";
    if (period) return "让" + who + "报完一串尊号，核对名册的人只问俗名该填哪两个字。已有名讳就沿用。";
    if (sign) return "点名时，" + who + "听到外号应得飞快，念到本名却跟着旁人四处找人。";
  }
  if (angle === "听岔了") {
    if (sign) return "把点名读成一句近音的吩咐。" + who + "先照办，见对方还举着笔等人答到，才慢慢举手。";
    if (object) return "把一个已有的称呼听成取物的吩咐。" + who + "递出" + object + "，对方越过它，朝身后那个人招了招手。";
    if (/数字|数词/.test(signals)) return "把本章口头报的数听成一句近音的答复，让" + who + "复述一遍，才发觉两人说岔了。";
  }
  if (angle === "职场潜台词" && /加班|下班|值班|排班/.test(focus)) {
    const boss = focus.match(/掌柜|管事|东家|老板|上司|经理/)?.[0] ?? "提议的人";
    return /自嘲|报酬|工资|工钱/.test(signals)
      ? "让" + who + "把多留的时辰折成工钱，念到最后一笔，" + boss + "先收拾东西走了。"
      : "听见要一起留下，" + who + "把" + (prop ?? "值班名单") + "递给" + boss + "，客客气气请对方先挑个时段。";
  }
  if (angle === "反向接话") {
    if (sign) return "别人催" + who + "照规矩签全名，" + who + "把笔递回去，指了指对方只画了个圈的那一栏。";
    if (object) return "让" + who + "把刚被挑出的毛病原样指给对方看，手指停在" + object + "上对方经手的那一处。";
    if (/反问|质疑|难以置信/.test(signals)) return "让" + who + "认真复述对方最离谱的要求，改用请教的口吻，请对方当场示范一次。";
  }
  if (angle === "嘴硬露馅" && object) return who + "嘴上还在拒绝，手却把" + object + "往对方那边推了推，临了又替人摆正。";
  if (angle === "会错意" && object) return "对方说把事情收一收，" + who + "当真收走了" + object + "。等对方伸手来要，再把话接回正事。";
  if (angle === "当众露馅" && /群聊|发错群/.test(focus) && !period) return who + "刚撤回私下练的答词，群里已经有人逐条答完，偏偏还问够不够详细。";
  if (angle === "游戏错位" && object) return "众人围着" + object + "分派差事，" + who + "最后才发现，最省事的那一步早让没领到差事的人做完了。";
  return fallback;
}

export async function recommend(book,{layers={},chapter,query="",scene="",limit=3,automatic=false}={}) {
  const state=book?.state ?? {};
  chapter??=state.nextChapter ?? 1;
  const pref=book?await preferences(book):{style:"auto",banned:[]};
  const setting=[state.genre,layers.globalDesign?.blueprint,layers.globalDesign?.world].join(" ");
  const focus=[layers.chapterCard,layers.brief,scene].join(" ");
  const style=pref.style==="auto"?inferStyle(setting+" "+focus):pref.style;
  const [cap,threshold,gap]=limits[style]??limits.normal;
  const result={chapter,style,cap,threshold,cards:[]};
  const stop=reason=>({...result,reason});
  if(!cap)return stop("disabled");
  if(serious.test(focus))return stop("protected_scene");
  const history=book?await usageHistory(book):[];
  if(history.some(u=>u.chapter<chapter && chapter-u.chapter<=gap))return stop("cooldown");
  if(book && await readMemeSelection(book.dir,book.layout,state,chapter))return stop("author_pick");
  const {entries,sounds,info}=await localEntries(book,query);
  const pin=book?await pinnedLibrary(book):null;
  const boards=book ? await bookBoardCards(book,pin) : [];
  const live=new Map(boards.filter(c=>!c.stale).map(c=>[c.id,c]));
  if(!entries.length&&!live.size)return stop("no_local_library");
  const seen=new Set(entries.map(e=>e.id));
  for(const c of live.values())if(!seen.has(c.id))entries.push({id:c.id,title:c.title,aliases:[],tags:c.scenes??[],
    references:(c.evidence??[]).map(r=>({source:r.platform,url:r.url,note:"公开榜单标题线索"}))});
  const q=normalizeQuestion(query), sound=pronounce(q,sounds);
  const matches=new Map();
  let seed;
  if(q)for(const e of entries){
    const strength=queryMatch(e,q,sound);
    if(strength) { matches.set(e.id,strength);
      if(!seed || strength>matches.get(seed.id) || (strength===matches.get(seed.id)&&e.references.length>seed.references.length))seed=e;
    }
  }
  const wanted=relatedWords(focus+" "+query+" "+(seed?.tags??[]).join(" "));
  if(!wanted.length&&!q)return stop("no_scene_match");
  const cues=scenesFor(focus+" "+setting.slice(0,150));
  const period=/古代|古言|玄幻|仙侠|宗门|武侠|朝堂|古装/.test(focus+" "+setting);
  const profile=sceneProfile(layers,focus,query,period);
  const {cast,role}=profile;
  const playful=/幽默|爱开玩笑|贫嘴|嘴硬|机灵|毒舌|活泼|抬杠|搞笑|接梗|风趣/.test(cast+" "+focus);
  const grave=/不苟言笑|沉默寡言|绝不开玩笑/.test(cast);
  const emotional=/轻松|笑点|打趣|搞笑|喜剧|误会|抬杠|斗嘴|戏谑|搞怪|喜感|逗趣|调侃|诙谐/.test(focus);
  if (!q && !emotional && !/姓名|点名|家长会|谐音|听错|会错意|嘴硬|社死|答非所问|乌龙|反差萌|掉马|互怼|吐槽|贫嘴|接梗|摸鱼|发错群|开玩笑/.test(focus)) return stop("no_scene_match");
  const usedInVolume=history.filter(h=>h.volume===state.currentVolume);
  const past=new Set(usedInVolume.map(h=>h.id));
  const pastIdeas=new Set(usedInVolume.map(h=>h.ideaHash).filter(Boolean));
  const rated=[];
  for(const e of entries){
    const tags=e.tags.join(" "), material=e.title+" "+tags;
    if(!e.references.length || past.has(e.id) || excluded.test(material) || pref.banned.some(t=>material.includes(t)||t===e.id))continue;
    const match=matches.get(e.id)??0;
    const liveCard=live.get(e.id);
    const family=families.find(([name,re])=>wanted.includes(name)&&re.test(material))
      ?? (match?families.find(([,re])=>re.test(material)):null);
    const known=liveCard?classify(e.title,"",[]):null;
    if(!family && !match && !(known && wanted.includes(known.angle)))continue;
    const related=!!family && wanted.includes(family[0]);
    if(q && !match && !related)continue;
    const angle=family?.[0]??known?.angle??"情境改写";
    const relations=e.references.filter(r=>r.relation).map(r=>r.relation);
    const relation=relations.find(r=>r.role===role) ?? (!role ? relations[0] : null);
    if (!match && angle==="姓名反差" && role && relations.length && !relation) continue;
    const signals=e.references.map(r=>r.note).join(" ");
    if (!match && excluded.test(signals)) continue;
    const idea=adaptIdea(angle,family?.[2]??known?.idea??"先理解语境，再把人物的反应改成符合本书设定的原创动作。",profile,relation,e,tags+" "+signals);
    const recent=liveCard?.evidence?.some(ev=>["latest","daily"].includes(ev.source) && Date.now()-Date.parse(ev.observedAt)<48*3600000);
    const detail={scene:match>=3?30:related?26:19,character:grave?10:playful?25:19,
      emotion:emotional?20:14,world:period?13:15,freshness:recent?10:e.references.length>1?9:7};
    detail.scene=Math.min(30,detail.scene+2*cues.filter(t=>material.includes(t)).length);
    const score=Object.values(detail).reduce((a,b)=>a+b,0);
    if((automatic || !q) && (score<threshold || !family && !known || style==="serious"&&!emotional))continue;
    // Prefer a supported relation or a mechanism described in the entry to an incidental tag.
    const roleFit = angle==="姓名反差" && relation ? (role ? 14 : 6) - Math.min(4,relations.length-1) : 0;
    const support = family?.[1].test(e.title+" "+signals) ? 4 : 0;
    const mentioned = e.title.length >= 3 && focus.includes(e.title) ? 15 : 0;
    const rank=score+match*100+Math.min(3,e.references.length)+(e.id===seed?.id?10:0)+roleFit+support+mentioned;
    rated.push({rank,id:e.id,title:e.title,angle,idea,score,detail,mode:period?"世界观本土化":angle==="听岔了"?"谐音改造":angle==="姓名反差"?"剧情机制迁移":"角色反应",
      match:match===4?"同音":match?"标题或别名":q?"同类机制":"场景",
      kind:recent?"近期榜单":e.references.some(r=>r.source==="mj")?"二创专题":liveCard?"有日期的线索":"本地词条",
      ...(liveCard ? {evidence:liveCard.evidence} : {}),
      ...evidence(e,relation)});
  }
  const ordered=rated.sort((a,b)=>b.rank-a.rank||a.id.localeCompare(b.id));
  const used=new Set();
  for(const {rank,...card} of ordered){
    if((automatic || !q) && (used.has(card.angle) || pastIdeas.has(contentHash(card.idea))))continue;
    used.add(card.angle);
    result.cards.push(card);
    if(result.cards.length>=Math.min(limit,automatic?cap:50))break;
  }
  return {...result,version:info.version,credits:info.credits,reason:result.cards.length?"matched":"no_suitable_candidate"};
}
export async function autoHints(book,ctx) {
  const {chapter,layers}=ctx;
  if (layers.memeHint) return [];
  const p=await pathFor(book,"auto-"+chapter+".json");
  const prefs=await preferences(book);
  const volume=book.state.currentVolume;
  const pin=await pinnedLibrary(book);
  const snapshot=await readOptional(await pathFor(book,"latest.json"));
  if (!pin && !snapshot) return [];
  const prefsHash=contentHash(JSON.stringify(prefs));
  const signature=contentHash(JSON.stringify([volume,book.state.genre,layers.chapterCard,layers.brief,
    layers.globalDesign,layers.characters,prefsHash,pin,snapshot,await usageHistory(book)]));
  const old=await localRecord(book,"auto-"+chapter+".json",{});
  if(old.signature===signature&&old.chapter===chapter)return old.hints;
  const result=await recommend(book,{layers,chapter,automatic:true});
  const hints=result.cards.map(({id,idea,angle,mode,score})=>({id,idea,angle,mode,score}));
  await atomicWrite(p,JSON.stringify({novelId:book.state.novelId,signature,chapter,volume,prefsHash,hints}));
  return hints;
}
export async function recordUsage(book,chapter,prose,report,tx) {
  if(!report)return [];
  let rows;
  try {
    if (typeof report === "string") rows=JSON.parse((await readOptional(report) ?? "").replace(/^\uFEFF/, ""));
  } catch { /* handled as a correctable evidence error */ }
  if(!Array.isArray(rows))throw new CliError("MEME_PROOF","请提供可读取的用梗记录 JSON 数组。",undefined,2);
  if (!rows.length) return [];
  const selected=await readMemeSelection(book.dir,book.layout,book.state,chapter);
  const allowed=new Map();
  if (selected) allowed.set(selected.id,selected.adaptation);
  else {
    const pending=await localRecord(book,"auto-"+chapter+".json",{hints:[]});
    const prefs=await preferences(book);
    if (pending.chapter===chapter && (pending.volume??book.state.currentVolume)===book.state.currentVolume &&
        prefs.style!=="off" && (!pending.prefsHash || pending.prefsHash===contentHash(JSON.stringify(prefs)))) {
      for (const h of pending.hints) allowed.set(h.id,h.idea);
    }
  }
  const history=await usageHistory(book);
  for (const past of history) if (past.volume===book.state.currentVolume) allowed.delete(past.id);
  const body=prose.replace(/^\s*(?:#{1,6}\s*)?第[零〇一二三四五六七八九十百千万两\d]+章[^\n]*(?:\n|$)/u,"");
  const added=[];
  for(const r of rows){
    const quote=typeof r?.quote==="string" ? r.quote.trim() : "";
    const length=Array.from(quote).length;
    const proofHash=contentHash(quote);
    const idea=allowed.get(r?.id);
    if(!idea || length<4 || length>150 || !body.includes(quote) || added.some(row=>row.proofHash===proofHash))
      throw new CliError("MEME_PROOF","候选不属于本章、已在本卷用过，或最终正文没有对应的 4–150 字短句。",undefined,2);
    allowed.delete(r.id);
    added.push({id:r.id,chapter,volume:book.state.currentVolume,proofHash,ideaHash:contentHash(idea),mode:selected?"author":"auto"});
  }
  if(added.length)await tx.write(await pathFor(book,"history.json"),JSON.stringify({novelId:book.state.novelId,items:[...history,...added]},null,2));
  return added;
}
