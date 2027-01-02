import { editPageHref } from "@/lib/edit-page";
import { randomUUID } from "node:crypto";
import { assetsHref } from "@/lib/assets/library";
import { clipQuotes, reviewRequest, shootConsent } from "@/lib/clip-quote";
import { buildEpisodeTimeline, takeNumbers } from "@/lib/episode-timeline";
import { stepMessage } from "@/lib/episode-steps";
import { prisma } from "@/lib/prisma";
import type { VideoBoardCard } from "@/lib/video-board";
import {
  assetSetMemberCandidates,
  type VideoBoardReferenceCandidate,
} from "@/lib/video-board-references";
import {
  addClipAsset,
  linkClipAssets,
  imageLabel,
  removeClipAsset,
  swapClipAsset,
  syncImageNames,
} from "@/lib/video-clip-assets";
import { MOVES, POSES } from "@/lib/director-stage-schema";
import { orderStage, type StageOrder } from "@/lib/stage-change";
import { videoBoardHref, videoPageHref } from "@/lib/video-page";
import { pickVideoBoardResult } from "@/services/video-board-adoption";
import {
  listVideoBoardGenerations,
  submitVideoBoardGeneration,
} from "@/services/video-board-generation";
import {
  readVideoBoardWorkspace,
  saveVideoBoardWorkspace,
} from "@/services/video-board-store";
import { rewriteClipText } from "@/services/clip-text";
import { watchTakes } from "@/services/director/take-review";
import { readVideoBoardPreflight } from "@/services/video-composition-preflight";
import { videoEditTimelineData } from "@/services/video-edit";
import {
  prepareVideoEpisode,
  videoPage,
  withClipNeeds,
} from "@/services/video-page";
import { cutNotice } from "./cut-words";
import {
  pageAction,
  videoActionInputs as inputs,
  type PageAction,
  type PageActionContext,
} from "./page-actions";
import { workAgentGuidance } from "@/services/screenplay/skill-selection";

const episodeNeed = "episode 第几集，没说就不填";
const clipNeed = "clip 第几段，没说就不填";

/** 找到作者说的这一集。打开时和页面一样，先把做好的同名图补进片段。 */
export async function clipsOf(
  { userId, workspaceId }: PageActionContext,
  order?: number
) {
  const { works } = await videoPage(userId);
  const work = works.find(({ id }) => id === workspaceId);
  if (!work?.episodes.length) throw new Error("这部剧还没有写好的正文。");
  if (!order && work.episodes.length > 1)
    throw new Error("这部剧有好几集，请说清是第几集。");
  const episode = order
    ? work.episodes.find((item) => item.order === order)
    : work.episodes[0];
  if (!episode) throw new Error(`这部剧没有第 ${order} 集。`);
  const label = work.episodes.length > 1 ? `第 ${episode.order} 集` : "这一集";
  if (episode.state === "no_script") throw new Error(`${label}还没写正文。`);
  if (episode.state === "no_storyboard")
    throw new Error(`${label}还没拆分镜，拆好才能拍。`);
  if (episode.state === "storyboard_changed")
    throw new Error(`${label}的剧本改过了，要先更新分镜再拍。`);
  const projectId =
    episode.board?.projectId ??
    (await prepareVideoEpisode(userId, { workspaceId, episode: episode.order }))
      .projectId;
  const [board, { groups }, timeline] = await Promise.all([
    readVideoBoardWorkspace(userId, projectId).then((value) =>
      withClipNeeds(userId, value)
    ),
    listVideoBoardGenerations(userId, projectId),
    prisma.videoEditTimeline.findUnique({ where: { projectId } }),
  ]);
  const warnings = board.episodeSource?.warnings ?? [];
  // 和页面一样：补上新做好的图，再用上素材库里现在的图名。
  const cards = syncImageNames(
    linkClipAssets(
      board.document.cards,
      [...warnings, ...(board.document.importWarnings ?? [])],
      board.assets
    ).cards,
    assetSetMemberCandidates(board.assets),
    new Set(groups.map(({ cardId }) => cardId))
  );
  const save = (next: VideoBoardCard[]) =>
    saveVideoBoardWorkspace(userId, projectId, {
      operationId: randomUUID(),
      expectedVersion: board.version,
      document: { ...board.document, cards: next },
    });
  const takes = groups.map((group) => ({
    ...group,
    results: group.results.map(({ id, status, videoUrl }) => ({
      id,
      status,
      videoUrl,
    })),
  }));
  const { items } = buildEpisodeTimeline({
    cards,
    savedCards: cards,
    groups: takes,
    submitting: [],
    unknown: [],
    chosen: {},
  });
  const used = new Set(
    videoEditTimelineData(timeline).clips.map(({ resultId }) => resultId)
  );
  return {
    userId,
    projectId,
    episode: episode.order,
    label,
    board,
    cards,
    linked: cards.some((card, index) => card !== board.document.cards[index]),
    save,
    items,
    groups,
    numbers: takeNumbers(takes),
    used,
    warnings,
    href: videoBoardHref(projectId),
  };
}
export type Clips = Awaited<ReturnType<typeof clipsOf>>;
export const atClip = (href: string, clip: number, tool?: string) =>
  `${href}?${new URLSearchParams({ clip: String(clip), ...(tool && { tool }) })}`;

/** 作者说的那一段。没说时用正开着的，再没有就问。 */
export function clipAt(
  found: Clips,
  context: PageActionContext,
  number?: number
) {
  const opened =
    !context.page?.episode || context.page.episode === found.episode
      ? context.page?.clip
      : undefined;
  const at = number ?? opened ?? (found.cards.length === 1 ? 1 : undefined);
  if (!at) throw new Error("请说清是第几段。");
  const item = found.items[at - 1];
  if (!item) throw new Error(`${found.label}一共 ${found.items.length} 段。`);
  return { ...item, at };
}

const same = (a: string, b: string) =>
  a.normalize("NFKC").trim().toLowerCase() ===
  b.normalize("NFKC").trim().toLowerCase();
function named<T extends { name: string }>(items: T[], name: string) {
  const exact = items.filter((item) => same(item.name, name));
  return exact.length
    ? exact
    : items.filter((item) => item.name.includes(name.trim()));
}
const names = (items: { name: string }[]) =>
  [...new Set(items.map(({ name }) => `“${name}”`))].join("、");

/** 每段拍之前要多少积分，哪段还不能拍。 */
export async function quote(found: Clips, clips: { card: VideoBoardCard }[]) {
  const { preflight } = await readVideoBoardPreflight(
    found.userId,
    found.projectId
  );
  return clipQuotes(
    preflight,
    clips.map(({ card }) => ({
      id: card.id,
      title: card.title,
      number: found.cards.indexOf(card) + 1,
      duration: card.duration,
    }))
  );
}

/** 作者点了报价下面的同意按钮。价钱涨了或有一段变得不能拍，就不提交。 */
export async function shootAgreed(
  context: PageActionContext,
  agreed: { credits: number; episode: number; clips: number[] },
  operationId: string
) {
  const found = await clipsOf(context, agreed.episode);
  const clips = agreed.clips.flatMap((at) => found.items[at - 1] ?? []);
  if (clips.length !== agreed.clips.length)
    return { text: "片段有变化，没有提交，也没有扣积分。请重新报价。" };
  const busy = clips.find(({ busy }) => busy);
  if (busy)
    return {
      text: `第 ${Number(busy.number)} 段已经在拍了，没有重复提交。`,
      suggestions: [{ label: "看拍到哪了", href: found.href }],
    };
  const rows = await quote(found, clips);
  const total = rows.reduce((sum, { credits }) => sum + (credits ?? 0), 0);
  const stop = rows.find(({ credits }) => credits === null);
  if (stop)
    return {
      text: `没有提交，也没有扣积分。第 ${stop.number} 段还不能拍：${stop.issue}`,
      suggestions: [{ label: "去看看", href: atClip(found.href, stop.number) }],
    };
  if (total > agreed.credits)
    return {
      text: `价钱变了，现在要 ${total} 积分。没有提交，也没有扣积分。`,
      suggestions: [
        {
          label: `同意，花 ${total} 积分拍`,
          message: shootConsent(agreed.episode, agreed.clips, total),
        },
      ],
    };
  await submitVideoBoardGeneration(context.userId, found.projectId, {
    operationId,
    expectedVersion: found.board.version,
    cardIds: clips.map(({ card }) => card.id),
    acceptPending: true,
    maxCost: agreed.credits,
  });
  const promise =
    context.conversation &&
    (await watchTakes({
      userId: context.userId,
      workspaceId: context.workspaceId,
      episode: found.episode,
      clips: agreed.clips,
      operationId,
      ...context.conversation,
    }));
  return {
    text: `开拍了，${clips.length} 段，一共 ${total} 积分。一段大约几分钟，关掉页面也会接着拍。没拍成的会退积分。${promise ?? ""}`,
    suggestions: [
      { label: "看拍到哪了", href: atClip(found.href, agreed.clips[0]) },
    ],
  };
}

/** 改好站位或镜头，说清现在是什么样。 */
async function restage(
  context: PageActionContext,
  input: { episode?: number; clip?: number },
  order: StageOrder,
  tool: "stage" | "shoot"
) {
  const found = await clipsOf(context, input.episode);
  const { card, at, result } = clipAt(found, context, input.clip);
  const done = orderStage(card, found.cards[at - 2], order);
  await found.save(
    found.cards.map((item) => (item.id === card.id ? done.card : item))
  );
  const changed =
    JSON.stringify(done.card.direction) !== JSON.stringify(card.direction);
  return {
    text: [
      `第 ${at} 段${changed ? "改好了" : "摆好了"}。`,
      ...done.words.slice(0, 12),
      done.issues.length && `要留意：${done.issues.slice(0, 5).join(" ")}`,
      done.kept &&
        "这一段发给模型的文字你亲手改过，我没有动。要按现在的站位重排，在导演台里点保存会问你。",
      changed && result && "以前拍的是旧站位，要重拍才会变。",
    ]
      .filter(Boolean)
      .join("\n"),
    suggestions: [
      { label: "打开导演台看看", href: atClip(found.href, at, tool) },
      ...(changed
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
const shotNeed = "shot 第几镜，没说就不填";

/** 视频页的功能清单。 */
export const VIDEO_ACTIONS: Record<keyof typeof inputs, PageAction> = {
  check_video: pageAction({
    when: "作者问某集视频拍到哪了、哪几段没拍、还缺什么图才能拍时用。",
    needs: episodeNeed,
    cost: "不花积分",
    readOnly: true,
    input: inputs.check_video,
    run: async (context, input) => {
      const found = await clipsOf(context, input.episode);
      const { items, label, warnings, used, href, episode } = found;
      const at = (list: typeof items) =>
        list.map(({ number }) => Number(number)).join("、");
      const shot = items.filter(({ result }) => result);
      const missing = warnings.filter(
        ({ cardId, name, kind }) =>
          !found.cards
            .find(({ id }) => id === cardId)
            ?.references.some(
              (ref) => ref.kind === kind && same(ref.name, name)
            )
      );
      const busy = items.filter((item) => item.busy);
      const failed = items.filter((item) => item.label === "生成失败");
      const unsure = items.filter((item) => item.label === "待核对");
      const unused = shot.filter(
        ({ candidates }) => !candidates.some(({ id }) => used.has(id))
      );
      const todo = items.filter((item) => !item.result && !item.busy);
      return {
        text: [
          `${label}一共 ${items.length} 段，拍好 ${shot.length} 段。`,
          busy.length && `正在拍第 ${at(busy)} 段。`,
          failed.length && `第 ${at(failed)} 段上次没拍成。`,
          unsure.length &&
            `第 ${at(unsure)} 段还没收到结果，先别重拍，在视频页点“查一下拍好没有”。`,
          missing.length &&
            `还缺图：${missing
              .slice(0, 12)
              .map(
                ({ cardId, name }) =>
                  `第 ${found.cards.findIndex(({ id }) => id === cardId) + 1} 段的“${name}”`
              )
              .join("、")}。`,
          unused.length && `第 ${at(unused)} 段拍好了，还没放进剪辑。`,
          items.length > 0 &&
            !todo.length &&
            !busy.length &&
            !unused.length &&
            "都拍好放进剪辑了，可以去剪辑。",
        ]
          .filter(Boolean)
          .join("\n"),
        suggestions: [
          ...(missing.length
            ? [
                {
                  label: "给缺的出图，先报价",
                  message: stepMessage("images", episode),
                },
              ]
            : []),
          ...(todo.length
            ? [
                {
                  label: shot.length
                    ? "拍剩下的，先报价"
                    : "先试拍一段，先报价",
                  message: shot.length
                    ? `拍第 ${episode} 集剩下的片段，先报价`
                    : `第 ${episode} 集先试拍一段，先报价`,
                },
              ]
            : []),
          ...(unused.length
            ? [
                {
                  label: "拍好的都用上",
                  message: `第 ${episode} 集拍好的都用上，放进剪辑`,
                },
                { label: "看看拍得怎么样", message: reviewRequest(episode) },
              ]
            : []),
          { label: "看视频", href },
        ],
      };
    },
  }),
  use_clip_asset: pageAction({
    when: "作者要某一段视频用上某个人物、场景或道具，或者换成另一身衣服、另一个角度时用，比如“第3段让小满穿校服”。图要已经做好。要画新衣服时用 add_asset_look。",
    needs: `${episodeNeed}；${clipNeed}；name 人物、场景或道具的名字；look 哪身衣服、哪个样子，没说就不填`,
    cost: "不花积分",
    input: inputs.use_clip_asset,
    run: async (context, input) => {
      const found = await clipsOf(context, input.episode);
      const { card, at, result } = clipAt(found, context, input.clip);
      const images = assetSetMemberCandidates(found.board.assets).filter(
        ({ type }) => type === "image"
      );
      const owned = named(images, input.name);
      const make = assetsHref({
        work: context.workspaceId,
        episode: found.episode,
      });
      if (!owned.length)
        return {
          undone: true,
          text: `“${input.name}”还没有做好的图，没有改动。先在素材页做图，做好会自动放进来。`,
          suggestions: [{ label: "去做图", href: make }],
        };
      if (new Set(owned.map(({ assetId }) => assetId)).size > 1)
        throw new Error(`有几样都对得上：${names(owned)}。请说清是哪一样。`);
      const label = (item: VideoBoardReferenceCandidate) => imageLabel(item);
      const looks = input.look
        ? owned.filter((item) =>
            [label(item), item.purpose].some((name) =>
              name?.includes(input.look!)
            )
          )
        : owned;
      if (!looks.length)
        return {
          undone: true,
          text: `“${owned[0].name}”现在有这些样子：${owned.map(label).join("、")}。没有“${input.look}”，没有改动。`,
          suggestions: [{ label: "去加这个样子", href: make }],
        };
      if (input.look && looks.length > 1)
        throw new Error(
          `“${owned[0].name}”有几个样子对得上：${looks.map(label).join("、")}。请说清用哪个。`
        );
      const current = card.references.find(
        (ref) => ref.type === "image" && ref.assetId === owned[0].assetId
      );
      if (current && (!input.look || current.mediaId === looks[0].mediaId))
        return {
          text: `第 ${at} 段已经在用“${label(current)}”。${owned.length > 1 ? `还有这些样子可以换：${owned.map(label).join("、")}。` : ""}`,
          suggestions: [{ label: "看这一段", href: atClip(found.href, at) }],
        };
      const next = current
        ? swapClipAsset(card, current.id, looks[0])
        : addClipAsset(card, looks[0]);
      await found.save(
        found.cards.map((item) => (item.id === card.id ? next : item))
      );
      return {
        text: `第 ${at} 段${current ? "换成" : "加上"}“${label(looks[0])}”了。${result ? "以前拍的是旧样子，要重拍才会变。" : ""}`,
        suggestions: [
          {
            label: `拍第 ${at} 段，先报价`,
            message: `拍第 ${found.episode} 集第 ${at} 段，先报价`,
          },
          { label: "看这一段", href: atClip(found.href, at) },
        ],
      };
    },
  }),
  drop_clip_asset: pageAction({
    when: "作者说某一段视频不用某个人物、场景或道具的图时用。只影响这一段，素材还在。",
    needs: `${episodeNeed}；${clipNeed}；name 人物、场景或道具的名字`,
    cost: "不花积分",
    input: inputs.drop_clip_asset,
    run: async (context, input) => {
      const found = await clipsOf(context, input.episode);
      const { card, at } = clipAt(found, context, input.clip);
      const refs = named(
        card.references.filter(({ type }) => type === "image"),
        input.name
      );
      if (!refs.length)
        throw new Error(`第 ${at} 段没有用“${input.name}”的图。`);
      if (new Set(refs.map(({ name }) => name)).size > 1)
        throw new Error(`有几样都对得上：${names(refs)}。请说清是哪一样。`);
      const next = refs.reduce(
        (value, { id }) => removeClipAsset(value, id),
        card
      );
      await found.save(
        found.cards.map((item) => (item.id === card.id ? next : item))
      );
      return {
        text: `第 ${at} 段不用“${refs[0].name}”了，素材还在。想加回来直接说。`,
        suggestions: [{ label: "看这一段", href: atClip(found.href, at) }],
      };
    },
  }),
  edit_clip_text: pageAction({
    when: "作者要改某一段视频的文字时用，比如“第二段开头加一句，王秀莲先看门口”“掀锅盖的改成王秀莲的手”。只改这一段怎么拍，不改剧本和分镜。换衣服、换图用 use_clip_asset。",
    needs: `${episodeNeed}；${clipNeed}；change 怎么改，照作者原话`,
    cost: "用作者自己的文字模型",
    input: inputs.edit_clip_text,
    run: async (context, input) => {
      const found = await clipsOf(context, input.episode);
      const { card, at, result, busy } = clipAt(found, context, input.clip);
      if (busy) throw new Error(`第 ${at} 段正在拍，拍完再改。`);
      const { card: next, ...change } = await rewriteClipText(
        context.userId,
        card,
        input.change,
        await workAgentGuidance(context.userId, context)
      );
      await found.save(
        found.cards.map((item) => (item.id === card.id ? next : item))
      );
      const quote = (lines: string[]) =>
        lines.map((line) => `> ${line}`).join("\n") || "> （没有）";
      return {
        text: `第 ${at} 段改好了。\n\n原来的：\n${quote(change.before)}\n\n现在的：\n${quote(change.after)}\n\n${change.check}${result ? "以前拍的是旧内容，要重拍才会变。" : ""}${change.spoken ? "字幕跟着分镜走，没有一起变，要改去分镜页。" : ""}不满意可以在视频页“更多”的“历史版本”里回到上一版。`,
        suggestions: [
          {
            label: `拍第 ${at} 段，先报价`,
            message: `拍第 ${found.episode} 集第 ${at} 段，先报价`,
          },
          { label: "看这一段", href: atClip(found.href, at) },
        ],
      };
    },
  }),
  clip_settings: pageAction({
    when: "作者要改视频片段拍几秒、横屏竖屏、一次拍几条或用哪个视频模型时用。",
    needs: `${episodeNeed}；${clipNeed}；every 作者说每段、全部时填 true；seconds 秒数；aspect 为 9:16、16:9、1:1、21:9、4:3 或 3:4；takes 一次拍几条；model 视频模型的名字`,
    cost: "不花积分",
    input: inputs.clip_settings,
    run: async (context, input) => {
      if (!input.seconds && !input.aspect && !input.takes && !input.model)
        throw new Error("请说清要改秒数、画面比例、条数还是模型。");
      const found = await clipsOf(context, input.episode);
      const one = input.every ? undefined : clipAt(found, context, input.clip);
      let config: { id: string; name: string } | undefined;
      if (input.model) {
        const configs = (
          await prisma.userAIConfig.findMany({
            where: {
              userId: context.userId,
              isEnabled: true,
              provider: { category: "VIDEO", isActive: true },
            },
            include: { provider: { select: { name: true } } },
          })
        ).map((item) => ({
          id: item.id,
          name: [item.provider.name, item.selectedModel]
            .filter(Boolean)
            .join(" "),
        }));
        const fits = configs.filter(({ name }) =>
          name.toLowerCase().includes(input.model!.toLowerCase())
        );
        if (fits.length !== 1)
          return {
            undone: true,
            text: configs.length
              ? `${fits.length ? "有几个模型都对得上" : `没有叫“${input.model}”的视频模型`}，没有改动。你配置好的有：${configs.map(({ name }) => name).join("、")}。`
              : "还没有配置视频模型，没有改动。",
            suggestions: [{ label: "看模型配置", href: "/settings/ai-models" }],
          };
        config = fits[0];
      }
      const change = {
        ...(input.seconds && { duration: input.seconds }),
        ...(input.aspect && { aspectRatio: input.aspect }),
        ...(input.takes && { candidateCount: input.takes }),
        ...(config && { videoConfigId: config.id }),
      };
      await found.save(
        found.cards.map((card) =>
          !one || card.id === one.card.id ? { ...card, ...change } : card
        )
      );
      const done = [
        input.seconds && `每条 ${input.seconds} 秒`,
        input.aspect && `画面 ${input.aspect}`,
        input.takes && `一次拍 ${input.takes} 条，按条数收积分`,
        config && `用 ${config.name}`,
      ].filter(Boolean);
      return {
        text: `${one ? `第 ${one.at} 段` : `${found.label}每一段`}改好了：${done.join("，")}。拍之前会再核对模型支不支持。`,
        suggestions: [
          {
            label: "看一下",
            href: one ? atClip(found.href, one.at) : found.href,
          },
        ],
      };
    },
  }),
  shoot_clips: pageAction({
    when: "作者要拍、试拍、重拍某集的某几段，或拍剩下的片段时用。这里只报价，作者点同意才花积分。要从头一路做到成片时不用它。",
    needs: `${episodeNeed}；clips 第几段，数组，说剩下的或全部时不填；trial 作者说试拍、先拍一段看看时填 true`,
    cost: "不花积分",
    readOnly: true,
    input: inputs.shoot_clips,
    run: async (context, input) => {
      const found = await clipsOf(context, input.episode);
      if (found.linked) await found.save(found.cards);
      const wanted = input.clips
        ? input.clips.map((at) => clipAt(found, context, at))
        : found.items.filter((item) => !item.result);
      const open = wanted.filter(
        ({ busy, label }) => !busy && label !== "待核对"
      );
      if (!open.length)
        return {
          undone: true,
          text: wanted.length
            ? "这几段正在拍，或者还没收到结果，先等一等，不用重复提交。"
            : `${found.label}每一段都拍好了。想重拍哪一段，说第几段就行。`,
          suggestions: [{ label: "看视频", href: found.href }],
        };
      let rows = await quote(found, open);
      const able = rows.filter(({ credits }) => credits !== null);
      if (input.trial && !input.clips && able.length) rows = [able[0]];
      const ready = rows.filter(({ credits }) => credits !== null);
      const stuck = rows.filter(({ credits }) => credits === null);
      const total = ready.reduce((sum, { credits }) => sum + credits!, 0);
      const user = await prisma.user.findUnique({
        where: { id: context.userId },
        select: { credits: true },
      });
      const balance = user?.credits ?? 0;
      const notes = [...new Set(ready.flatMap((row) => row.notes))].slice(0, 3);
      const cuts = cutNotice(
        found.cards,
        found.episode,
        ready.map(({ number }) => number)
      );
      return {
        ...(!ready.length && { undone: true as const }),
        text: [
          ready.length &&
            `拍 ${ready.length} 段，一共 ${total} 积分：\n${ready
              .map(
                ({ number, seconds, credits }) =>
                  `第 ${number} 段，${seconds} 秒，${credits} 积分`
              )
              .join("\n")}`,
          stuck.length &&
            `还不能拍：\n${stuck
              .map(({ number, issue }) => `第 ${number} 段：${issue}`)
              .join("\n")}`,
          notes.length && `提醒：${notes.join("；")}`,
          cuts?.text,
          ready.length &&
            (balance < total
              ? `你现在有 ${balance} 积分，不够。没有提交。`
              : `你现在有 ${balance} 积分。还没有提交，点同意才会扣。`),
        ]
          .filter(Boolean)
          .join("\n\n"),
        suggestions: [
          ...(ready.length && balance >= total
            ? [
                {
                  label: `同意，花 ${total} 积分拍`,
                  message: shootConsent(
                    found.episode,
                    ready.map(({ number }) => number),
                    total
                  ),
                },
              ]
            : []),
          ...(ready.length && balance < total
            ? [{ label: "看积分", href: "/credits" }]
            : []),
          ...(cuts ? [cuts.suggestion] : []),
          {
            label: "先看看片段",
            href: atClip(found.href, (ready[0] ?? stuck[0]).number),
          },
        ],
      };
    },
  }),
  use_takes: pageAction({
    when: "视频已经拍好，作者说就用这条、用第几条，或者拍好的都用上、放进剪辑时用。",
    needs: `${episodeNeed}；clip 第几段，说都用上时不填；take 第几条，照页面上的编号，没说就不填`,
    cost: "不花积分",
    input: inputs.use_takes,
    run: async (context, input) => {
      const found = await clipsOf(context, input.episode);
      const clips = input.clip
        ? [clipAt(found, context, input.clip)]
        : found.items.filter(
            ({ candidates }) =>
              candidates.length &&
              !candidates.some(({ id }) => found.used.has(id))
          );
      const edit = [{ label: "去剪辑", href: editPageHref(found.projectId) }];
      if (!clips.length)
        return {
          text: "拍好的都已经放进剪辑了。",
          suggestions: edit,
        };
      const checking: string[] = [];
      const concerns: string[] = [];
      for (const { candidates, older, number } of clips) {
        const at = Number(number);
        // 页面上第 1 条是最早拍的。没说第几条时用最新的。
        const all = [...candidates, ...older];
        const take = input.take
          ? all.find(({ id }) => found.numbers.get(id) === input.take)
          : all[0];
        if (!take)
          throw new Error(
            all.length
              ? `第 ${at} 段只拍好 ${all.length} 条。`
              : `第 ${at} 段还没拍好。`
          );
        const answer = await pickVideoBoardResult(
          context.userId,
          found.projectId,
          take.id
        );
        if (answer.state === "checking") checking.push(String(at));
        else if (answer.concern)
          concerns.push(`第 ${at} 段：${answer.concern}`);
      }
      const done = clips.length - checking.length;
      return {
        ...(checking.length && { undone: true as const }),
        text: [
          done && `${done} 段放进剪辑了。`,
          checking.length &&
            `第 ${checking.join("、")} 段正在自动检查画面和声音，大约半分钟，检查完再说一次“都用上”。`,
          concerns.length && `自动检查提醒：${concerns.join("；")}`,
        ]
          .filter(Boolean)
          .join("\n"),
        suggestions: [
          ...(checking.length
            ? [
                {
                  label: "再用一次",
                  message: `第 ${found.episode} 集拍好的都用上，放进剪辑`,
                },
              ]
            : edit),
          { label: "看视频", href: found.href },
        ],
      };
    },
  }),
  stage_clip: pageAction({
    when: "作者要给某一段视频摆站位，或者改某个人站哪里、靠近谁、走到哪里、朝哪边、看谁、坐着还是站着，也包括两个人换位置时用。",
    needs: `${episodeNeed}；${clipNeed}；${shotNeed}；redo 作者说重新摆一版时填 true；who 改谁；move 为 closer 靠近、farther 远离、left 画面左、right 画面右、beside 到某人或某家具旁边、swap 和某人换位置；target 靠近、远离谁，到谁旁边，和谁换，没说靠近谁就是靠近镜头；steps 挪多少，一点填 0.5，一般填 1，很多填 2；face 看着谁，或“镜头”“背对镜头”“左”“右”；pose 为 ${Object.entries(
      POSES
    )
      .map(([key, name]) => `${key} ${name}`)
      .join("、")}；walk 作者说走过去、走到时填 true。只说“摆一下”时后面都不填`,
    cost: "不花积分",
    input: inputs.stage_clip,
    run: (
      context,
      { episode, clip, shot, redo, who, move, target, steps, face, pose, walk }
    ) => {
      const asked = move || face || pose;
      if (!who && asked) throw new Error("请说清要改谁。");
      if (who && !asked)
        throw new Error(`请说清${who}要挪到哪里、看谁，还是换个姿势。`);
      return restage(
        context,
        { episode, clip },
        {
          shot,
          redo,
          ...(who && {
            person: { who, move, target, steps, face, pose, walk },
          }),
        },
        walk ? "shoot" : "stage"
      );
    },
  }),
  stage_camera: pageAction({
    when: "作者要改某一镜镜头拍多近、多高、从哪边拍、用什么焦段，或者镜头怎么动，比如推近、跟着人走、环绕时用。",
    needs: `${episodeNeed}；${clipNeed}；${shotNeed}；subject 主要拍谁，都拍进去填“所有人”；size 景别；zoom 为 closer 近一点或 farther 远一点；height 为 low 仰拍、eye 平视、high 俯拍、top 正俯拍、lower 低一点、higher 高一点；angle 为 front 正面、threeQuarter 侧前方、side 侧面、back 背后、over 过肩；side 镜头往 left 或 right 绕一点；mm 焦段；move 为 ${Object.entries(
      MOVES
    )
      .map(([key, name]) => `${key} ${name}`)
      .join("、")}；amount 动多少，轻微 0.5，一般 1，明显 1.6。只填说到的`,
    cost: "不花积分",
    input: inputs.stage_camera,
    run: (context, { episode, clip, shot, ...camera }) => {
      if (!Object.values(camera).some((value) => value !== undefined))
        throw new Error(
          "请说清镜头要怎么改，比如拍近一点、低一点、慢慢推过去。"
        );
      return restage(
        context,
        { episode, clip },
        { shot, camera },
        camera.move ? "shoot" : "stage"
      );
    },
  }),
  open_video_tool: pageAction({
    when: "作者要自己改某段拍什么的文字、固定人物声音、自己摆站位、看动态预演、逐项核对、看走位、回到旧版、导入文件、去即梦拍、下载片段时用，只给入口。",
    needs: `${episodeNeed}；${clipNeed}；tool 为 page 视频页、words 改这一段的文字、stage 站位导演台、shoot 拍摄导演台、voices 声音样本、check 逐项核对、blocking 走位预演、history 历史版本、import 导入分镜文件、jimeng 即梦画布、download 下载片段或 defaults 新片段默认设置`,
    cost: "不花积分",
    readOnly: true,
    input: inputs.open_video_tool,
    run: async (context, input) => {
      const found = await clipsOf(context, input.episode).catch(
        () => undefined
      );
      if (!found)
        return {
          text: "还没有能拍的片段，先看看这一集做到哪了。",
          suggestions: [
            {
              label: "打开视频页",
              href: videoPageHref({
                work: context.workspaceId,
                episode: input.episode,
              }),
            },
          ],
        };
      const at = input.clip ?? context.page?.clip ?? 1;
      return {
        text: "在视频页里打开，点下面的按钮。",
        suggestions: [
          {
            label: "打开",
            href: atClip(
              found.href,
              at,
              ["page", "words"].includes(input.tool) ? undefined : input.tool
            ),
          },
        ],
      };
    },
  }),
};
