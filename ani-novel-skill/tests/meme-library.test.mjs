import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import os from "node:os";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {mkdtemp,mkdir,writeFile,rm,readFile} from "node:fs/promises";
import { buildEntries,familyRows,prepareLibrary,libraryStatus,syncLibrary,localEntries } from "../scripts/lib/meme-library.mjs";
import { scanMemes } from "../scripts/lib/meme-radar.mjs";
import { contentHash } from "../scripts/lib/common.mjs";
import { autoHints,recommend,preferences,recordUsage,usageHistory } from "../scripts/lib/meme-writing.mjs";
import { getLayout,createTransaction } from "../scripts/lib/novel-store.mjs";

async function isolatedHome(t) {
  const dir=await mkdtemp(path.join(os.tmpdir(),"ani-local-memes-"));
  const orig=process.env.ANI_MEME_HOME;
  process.env.ANI_MEME_HOME=dir;
  t.after(async()=>{if(orig===undefined)delete process.env.ANI_MEME_HOME;else process.env.ANI_MEME_HOME=orig;
    if(path.dirname(dir)===path.resolve(os.tmpdir())&&path.basename(dir).startsWith("ani-local-memes-"))await rm(dir,{recursive:true,force:true});});
  return dir;
}

function testBook(home, id = "novel") {
  return { dir:path.join(home,id), layout:getLayout("standard"), state:{novelId:id,nextChapter:1,currentVolume:1} };
}

async function seedLocal(home, rows, createdAt = new Date().toISOString()) {
  const version = "c".repeat(20);
  const dir = path.join(home,version);
  const entries = buildEntries(rows, {});
  await mkdir(dir);
  await writeFile(path.join(home,"current.json"), JSON.stringify({version}));
  await writeFile(path.join(dir,"info.json"), JSON.stringify({version,createdAt,total:entries.length}));
  await writeFile(path.join(dir,"entries.json"), JSON.stringify(entries));
  await writeFile(path.join(dir,"sounds.json"), "{}");
  return version;
}

test("book preparation once, offline relationships, homophones, pinned version, density and usage proof",async t=>{
  const dir=await isolatedHome(t);
  const book=testBook(dir);
  const v="a".repeat(20), other="b".repeat(20);
  const sounds={云:"yun",运:"yun",山:"shan",杉:"shan"};
  const catalog=buildEntries({dict:[{title:"云山",tags:["谐音"]},{title:"组队副本",tags:["游戏"]},{title:"听错了",tags:["听岔"]},{title:"互怼",tags:["吐槽"]}],
    dsh:[{title:"云山",aliases:["山叔"]}],mj:familyRows("小云","| 父亲 | 云山；云长 | 版本不同 |")},sounds);
  const save=async(rel,value)=>writeFile(path.join(dir,rel),JSON.stringify(value));
  await mkdir(path.join(dir,v));
  await save("current.json",{version:v});
  await save(v+"/info.json",{version:v,createdAt:new Date().toISOString(),sqlite:false});
  await save(v+"/entries.json",catalog);await save(v+"/sounds.json",sounds);
  let network=0;const scan=async()=>{network++;return {cards:[]};};
  await prepareLibrary(book,{scan});await prepareLibrary(book,{scan});
  assert.equal(network,1);
  await save("current.json",{version:other});assert.equal((await libraryStatus(book)).version,v);
  for(const query of ["运杉","小云他爹","山叔","yunshan"]){
    const card=(await recommend(book,{query})).cards[0];assert.equal(card.title,"云山");assert.equal(card.sources.length,3);
  }
  const ctx={chapter:1,layers:{chapterCard:"喜剧 机灵 听错了家长姓名 当场互怼 游戏副本"}};
  for(const [style,count] of [["normal",1],["comedy",2],["absurd",3],["off",0]]){
    await preferences(book,{style});const hints=await autoHints(book,ctx);
    assert.equal(hints.length,count);assert.deepEqual(await autoHints(book,ctx),hints);
  }
  await preferences(book,{style:"normal"});
  const [tip]=await autoHints(book,ctx);
  const proof=path.join(dir,"usage.json");
  await writeFile(proof,JSON.stringify([{id:tip.id,quote:"掌柜当场愣住"}]));
  await assert.rejects(recordUsage(book,1,"无证据",proof,createTransaction()),{code:"MEME_PROOF"});
  assert.deepEqual(await usageHistory(book),[]);
  const tx=createTransaction();await recordUsage(book,1,"掌柜当场愣住",proof,tx);
  assert.equal((await usageHistory(book)).length,1);
  assert.equal((await recommend(book,{chapter:2,layers:ctx.layers})).reason,"cooldown");
  assert.equal((await recommend(book,{chapter:4,layers:ctx.layers})).cards.some(c=>c.id===tip.id),false);
  await tx.rollback();assert.deepEqual(await usageHistory(book),[]);
  assert.equal((await recommend(book,{scene:"葬礼上的误会"})).reason,"protected_scene");
  assert.equal(network,1);
});

test("first download failure leaves a usable novel, offline preparation never retries, later binding needs no re-init", async t => {
  const home = await isolatedHome(t);
  const guard = path.join(home,"deny.cjs");
  const log = path.join(home,"attempts");
  await writeFile(guard, "globalThis.fetch=()=>{require('node:fs').appendFileSync(process.env.LOG_FILE,'x');throw Error('unavailable')};");
  const run = (cli,args,error) => {
    const bin=fileURLToPath(new URL("../scripts/"+cli+"_cli.mjs",import.meta.url));
    const result=spawnSync(process.execPath,["--require",guard,bin,...args],{
      encoding:"utf8",env:{...process.env,LOG_FILE:log},
    });
    const data=JSON.parse(result.status===0 ? result.stdout : result.stderr);
    assert.equal(result.status===0,!error,JSON.stringify(data));
    if (error) assert.equal(data.code,error);
    return data;
  };
  const dir=path.join(home,"first");
  const book=run("novel",["init",dir,"--layout","standard","--prepare-memes"]);
  assert.equal(book.ok,true);
  assert.equal(book.memeLibrary.ready,false);
  assert.equal(book.memeLibrary.code,"LIBRARY_DOWNLOAD");
  const attempts=await readFile(log,"utf8");
  assert.ok(attempts.length);
  const state=await readFile(path.join(dir,"novel-state.yaml"),"utf8");
  assert.equal(run("meme",["status",dir]).ready,false);
  run("meme",["prepare",dir,"--offline"],"NO_LIBRARY");
  assert.equal(run("meme",["recommend",dir,"--scene","喜剧 斗嘴"]).reason,"no_local_library");
  assert.equal(run("novel",["init",path.join(home,"second"),"--prepare-memes","--offline"]).memeLibrary.code,"NO_LIBRARY");
  const version=await seedLocal(home,{dict:[{title:"空耳戏",tags:["谐音"]}]});
  assert.equal(run("meme",["prepare",dir,"--offline"]).version,version);
  assert.equal(run("meme",["prepare",dir]).reused,true);
  assert.equal(run("meme",["recommend",dir,"--query","空耳戏"]).cards[0].title,"空耳戏");
  assert.equal(await readFile(path.join(dir,"novel-state.yaml"),"utf8"),state);
  assert.equal(await readFile(log,"utf8"),attempts);
});

test("a partial sync keeps both version pointers and the old catalogue, a new book can reuse it", async t => {
  const home=await isolatedHome(t);
  const version=await seedLocal(home,{dict:[{title:"当场听岔",tags:["听错"]}]},"2000-01-01T00:00:00Z");
  const book=testBook(home);
  await prepareLibrary(book,{offline:true});
  const pin=path.join(book.dir,book.layout.memeRadarDir,"library.json");
  const before=await readFile(pin,"utf8");
  const current=path.join(home,"current.json");
  const original=await readFile(current,"utf8");
  let attempts=0;
  t.mock.method(globalThis,"fetch",async url=>{
    if (url.endsWith("memes.db")) {
      attempts++;
      return new Response("",{status:503});
    }
    return new Response("source");
  });
  await assert.rejects(syncLibrary(), err=>err.code==="LIBRARY_DOWNLOAD" && err.details[0].key==="dsh");
  assert.equal(attempts,2);
  await assert.rejects(prepareLibrary(book,{refresh:true}),{code:"LIBRARY_DOWNLOAD"});
  assert.equal(await readFile(pin,"utf8"),before);
  assert.equal(await readFile(current,"utf8"),original);
  const another=testBook(home,"another");
  const prepared=await prepareLibrary(another,{scan:async()=>{throw Error("offline");}});
  assert.equal(prepared.version,version);
  assert.equal(prepared.warnings.length,2);
  assert.equal((await localEntries(book)).entries[0].title,"当场听岔");
  assert.equal((await localEntries(another)).entries[0].title,"当场听岔");
  assert.equal((await prepareLibrary(another)).reused,true);
  assert.equal(attempts,6);
});

test("expired saved boards cannot become automatic suggestions, timeless catalogue entries remain available",async t=>{
  const home=await isolatedHome(t);
  await seedLocal(home,{dict:[{title:"隔墙猜字",tags:["谐音"]}]});
  const book=testBook(home);
  const fromFile=path.join(home,"items.json");
  await writeFile(fromFile,JSON.stringify({observedAt:new Date().toISOString(),items:[
    {platform:"douyin",title:"工位摸鱼的尴尬",url:"https://www.douyin.com/video/1"},
  ]}));
  const scan=()=>scanMemes(null,{fromFile,platforms:["douyin"],days:1});
  await prepareLibrary(book,{scan});
  const target=path.join(book.dir,book.layout.memeRadarDir,"library.json");
  const pin=JSON.parse(await readFile(target,"utf8"));
  assert.equal(pin.boardDays,1);
  const ctx={chapter:1,layers:{chapterCard:"轻喜剧，职场摸鱼被抓，尴尬地打趣。"}};
  assert.equal((await autoHints(book,ctx)).length,1);
  const [manual]=(await recommend(book,ctx)).cards;
  assert.equal(manual.evidence[0].platform,"douyin");
  assert.equal(manual.evidence[0].source,"import");
  assert.equal(manual.evidence[0].observedAt,pin.boards[0].evidence[0].observedAt);
  assert.doesNotMatch(JSON.stringify(await autoHints(book,ctx)),/douyin|https:|observedAt/);
  pin.boards[0].evidence[0].observedAt="2001-01-01T00:00:00Z";
  await writeFile(target,JSON.stringify(pin));
  assert.deepEqual(await autoHints(book,ctx),[]);
  assert.equal((await recommend(book,{query:"隔墙猜字"})).cards[0].title,"隔墙猜字");
});

test("a partially copied version directory must not replace a working shared index", async t=>{
  const home=await isolatedHome(t);
  const old=await seedLocal(home,{dict:[{title:"完整索引"}]});
  const characters="| [云山](云山.md) |";
  t.mock.method(globalThis,"fetch",async url=>new Response(url.endsWith("characters/README.md") ? characters : "part"));
  const fingerprints=[contentHash(characters),...Array(6).fill(contentHash("part"))];
  const version=contentHash("ani-library-2\n"+JSON.stringify(fingerprints)).slice(0,20);
  const broken=path.join(home,version);
  await mkdir(broken);
  await writeFile(path.join(broken,"info.json"),JSON.stringify({version,total:1}));
  const pointer=path.join(home,"current.json");
  const original=await readFile(pointer,"utf8");
  await assert.rejects(syncLibrary(),{code:"INVALID_LIBRARY"});
  assert.equal(await readFile(pointer,"utf8"),original);
  await writeFile(path.join(broken,"entries.json"),"[]");
  await assert.rejects(syncLibrary(),{code:"INVALID_LIBRARY"});
  assert.equal((await libraryStatus()).version,old);
  assert.equal((await localEntries()).entries[0].title,"完整索引");
});

test("match the speaking character and scene, ignore incidental family words and reject unrelated proof", async t=>{
  const home=await isolatedHome(t);
  const book=testBook(home);
  await seedLocal(home,{mj:familyRows("云朵","| 父亲 | 云山 | 甲 |\n| 母亲 | 周青 | 乙 |"),
    dict:[{title:"反问一句",tags:["反问"]},{title:"自嘲工资",tags:["职场","工资"]}]});
  await prepareLibrary(book,{offline:true});
  const cast=[{name:"阿宁",content:"机灵，爱接梗"},{name:"老方",content:"沉默寡言"}];
  const layers={chapterCard:"轻喜剧 阿宁在家长会登记母亲姓名，同学反问。",characters:cast};
  const matched=await recommend(book,{layers});
  assert.equal(matched.cards[0].title,"周青");
  assert.equal(matched.cards[0].detail.character,25);
  const ctx={chapter:1,layers};
  const hints=await autoHints(book,ctx);
  assert.match(hints[0].idea,/阿宁.*母亲/);
  assert.doesNotMatch(JSON.stringify(hints),/云朵|周青|云山|老方/);
  const byRole=await recommend(book,{query:"云朵的爸爸叫什么",scene:"家长会签到，阿宁和同学斗嘴",layers:{characters:cast}});
  assert.equal(byRole.cards[0].title,"云山");
  assert.match(byRole.cards[0].idea,/阿宁.*父亲的姓.*同学/);
  assert.doesNotMatch(byRole.cards[0].idea,/云朵|云山|周青/);
  assert.deepEqual(await autoHints(book,{chapter:1,layers:{...layers,brief:"禁止玩梗"}}),[]);
  const changed=await autoHints(book,{chapter:1,layers:{...layers,characters:[{name:"阿宁",content:"不苟言笑"}]}});
  assert.ok(!changed.length || changed[0].score<hints[0].score);
  for (const scene of ["父亲回家了","职场晋升","葬礼上同学互怼","关键揭谜，开会打趣"]) {
    assert.deepEqual((await recommend(book,{layers:{characters:cast},scene})).cards,[]);
  }
  const work=await recommend(book,{layers:{characters:cast},scene:"阿宁被老板叫去加班，轻松打趣"});
  assert.match(work.cards[0].idea,/阿宁.*工钱.*老板/);
  await autoHints(book,ctx);
  const report=path.join(home,"proof.json");
  const text="## 第1章 迟来的签到\n\n阿宁把笔递过去。";
  const good={id:hints[0].id,quote:"阿宁把笔递过去"};
  for (const raw of ["{",JSON.stringify([{...good,quote:"迟来的签到"}]), JSON.stringify([good,good]),
    JSON.stringify([good,{...good,id:hints[1].id}]),JSON.stringify([{...good,id:"m-000000000000"}])]) {
    await writeFile(report,raw);
    await assert.rejects(recordUsage(book,1,text,report,createTransaction()),{code:"MEME_PROOF"});
  }
  await preferences(book,{style:"off"});
  await writeFile(report,JSON.stringify([good]));
  await assert.rejects(recordUsage(book,1,text,report,createTransaction()),{code:"MEME_PROOF"});
  assert.deepEqual(await usageHistory(book),[]);
});
