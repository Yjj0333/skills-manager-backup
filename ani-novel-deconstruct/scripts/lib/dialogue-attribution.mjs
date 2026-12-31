// Local cues for a first reading, never a prediction of who actually spoke.
// Keep the evidence window on the reader's side of the current line.
const reasons = {
  ambiguous_reference: "相邻动作涉及多人，核对代词或同姓称呼能否唯一指人",
  frame_switch: "回忆或转述隔开发言，核对是否已接回当前场景",
  voice_channel: "心声、传音或动物发声后插入动作，核对声音来源和听者",
  listener_action: "两句之间视线或动作转向别人，核对是听者接话还是原人续说",
  multiple_speakers: "多人被问或接连点人回答，核对下一句由谁接话",
  interjection: "两人交谈后突现反驳或插话，核对发言方是否切换",
};

const voice = /心声|心音|传音|密语|兽语|脑(?:海|子)里.{0,8}(?:响|声)|听(?:见|懂).{0,8}(?:它|兽|鸟|叫声)/u;
const speaking = /开口|插(?:了?一?句|了?个)?(?:嘴|话)|抢(?:着说|答)|接(?:着说|话|口|过话)|打断|传音|问道|说(?:道|话)|(?:答|道|问|说|喊|骂|嚷|应|反驳|嘀咕|出声|吩咐)[。：:]?$/u;
const gaze = /顺着.{1,12}(?:看|望|瞧)|(?:看|望|瞧|转|指)向|循声|目光.{0,6}(?:移|落|转)|(?:听罢|听完|闻言).{0,10}(?:抬|低|转|看|望)/u;
const pronoun = /^(?:她|他|它|对方|那人|那个人)(?!们|俩)/u;
const abrupt = /^(?:等等|等一下|慢着|打住|且慢|住口|胡说|不对|凭什么|怎么可能|谁说的|我不同意|我反对)[，,！!？?]|^(?:那|可|可是).{0,8}(?:还得|怎么|凭什么|哪能|不就).{0,16}[！!？?]/u;

function speakerTag(speech) {
  return speech ? speech.paragraph.replace(speech.segment, "").trim() : "";
}

// Recognize only simple explicit subjects here. Do not turn objects of a
// question or names mentioned inside a quotation into additional speakers.
function subject(tag, names) {
  if (!tag || pronoun.test(tag)) return undefined;
  return names.find((name) => tag.startsWith(name))
    ?? tag.match(/^([\p{Script=Han}]{2,4}?)(?:反问|追问|问道|说道|答道|说|问|答|喊|道)[：:。]?$/u)?.[1];
}

// A leading form of address identifies a listener, not necessarily the speaker.
function address(inner) {
  return inner.match(/^([\p{Script=Han}]{1,5})[，,]/u)?.[1]
    ?.replace(/(.{2,})(?:哥|姐|叔|姨|爷|婶|师傅|师父|先生|小姐)$/u, "$1");
}

function ambiguousReference(action, tag, names) {
  const clause = tag || action.split(/[，,。！？]/u).filter(Boolean).at(-1) || "";
  if (!pronoun.test(clause) && !/^.(?:师傅|老师|掌柜|先生|小姐|大夫|总|哥|姐)/u.test(clause)) return false;
  const actors = [];
  let rest = action;
  for (const name of names) {
    if (!rest.includes(name)) continue;
    actors.push(name);
    rest = rest.replaceAll(name, " ");
  }
  if (!pronoun.test(clause)) {
    return actors.filter((n) => n[0] === clause[0] && !clause.startsWith(n)).length >= 2;
  }
  return actors.length >= 2
    || /(?:递给|交给|推给|塞给|扶住|拉住|拦住|挽着).{1,6}[，,。]/u.test(action)
    || /(?:两人|二人|两位|他俩|她俩|两兄弟|父子俩|姐妹俩)/u.test(action);
}

export function findDialogueAttributionHints(paragraphs, speechByParagraph, names = []) {
  const hints = [];
  // Match longer aliases first and count a repeated name once.
  const people = [...new Set(names)].filter((n) => typeof n === "string" && n.length >= 2)
    .sort((a, b) => b.length - a.length);
  for (const [index, speeches] of speechByParagraph) {
    // Same-paragraph exchanges have their own diagnostics. A short action/tag
    // may count as "bare" for rhythm, but still clearly identifies a speaker.
    if (index < 2 || speeches.length !== 1) continue;
    const [{ segment, inner }] = speeches;
    const tag = speakerTag(speeches[0]);
    const previous = paragraphs[index - 2];
    const last = speechByParagraph.get(index - 1)?.at(-1);
    const prior = speechByParagraph.get(index - 2)?.at(-1);
    const add = (kind, from) => hints.push({
      kind, fromParagraphIndex: from, paragraphIndex: index, quote: segment, reason: reasons[kind],
    });

    if (!last && ambiguousReference(previous, tag, people)) {
      add("ambiguous_reference", index - 1);
      continue;
    }
    if (tag && last && prior && ambiguousReference(speakerTag(prior) + " " + speakerTag(last), tag, people)) {
      add("ambiguous_reference", index - 2);
      continue;
    }
    if (tag) continue;
    if (!last) {
      if (!prior || speaking.test(previous) || /[：:]$/u.test(previous)) continue;
      if (/想起|忆起|记起|回忆|回想|记忆里|耳边又响起/u.test(previous)) {
        add("frame_switch", index - 2);
        continue;
      }
      const source = speakerTag(prior);
      const intro = paragraphs[index - 4] ?? "";
      if (voice.test(source) || (!source && voice.test(intro))) {
        add("voice_channel", voice.test(source) ? index - 2 : index - 3);
      } else if (gaze.test(previous) && !address(inner) && !/[？?]$/u.test(prior.inner)) {
        add("listener_action", index - 2);
      }
      continue;
    }

    const lead = speakerTag(last);
    const question = /[？?]|谁来|谁先|谁要|谁去|哪位|哪一个/u.test(last.inner);
    if (question && (/你们(?:俩|两|几|谁|哪|[，,])|在场|大家|大伙/u.test(last.inner)
      || /(?:问|对|冲|朝).{1,6}(?:和|跟|与|、).{1,6}[：:]|(?:两人|二人|众人|大伙|两位).{0,6}[：:]/u.test(lead))) {
      add("multiple_speakers", index - 1);
      continue;
    }
    if (!lead || !speakerTag(prior)) continue;
    const called = address(last.inner);
    if (called && called === address(prior.inner) && /[？?！!]$/u.test(last.inner)) {
      add("multiple_speakers", index - 2);
    } else if (abrupt.test(inner)) {
      add("interjection", index - 2);
    } else if (question && !called) {
      const earlier = speechByParagraph.get(index - 3)?.at(-1);
      const speakers = [earlier, prior, last].map((s) => subject(speakerTag(s), people));
      if (speakers.every(Boolean) && new Set(speakers).size === 3) add("multiple_speakers", index - 3);
    }
  }
  return hints;
}
