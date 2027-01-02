import {
  checkEdit,
  editHomeHref,
  editPageHref,
  type EditPage,
} from "@/lib/edit-page";
import { BGM_CATEGORIES, BGM_TRACKS } from "@/lib/bgm-library";
import { SFX_CATEGORIES, SFX_LIBRARY } from "@/lib/sfx-library";
import { canEmphasize } from "@/lib/subtitle-segments";
import type { CreationReceipt } from "@/lib/creation-conversation";
import { LUT_PRESETS } from "@/lib/color-grade";
import { prisma } from "@/lib/prisma";
import { resolveTitleCardsEnabled } from "@/lib/title-cards";
import { videoBoardHref } from "@/lib/video-page";
import {
  MAX_SFX_PER_CLIP,
  videoEditDuration,
  type VideoEditAction,
  type VideoEditClip,
} from "@/lib/video-edit";
import {
  performanceInputSchema,
  performanceLine,
} from "@/lib/performance-review";
import {
  listPerformance,
  savePerformance,
} from "@/services/performance-review";
import { editPage, fillEdit, saveFilmStyle } from "@/services/edit-page";
import { exportProjectVideo } from "@/services/project-video-export";
import {
  updateVideoEditTimeline,
  videoEditTimelineData,
} from "@/services/video-edit";
import { videoPage } from "@/services/video-page";
import {
  DEFAULT_BACKGROUND_MUSIC,
  DEFAULT_SUBTITLE_STYLE,
  type SceneSfx,
} from "@/types/export-style";
import {
  editActionInputs as inputs,
  pageAction,
  type PageAction,
  type PageActionContext,
} from "./page-actions";

const episodeNeed = "episode 第几集，没说就不填";
const cutNeed = "clip 剪辑里从头数的第几段，没说就不填";

/** 找到作者说的这一集的剪辑。 */
async function cutOf(
  { userId, workspaceId }: PageActionContext,
  order?: number
) {
  const { works } = await videoPage(userId);
  const work = works.find(({ id }) => id === workspaceId);
  if (!order && (work?.episodes.length ?? 0) > 1)
    throw new Error("这部剧有好几集，请说清是第几集。");
  const episode = order
    ? work?.episodes.find((item) => item.order === order)
    : work?.episodes[0];
  if (!episode)
    throw new Error(
      order ? `这部剧没有第 ${order} 集。` : "这部剧还没有写好的正文。"
    );
  const label =
    (work?.episodes.length ?? 0) > 1 ? `第 ${episode.order} 集` : "这一集";
  // 分镜改过还没重新拍时，以前拍的那份仍然能剪。
  const projectId = episode.board?.projectId ?? episode.older?.[0]?.projectId;
  if (!projectId) throw new Error(`${label}还没开始拍，拍好才能剪。`);
  const [page, row] = await Promise.all([
    editPage(userId, projectId),
    prisma.videoEditTimeline.findUnique({ where: { projectId } }),
  ]);
  return {
    userId,
    projectId,
    episode: episode.order,
    label,
    page,
    ...videoEditTimelineData(row),
  };
}
type Cut = Awaited<ReturnType<typeof cutOf>>;
const total = (clips: VideoEditClip[]) =>
  Math.round(clips.reduce((sum, clip) => sum + videoEditDuration(clip), 0));
const look = (
  cut: Cut,
  label = "看剪辑",
  at?: { clip?: number; tool?: string }
) => ({
  label,
  href: editPageHref(cut.projectId, at),
});
const fillButton = ({ page, episode }: { page: EditPage; episode: number }) =>
  page.ready.length
    ? [
        {
          label: `把拍好的 ${page.ready.length} 段放进来`,
          message: `第 ${episode} 集拍好的都放进剪辑`,
        },
      ]
    : [];

/** 作者说的那一段。没说时用正开着的，再没有就问。 */
function clipAt(cut: Cut, context: PageActionContext, number?: number) {
  if (!cut.clips.length)
    throw new Error(`${cut.label}的剪辑里还没有片段，先把拍好的放进来。`);
  const opened =
    !context.page?.episode || context.page.episode === cut.episode
      ? context.page?.cut
      : undefined;
  const at = number ?? opened ?? (cut.clips.length === 1 ? 1 : undefined);
  if (!at) throw new Error("请说清是剪辑里的第几段。");
  const clip = cut.clips[at - 1];
  if (!clip) throw new Error(`${cut.label}的剪辑一共 ${cut.clips.length} 段。`);
  return { clip, at };
}

/** 按作者说的声音找音效库里的一个，加在这一段上。 */
async function setSound(
  cut: Cut,
  clip: VideoEditClip,
  { at, sound, offset }: { at: number; sound: string; offset: number }
): Promise<{ changed: string; suggestions?: CreationReceipt["suggestions"] }> {
  const change = (next: (mine: SceneSfx[]) => SceneSfx[]) =>
    saveFilmStyle(cut.userId, cut.projectId, ({ sfx = [] }) => ({
      sfx: [
        ...sfx.filter(({ sceneId }) => sceneId !== clip.sceneId),
        ...next(sfx.filter(({ sceneId }) => sceneId === clip.sceneId)),
      ],
    }));
  if (sound === "none") {
    await change(() => []);
    return { changed: "去掉音效" };
  }
  const exact = SFX_LIBRARY.filter(({ label }) => label === sound);
  const near = SFX_LIBRARY.filter(({ label }) => label.includes(sound));
  const group = SFX_CATEGORIES.find(({ label }) =>
    label
      .split(" / ")
      .some((name) => name.includes(sound) || sound.includes(name))
  );
  const found = exact.length
    ? exact
    : near.length
      ? near
      : SFX_LIBRARY.filter(({ category }) => category === group?.id);
  const number = `第 ${cut.episode} 集剪辑里的第 ${at} 段`;
  if (found.length !== 1)
    return {
      changed: found.length
        ? "音效有几个都像，要哪一个？"
        : `音效库里没有“${sound}”。现有的有${SFX_CATEGORIES.map(({ label }) => label.replaceAll(" / ", "、")).join("、")}。`,
      suggestions: found.length
        ? found.slice(0, 4).map(({ label }) => ({
            label,
            message: `${number}${offset ? `第 ${offset} 秒` : ""}加音效“${label}”`,
          }))
        : [look(cut, "自己去听着选", { clip: at })],
    };
  const length = videoEditDuration(clip);
  if (offset >= length)
    throw new Error(
      `第 ${at} 段只有 ${length.toFixed(1)} 秒，放不到第 ${offset} 秒。`
    );
  await change((mine) => {
    if (mine.length >= MAX_SFX_PER_CLIP)
      throw new Error(
        `第 ${at} 段已经有 ${MAX_SFX_PER_CLIP} 个音效了，再多听不清台词。先说“不要音效”，再加新的。`
      );
    return [
      ...mine,
      { sceneId: clip.sceneId, sfxId: found[0].id, offsetSec: offset },
    ];
  });
  return { changed: `第 ${offset} 秒加上“${found[0].label}”` };
}

const ENABLE = { on: true, off: false } as const;
const SIZES = { small: 20, normal: 24, large: 30, huge: 36 } as const;
const POSITIONS = {
  top: { position: "top", defaultX: 0.5, defaultY: 0.18 },
  middle: { position: "middle", defaultX: 0.5, defaultY: 0.5 },
  bottom: { position: "bottom", defaultX: 0.5, defaultY: 0.76 },
} as const;

/** 剪辑页的功能清单。 */
export const EDIT_ACTIONS: Record<keyof typeof inputs, PageAction> = {
  check_edit: pageAction({
    when: "作者问某集剪到哪了、能不能导出、还差什么，或者成片合成好没有时用。",
    needs: episodeNeed,
    cost: "不花积分",
    readOnly: true,
    input: inputs.check_edit,
    run: async (context, input) => {
      const cut = await cutOf(context, input.episode);
      const { page, clips, label, episode } = cut;
      const [film] = page.exports;
      const done = film?.status === "completed" && film.current;
      const running = film?.status === "processing";
      return {
        text: [
          clips.length
            ? `${label}剪辑里有 ${clips.length} 段，一共 ${total(clips)} 秒。`
            : `${label}的剪辑里还没有片段。`,
          page.ready.length &&
            `视频页第 ${page.ready.join("、")} 段拍好了，还没放进来。`,
          page.newer.length &&
            `视频页第 ${page.newer.map(({ number }) => number).join("、")} 段重拍过，剪辑里用的还是旧的。`,
          page.planned > page.shot &&
            `还有 ${page.planned - page.shot} 段没拍。`,
          ...page.checks.map(
            ({ clip, text }) => `${clip ? `第 ${clip} 段：` : ""}${text}`
          ),
          running && `正在合成成片，${film.progress}%。`,
          done && "成片做好了，可以看，也可以下载。",
          film?.status === "completed" &&
            !film.current &&
            "上次导出以后又改过，要重新导出。",
          film?.status === "failed" &&
            `上次没合成：${film.error ?? "原因没有记下来"}`,
          clips.length > 0 &&
            !page.checks.length &&
            !page.ready.length &&
            !film &&
            "检查过了，没发现问题，可以导出。",
        ]
          .filter(Boolean)
          .join("\n"),
        suggestions: [
          ...fillButton(cut),
          ...(clips.length && !done && !running
            ? [
                {
                  label: "导出成片",
                  message: `导出第 ${episode} 集成片`,
                },
              ]
            : []),
          done
            ? look(cut, "看成片")
            : clips.length || page.ready.length
              ? look(cut)
              : { label: "去拍视频", href: videoBoardHref(cut.projectId) },
        ],
      };
    },
  }),
  fill_edit: pageAction({
    when: "作者要把拍好、还没进剪辑的片段都放进剪辑时用，也可以用 use_takes 只放一段。",
    needs: episodeNeed,
    cost: "不花积分",
    input: inputs.fill_edit,
    run: async (context, input) => {
      const cut = await cutOf(context, input.episode);
      const { added, checking, notes } = await fillEdit(
        context.userId,
        cut.projectId
      );
      return {
        text:
          [
            added && `放进来 ${added} 段。`,
            checking.length &&
              `第 ${checking.join("、")} 段正在检查画面和声音，大约半分钟，检查完再放一次就好。`,
            ...notes,
          ]
            .filter(Boolean)
            .join("\n") || "拍好的都在剪辑里了。",
        suggestions: [
          ...(checking.length
            ? [
                {
                  label: "再放一次",
                  message: `第 ${cut.episode} 集拍好的都放进剪辑`,
                },
              ]
            : []),
          look(cut),
        ],
      };
    },
  }),
  edit_clip: pageAction({
    when: "作者要改剪辑里某一段时用：掐掉开头或结尾几秒、放快放慢、改这一段的字幕文字、不显示字幕、加滤镜、加音效、把台词做成花字、换顺序、复制、去掉。只改字幕显示的字，不改台词的声音。",
    needs: `${episodeNeed}；${cutNeed}；cutStart 开头一共掐掉几秒；cutEnd 结尾一共掐掉几秒；speed 放几倍快，1 是正常；subtitle 改成的字幕，要去掉字幕就填空文字；filter 为 none 不加、bw 黑白、vivid 鲜艳、sepia 棕褐、cold 冷色、warm 暖色、vignette 暗角、blur 模糊、oldfilm 老电影、sharpen 锐化、vintage 复古、tealorange 青橙或 dreampurple 梦幻紫；sound 音效，填作者说的声音，比如“玻璃碎”“心跳”“鼓掌”，不要音效填 none；soundAt 音效在这一段第几秒响，没说就不填；bigWords 台词做成花字填 true，不做填 false；moveTo 放到第几个；copy 要复制时填 true；remove 要从剪辑里去掉时填 true`,
    cost: "不花积分",
    input: inputs.edit_clip,
    run: async (context, input) => {
      const cut = await cutOf(context, input.episode);
      const { clip, at } = clipAt(cut, context, input.clip);
      const act = async (
        action: (version: number) => VideoEditAction,
        version: number
      ) =>
        (
          await updateVideoEditTimeline(
            context.userId,
            cut.projectId,
            action(version)
          )
        ).version;
      if (input.remove) {
        // 传上来的去掉就要重传，所以都先问一句，只认作者的原话。
        if (!/确认去掉/u.test(context.message))
          return {
            undone: true,
            text: `要从剪辑里去掉第 ${at} 段吗？${clip.importedMedia ? "这是传上来的视频，去掉以后想要得重新传。" : "视频页里还留着，想要可以再放回来。"}`,
            suggestions: [
              {
                label: `去掉第 ${at} 段`,
                message: `确认去掉第 ${cut.episode} 集剪辑里的第 ${at} 段`,
              },
              look(cut, "先看看这一段", { clip: at }),
            ],
          };
        await act(
          (expectedVersion) => ({
            action: "remove",
            sceneId: clip.sceneId,
            expectedVersion,
          }),
          cut.version
        );
        return {
          text: `第 ${at} 段从剪辑里去掉了，后面的往前挪一位。`,
          suggestions: [look(cut)],
        };
      }
      const startMs =
        input.cutStart === undefined
          ? clip.startMs
          : Math.round(input.cutStart * 1_000);
      const endMs =
        input.cutEnd === undefined
          ? clip.endMs
          : clip.sourceDurationMs - Math.round(input.cutEnd * 1_000);
      if (endMs - startMs < 200)
        throw new Error(
          `第 ${at} 段原片只有 ${(clip.sourceDurationMs / 1_000).toFixed(1)} 秒，掐这么多就没有了。`
        );
      const changes = [
        input.cutStart !== undefined &&
          (input.cutStart ? `开头掐掉 ${input.cutStart} 秒` : "开头不掐了"),
        input.cutEnd !== undefined &&
          (input.cutEnd ? `结尾掐掉 ${input.cutEnd} 秒` : "结尾不掐了"),
        input.speed !== undefined &&
          (input.speed === 1 ? "恢复正常快慢" : `放 ${input.speed} 倍`),
        input.subtitle !== undefined &&
          (input.subtitle ? `字幕改成“${input.subtitle}”` : "不显示字幕"),
        input.filter !== undefined &&
          (input.filter === "none" ? "去掉滤镜" : "加上滤镜"),
      ].filter(Boolean);
      let version = cut.version;
      if (changes.length)
        version = await act(
          (expectedVersion) => ({
            action: "edit",
            sceneId: clip.sceneId,
            expectedVersion,
            startMs,
            endMs,
            speed: input.speed ?? clip.speed,
            filter:
              input.filter === "none"
                ? null
                : (input.filter ?? clip.filter ?? null),
            ...(clip.speechStartMs !== undefined && {
              speechStartMs: clip.speechStartMs,
            }),
            ...(input.subtitle !== undefined && {
              subtitleText: input.subtitle,
            }),
          }),
          version
        );
      if (input.copy) {
        version = await act(
          (expectedVersion) => ({
            action: "duplicate",
            sceneId: clip.sceneId,
            copyId: crypto.randomUUID(),
            expectedVersion,
          }),
          version
        );
        changes.push("后面多了一份一样的");
      }
      if (input.moveTo && input.moveTo !== at) {
        const position = Math.min(input.moveTo, cut.clips.length);
        await act(
          (expectedVersion) => ({
            action: "place",
            sceneId: clip.sceneId,
            position,
            expectedVersion,
          }),
          version
        );
        changes.push(`挪到第 ${position} 个`);
      }
      if (input.sound) {
        const { changed, suggestions } = await setSound(cut, clip, {
          at,
          sound: input.sound,
          offset: input.soundAt ?? 0,
        });
        if (suggestions)
          return {
            text: `${changes.length ? `第 ${at} 段别的改好了：${changes.join("，")}。` : ""}${changed}`,
            suggestions,
          };
        changes.push(changed);
      }
      if (input.bigWords !== undefined) {
        if (
          input.bigWords &&
          !canEmphasize({
            ...clip,
            ...(input.subtitle !== undefined && {
              subtitleText: input.subtitle,
            }),
          })
        )
          throw new Error(`第 ${at} 段没有台词，做不了花字。`);
        await saveFilmStyle(context.userId, cut.projectId, (current) => {
          const rest = (current.emphasis ?? []).filter(
            (id) => id !== clip.sceneId
          );
          return {
            emphasis: input.bigWords ? [...rest, clip.sceneId] : rest,
          };
        });
        changes.push(input.bigWords ? "台词做成花字" : "不做花字了");
      }
      if (!changes.length)
        return {
          undone: true,
          text: "没有改动。请说清这一段要怎么剪，比如“结尾掐掉两秒”。",
          suggestions: [look(cut, "看这一段", { clip: at })],
        };
      const next = {
        ...clip,
        startMs,
        endMs,
        speed: input.speed ?? clip.speed,
      };
      const [warning] = checkEdit({
        clips: [
          input.subtitle === undefined
            ? next
            : { ...next, subtitleText: input.subtitle },
        ],
      });
      return {
        text: `第 ${at} 段改好了：${changes.join("，")}。现在放 ${videoEditDuration(next).toFixed(1)} 秒。${warning ? `\n${warning.text}` : ""}`,
        suggestions: [
          look(cut, "看这一段", {
            clip: input.moveTo ? Math.min(input.moveTo, cut.clips.length) : at,
          }),
        ],
      };
    },
  }),
  edit_style: pageAction({
    when: "作者要改整集的声音和样子时用：加配乐、换配乐、音乐轻一点响一点、字幕大小和位置、片头片尾、调色、段与段之间的转场。要用自己的音乐时用 open_edit_tool。",
    needs: `${episodeNeed}；music 为 off 不要配乐，或者 calm 舒缓、tension 紧张、upbeat 欢快、suspense 悬疑、epic 史诗、sad 悲伤、romance 浪漫；musicVolume 音乐音量，0 到 100，说轻一点填 lower，说响一点填 higher；subtitleSize 为 small、normal、large 或 huge；subtitlePosition 为 top、middle 或 bottom；opening 片头 on 或 off；ending 片尾 on 或 off；grade 调色，off 不调、warm-nostalgic 暖、cold-steel 冷或 vivid-anime 鲜艳；transition 每两段之间怎么接，none 直接切、fade 淡入淡出、fadeblack 黑场或 fadewhite 白场`,
    cost: "不花积分",
    input: inputs.edit_style,
    run: async (context, input) => {
      const cut = await cutOf(context, input.episode);
      const changes: string[] = [];
      const project = await prisma.project.findFirst({
        where: { id: cut.projectId, userId: context.userId },
        select: { seriesId: true },
      });
      const { episode: _, transition, ...style } = input;
      if (Object.values(style).some((value) => value !== undefined))
        await saveFilmStyle(context.userId, cut.projectId, (current) => {
          const music = {
            ...DEFAULT_BACKGROUND_MUSIC,
            ...current.backgroundMusic,
          };
          if (input.music === "off") {
            music.enabled = false;
            changes.push("去掉配乐");
          } else if (input.music) {
            // 再说一次同一种感觉，就是想换一首。
            const tracks = BGM_TRACKS.filter(
              ({ category }) => category === input.music
            );
            const track =
              tracks[
                (tracks.findIndex(({ id }) => id === music.trackId) + 1) %
                  tracks.length
              ];
            Object.assign(music, {
              enabled: true,
              trackId: track.id,
              url: track.url,
            });
            changes.push(
              `配上${BGM_CATEGORIES.find(({ id }) => id === input.music)!.label}的音乐《${track.title}》`
            );
          }
          if (input.musicVolume !== undefined) {
            if (!music.enabled || !music.url)
              throw new Error("还没有配乐，先说想要什么感觉的音乐。");
            music.volume =
              input.musicVolume === "lower"
                ? Math.max(0.05, music.volume * 0.6)
                : input.musicVolume === "higher"
                  ? Math.min(1, music.volume * 1.6)
                  : input.musicVolume / 100;
            changes.push(`配乐音量 ${Math.round(music.volume * 100)}%`);
          }
          const subtitle = {
            ...DEFAULT_SUBTITLE_STYLE,
            ...current.subtitleStyle,
          };
          if (input.subtitleSize) {
            subtitle.fontSize = SIZES[input.subtitleSize];
            changes.push(`字幕 ${subtitle.fontSize} 号字`);
          }
          if (input.subtitlePosition) {
            Object.assign(subtitle, POSITIONS[input.subtitlePosition]);
            changes.push(
              `字幕放到${{ top: "上面", middle: "中间", bottom: "下面" }[input.subtitlePosition]}`
            );
          }
          const cards = resolveTitleCardsEnabled(
            current.titleCards,
            !!project?.seriesId
          );
          if (input.opening) {
            cards.title = ENABLE[input.opening];
            changes.push(cards.title ? "加上片头" : "去掉片头");
          }
          if (input.ending) {
            cards.end = ENABLE[input.ending];
            changes.push(cards.end ? "加上片尾" : "去掉片尾");
          }
          if (input.grade)
            changes.push(
              input.grade === "off"
                ? "不调色"
                : `调成${LUT_PRESETS.find(({ id }) => id === input.grade)!.label}`
            );
          return {
            ...((input.music || input.musicVolume !== undefined) && {
              backgroundMusic: music,
            }),
            ...((input.subtitleSize || input.subtitlePosition) && {
              subtitleStyle: subtitle,
            }),
            ...((input.opening || input.ending) && {
              titleCards: { ...current.titleCards, ...cards },
            }),
            ...(input.grade && {
              colorGrade:
                input.grade === "off"
                  ? {
                      lutId: "warm-nostalgic" as const,
                      ...current.colorGrade,
                      enabled: false,
                    }
                  : {
                      ...current.colorGrade,
                      enabled: true,
                      lutId: input.grade,
                    },
            }),
          };
        });
      if (transition) {
        if (cut.clips.length < 2)
          throw new Error("剪辑里不到两段，用不到转场。");
        await updateVideoEditTimeline(context.userId, cut.projectId, {
          action: "transitions",
          transitions: cut.clips.slice(1).map(() => ({
            type: transition,
            duration: transition === "none" ? 0 : 0.3,
          })),
          expectedVersion: cut.version,
        });
        changes.push(
          `每两段之间${{ none: "直接切", fade: "淡入淡出", fadeblack: "用黑场过渡", fadewhite: "用白场过渡" }[transition]}`
        );
      }
      return {
        ...(!changes.length && { undone: true as const }),
        text: changes.length
          ? `改好了：${changes.join("，")}。从头看一遍，觉得合适再导出。`
          : "没有改动。请说清想改成什么样，比如“配乐轻一点”。",
        suggestions: [look(cut)],
      };
    },
  }),
  export_film: pageAction({
    when: "作者要把某集导出、合成成片时用。先自动检查，没问题直接合成；有问题会列出来，作者说就这样导出时 anyway 填 true。",
    needs: `${episodeNeed}；quality 为 1080p、720p 或 480p，没说就不填；subtitles 不要字幕时填 false；audio 不要声音时填 false；format 为 mp4 或 webm，没说就不填；anyway 作者看过问题仍要导出时填 true`,
    cost: "不花积分",
    input: inputs.export_film,
    run: async (context, input) => {
      const cut = await cutOf(context, input.episode);
      const { page, clips, label, episode } = cut;
      if (!clips.length)
        return {
          undone: true,
          text: `${label}的剪辑里还没有片段，没有导出。`,
          suggestions: fillButton(cut).length
            ? fillButton(cut)
            : [{ label: "去拍视频", href: videoBoardHref(cut.projectId) }],
        };
      const [film] = page.exports;
      if (film?.status === "processing")
        return {
          text: `${label}正在合成，${film.progress}%。没有重复提交。`,
          suggestions: [look(cut, "看合成到哪了")],
        };
      const missing = page.planned - page.shot;
      const concerns = [
        ...page.checks.map(
          ({ clip, text }) => `${clip ? `第 ${clip} 段：` : ""}${text}`
        ),
        ...(page.ready.length
          ? [`视频页第 ${page.ready.join("、")} 段拍好了，还没放进来。`]
          : []),
        ...(missing > 0 ? [`还有 ${missing} 段没拍。`] : []),
      ];
      const stop = page.checks.find(({ stop }) => stop);
      if (stop || (concerns.length && !input.anyway))
        return {
          undone: true,
          text: `先没有导出，有 ${concerns.length} 处要看一眼：\n${concerns.join("\n")}`,
          suggestions: [
            ...fillButton(cut),
            ...(stop
              ? []
              : [
                  {
                    label: "就这样导出",
                    message: `第 ${episode} 集就这样导出成片`,
                  },
                ]),
            look(cut, "去看看", { clip: page.checks[0]?.clip }),
          ],
        };
      const quality = input.quality ?? "1080p";
      const response = await exportProjectVideo(
        context.userId,
        cut.projectId,
        async () => ({
          quality,
          ...(input.subtitles === false && { includeSubtitles: false }),
          ...(input.audio === false && { includeAudio: false }),
          ...(input.format && { format: input.format }),
          videoEditVersion: cut.version,
          videoEditScope: "timeline",
        })
      );
      if (!response.ok) {
        const { error } = (await response.json().catch(() => ({}))) as {
          error?: string;
        };
        throw new Error(error || "没有提交成，请再试一次。");
      }
      return {
        text: `${label}开始合成了，${clips.length} 段，一共 ${total(clips)} 秒，${quality}${input.format === "webm" ? "，WebM 格式" : ""}${input.audio === false ? "，不带声音" : ""}。一般几分钟，关掉页面也会接着做。`,
        suggestions: [
          look(cut, "看合成到哪了"),
          { label: "好了没有", message: `第 ${episode} 集成片合成好了吗` },
        ],
      };
    },
  }),
  record_performance: pageAction({
    when: "发布以后，作者报平台后台的播放数据，或者问以前填的数据怎么样时用。会影响写下一集。",
    needs: `${episodeNeed}；作者说了的才填：completedPercent 看完比例、threeSecondPercent 3 秒以上播放率、averageWatchSeconds 平均看了几秒、interactionPercent 互动率、sharePercent 转发率、points 留存曲线 [{second,percent}]、change 这次改了什么。都没说就是看以前填的`,
    cost: "不花积分",
    input: inputs.record_performance,
    run: async (context, { episode, points = [], change, ...metrics }) => {
      const cut = await cutOf(context, episode);
      const told =
        points.length || Object.values(metrics).some((v) => v !== undefined);
      if (!told) {
        const last = (await listPerformance(context.userId, cut.projectId))?.at(
          -1
        );
        return {
          text: last
            ? `${cut.label}最近一次：${performanceLine(last)}。${last.recommendation}`
            : `${cut.label}还没填过播放数据。照平台后台说就行，比如“看完比例 32%，3 秒播放率 61%”。`,
        };
      }
      const parsed = performanceInputSchema.safeParse({
        ...metrics,
        points,
        change,
        episode: cut.episode,
      });
      if (!parsed.success)
        throw new Error(
          parsed.error.issues.find(({ code }) => code === "custom")?.message ??
            "这些数超出范围，请核对后再说一次。"
        );
      const review = await savePerformance(
        context.userId,
        cut.projectId,
        parsed.data
      );
      if (!review) throw new Error("没有找到这一集。");
      return {
        text: `记下了，${cut.label}：${performanceLine(review)}。${review.recommendation}写下一集时会参考。`,
      };
    },
  }),
  open_edit_tool: pageAction({
    when: "作者要自己传视频来剪、用自己的音乐、加贴图、加水印、做封面、填许可证号、导出到剪映、下载交付资料、做制作证明视频、看以前的成片、自己填播放数据，或者听声音写字幕时用，只给入口。",
    needs: `${episodeNeed}；tool 为 page 剪辑页、upload 传视频、bgm 配乐、stickers 贴图、watermark 水印、cover 封面、disclosure AI 标识和编号、draft 剪映草稿、delivery 交付资料和制作证明、exports 以前的成片或 data 播放数据`,
    cost: "不花积分",
    readOnly: true,
    input: inputs.open_edit_tool,
    run: async (context, input) => {
      const cut = await cutOf(context, input.episode).catch(() => undefined);
      return {
        text: cut
          ? "在剪辑页里打开，点下面的按钮。"
          : "这一集还没开始拍。手上已经有视频，可以在剪辑页点“传视频来剪”。",
        suggestions: [
          cut
            ? look(cut, "打开", {
                clip: context.page?.cut,
                tool: input.tool === "page" ? undefined : input.tool,
              })
            : {
                label: "打开剪辑页",
                href: editHomeHref({
                  work: context.workspaceId,
                  episode: input.episode,
                }),
              },
        ],
      };
    },
  }),
};
