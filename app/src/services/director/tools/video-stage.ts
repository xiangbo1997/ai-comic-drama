import { openStage, stageShotCount } from "@/lib/director-stage";
import { stageNotes } from "@/lib/stage-change";
import { cutIssues, mendCuts } from "@/lib/stage-cuts";
import { saveStage } from "@/lib/stage-save";
import { stageByWords } from "@/services/stage-words";
import { cutsAbout, mendRequest, tellCuts } from "./cut-words";
import {
  pageAction,
  stageActionInputs as inputs,
  type PageAction,
  type PageActionContext,
} from "./page-actions";
import { atClip, clipAt, clipsOf } from "./video-page";

const quoteRequest = (episode: number) =>
  `拍第 ${episode} 集剩下的片段，先报价`;

async function stageScene(
  context: PageActionContext,
  input: { episode?: number; clip?: number; shot?: number; words: string }
) {
  const found = await clipsOf(context, input.episode);
  const { card, at, result, busy } = clipAt(found, context, input.clip);
  if (busy) throw new Error(`第 ${at} 段正在拍，拍完再改。`);
  const count = stageShotCount(card);
  if ((input.shot ?? 1) > count)
    throw new Error(`这一段一共 ${count} 个镜头。`);
  const index = (input.shot ?? 1) - 1;
  const previous = found.cards[at - 2];
  const before = openStage(card, previous);
  const done = await stageByWords(
    context.userId,
    card,
    before,
    index,
    input.words
  );
  const saved = saveStage(card, before, done.stage);
  if (done.changed)
    await found.save(
      found.cards.map((item) => (item.id === card.id ? saved.card : item))
    );
  const notes = done.changed
    ? stageNotes(done.stage, saved.card, previous, [index])
    : [];
  return {
    ...(!done.changed && { undone: true as const }),
    text: [
      done.changed
        ? `第 ${at} 段${count > 1 ? `从第 ${index + 1} 镜开始` : ""}摆好了。`
        : "什么都没改。",
      ...(done.changed ? done.words.map((line) => `- ${line}`) : []),
      done.guessed.length &&
        `${done.guessed.join("、")}是我按这个地方加的，不要就说一声。`,
      done.missing.length && `没做到的：${done.missing.join("；")}`,
      notes.length && `要留意：${notes.slice(0, 5).join(" ")}`,
      saved.kept &&
        "这一段发给模型的文字你亲手改过，我没有动，新站位只存着。要按现在的站位重排，在导演台里点保存会问你。",
      done.changed && result && "以前拍的是旧站位，要重拍才会变。",
    ]
      .filter(Boolean)
      .join("\n"),
    suggestions: [
      { label: "打开导演台看看", href: atClip(found.href, at, "stage") },
      ...(done.changed
        ? [
            {
              label: `拍第 ${at} 段，先报价`,
              message: `拍第 ${found.episode} 集第 ${at} 段，先报价`,
            },
          ]
        : []),
    ],
  };
}

async function fixCuts(
  context: PageActionContext,
  input: { episode?: number; clips?: number[] }
) {
  const found = await clipsOf(context, input.episode);
  for (const at of input.clips ?? []) clipAt(found, context, at);
  const asked = cutsAbout(cutIssues(found.cards), input.clips);
  if (!asked.length)
    return {
      text: "查过了，前后镜头都接得上，不用改。",
      suggestions: [{ label: "看视频", href: found.href }],
    };
  // 拍好的一改就要重拍，作者点名了那一段才动。正在拍的都不动。
  const locked = new Set(
    found.items.flatMap(({ busy, result }, i) =>
      busy || (result && !input.clips?.includes(i + 1)) ? [i] : []
    )
  );
  const { cards, done, left, changed, kept } = mendCuts(
    found.cards,
    asked.map(({ id }) => id),
    locked
  );
  if (changed.length) await found.save(cards);
  const shot = left.filter(({ to }) => locked.has(to.clip));
  const own = left.filter(({ to }) => !locked.has(to.clip));
  const redo = changed.filter((i) => found.items[i].result);
  const at = (list: number[]) => list.map((i) => i + 1).join("、");
  return {
    ...(!changed.length && { undone: true as const }),
    text: [
      done.length
        ? `改好了 ${done.length} 处，动的是第 ${at(changed)} 段：\n${tellCuts(done, false)}`
        : "这几处我没能自动改好，什么都没动。",
      own.length && `要你来定的 ${own.length} 处：\n${tellCuts(own)}`,
      shot.length &&
        `第 ${at([...new Set(shot.map(({ to }) => to.clip))])} 段已经拍好或者正在拍，还有 ${shot.length} 处接不上，我没动，改了就要重拍。要改就说第几段。`,
      kept.length &&
        `第 ${at(kept)} 段发给模型的文字是你亲手写的，我没有动，只存了站位。`,
      redo.length && `第 ${at(redo)} 段以前拍的是旧的，要重拍才会变。`,
    ]
      .filter(Boolean)
      .join("\n\n"),
    suggestions: [
      ...(changed.length
        ? [
            {
              label: "接着拍，先报价",
              message: quoteRequest(found.episode),
            },
          ]
        : []),
      {
        label: "去看看",
        href: atClip(found.href, (changed[0] ?? asked[0].to.clip) + 1),
      },
    ],
  };
}

/** 一句话搭场景和开拍前的衔接检查。和视频页、导演台用同一套规则。 */
export const STAGE_ACTIONS: Record<keyof typeof inputs, PageAction> = {
  stage_scene: pageAction({
    when: "作者用一句话说某一段的布景和站位，说到家具、道具放哪里，或者一次说了几个人、几样东西、连镜头一起说时用，比如“客厅，桌子在中间，婆婆坐左边，小满站门口”“桌子挪到窗边，给婆婆手里放个杯子”“再加一把椅子”。只改一个人的站位用 stage_clip，只改镜头用 stage_camera。",
    needs:
      "episode 第几集，没说就不填；clip 第几段，没说就不填；shot 第几镜，没说就不填；words 布景、站位和镜头怎么摆，照作者原话，一样不漏",
    cost: "用作者自己的文字模型",
    input: inputs.stage_scene,
    run: stageScene,
  }),
  check_cuts: pageAction({
    when: "作者在开拍前问镜头接不接得上、有没有越轴、左右反没反、视线和道具对不对，或者让你检查衔接、连戏时用。只看不改。",
    needs: "episode 第几集，没说就不填；clips 第几段，数组，没说就不填",
    cost: "不花积分",
    readOnly: true,
    input: inputs.check_cuts,
    run: async (context, input) => {
      const found = await clipsOf(context, input.episode);
      const issues = cutsAbout(cutIssues(found.cards), input.clips);
      const able = issues.filter(({ fixable }) => fixable).length;
      return {
        text: issues.length
          ? `${found.label}有 ${issues.length} 处前后两镜接不上：\n${tellCuts(issues)}\n${able ? `其中 ${able} 处我能直接改。` : ""}这些不挡着拍。`
          : `${found.label}的站位、左右方向、视线和道具，我按分镜和导演台里的摆位逐镜对过，没查出接不上的。没写清楚的地方查不出来，拍出来还要看一眼。`,
        suggestions: [
          ...(able
            ? [{ label: "都改好", message: mendRequest(found.episode) }]
            : []),
          {
            label: "看视频",
            href: issues[0]
              ? atClip(found.href, issues[0].to.clip + 1)
              : found.href,
          },
        ],
      };
    },
  }),
  fix_cuts: pageAction({
    when: "作者要把前后镜头接不上、越轴、左右反了、视线或道具对不上的地方改好时用。不用先检查，你会先查再改。",
    needs: "episode 第几集，没说就不填；clips 第几段，数组，没说或说全部时不填",
    cost: "不花积分",
    input: inputs.fix_cuts,
    run: fixCuts,
  }),
};
