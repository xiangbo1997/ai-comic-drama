import { assetsHref } from "@/lib/assets/library";
import { framesOf } from "@/lib/storyboard-edit";
import {
  ASPECT_LABELS,
  timedClipDurations,
  timedDocumentSchema,
  timedDurationWarning,
  timedOptionsSchema,
  type TimedDocument,
  type TimedOptions,
} from "@/lib/timed-storyboard";
import {
  applyShotEdits,
  inspectStoryboardCuts,
  inspectStoryboardTiming,
} from "@/lib/timed-storyboard-editing";
import { portableTimedDocument } from "@/lib/timed-storyboard-file";
import { reviewTimedContinuity } from "@/lib/video-board-continuity";
import { prisma } from "@/lib/prisma";
import { scopeFor } from "@/services/assets/episode-source";
import { readWritingWorkspace } from "@/services/screenplay/store";
import { directorReceipt } from "@/services/storyboard/director-receipt";
import { latest, save } from "@/services/storyboard/versions";
import {
  pageAction,
  storyboardActionInputs as inputs,
  type PageAction,
  type PageActionContext,
} from "./page-actions";

const episodeNeed = "episode 第几集，只有一集时不填";

/** 找到作者说的这一集，以及按当前正文做的那份分镜。 */
async function boardOf(
  { userId, workspaceId }: PageActionContext,
  order?: number
) {
  const draft = await readWritingWorkspace(userId, workspaceId);
  if (!order && draft.units.length > 1)
    throw new Error("这部剧有好几集，请说清是第几集。");
  const unit = order
    ? draft.units.find((item) => item.order === order)
    : draft.units[0];
  const script = draft.artifacts.find(
    (item) => item.kind === "script" && item.unitKey === unit?.key
  );
  const episode = unit?.order ?? order ?? 1;
  const name = draft.units.length > 1 ? `第 ${episode} 集` : "这一集";
  const missing = `${name}还没有分镜。说“给第 ${episode} 集拆分镜”就能开始。`;
  if (!script?.revisionId) throw new Error(missing);
  const scope = scopeFor(script.revisionId);
  const row = await latest(userId, scope);
  if (!row) throw new Error(missing);
  const document = portableTimedDocument(
    timedDocumentSchema.parse(row.document)
  );
  const query = new URLSearchParams({
    board: `script-${script.revisionId}`,
    episodeId: String(episode),
  });
  return {
    userId,
    scope,
    episode,
    name,
    missing,
    document,
    version: row.version,
    board: document.boards.find(
      ({ episodeId }) => episodeId === String(episode)
    ),
    href: `/storyboards?${query}`,
    query,
  };
}
type Found = Awaited<ReturnType<typeof boardOf>>;

const needBoard = (found: Found) => {
  if (!found.board) throw new Error(found.missing);
  return found.board;
};
const link = (found: Found, tool?: string) => [
  {
    label: "看分镜",
    href: found.href + (tool ? `&tool=${tool}` : ""),
  },
];

async function store(found: Found, document: TimedDocument) {
  // 拆到一半时改动会让新结果对不上版本，先等它拆完。
  const receipt = await directorReceipt(
    found.userId,
    found.scope,
    String(found.episode)
  );
  if (receipt?.status === "running")
    throw new Error(`导演正在拆${found.name}的分镜，拆完再改。`);
  await save(found.userId, found.scope, found.version, document);
}

const rhythmNames = { standard: "标准", quick: "紧凑", hold: "留白" };

/** 分镜页的功能清单。拆分镜、改镜头内容沿用导演原有的工具。 */
export const STORYBOARD_ACTIONS: Record<keyof typeof inputs, PageAction> = {
  storyboard_settings: pageAction({
    when: "已经有分镜或准备拆分镜时，作者要改某集分镜的画幅、每段视频最长几秒、每集时长、节奏、要不要运镜或灯光设计、动作强弱，或给导演留一句拍摄要求时用。不改现有镜头，重拆时生效。",
    needs: `${episodeNeed}；aspect 为 9:16、16:9 或 1:1；clipSeconds 每段视频最长秒数，指一次生成的整段，不是单个镜头；minSeconds、maxSeconds 每集秒数范围；rhythm 为 standard、quick 紧凑或 hold 留白；camera、lighting、dynamic 为 true 或 false；note 拍摄要求原话`,
    cost: "不花积分",
    input: inputs.storyboard_settings,
    run: async (context, input) => {
      const found = await boardOf(context, input.episode);
      const { clipSeconds, minSeconds, maxSeconds, note, ...rest } = input;
      const { episode: _, ...simple } = rest;
      const patch: Partial<TimedOptions> = { ...simple };
      const changed: string[] = [];
      if (simple.aspect) changed.push(`画幅：${ASPECT_LABELS[simple.aspect]}`);
      if (clipSeconds) {
        // 每段时长只有几档，取不超过作者所说的最大一档。
        const tier = [...timedClipDurations]
          .sort((a, b) => b - a)
          .find((value) => value <= clipSeconds);
        if (!tier)
          throw new Error(
            `每段最短只能到 ${Math.min(...timedClipDurations)} 秒。`
          );
        patch.clipSec = tier;
        changed.push(`每段视频最长：${tier} 秒`);
      }
      if (minSeconds) patch.minSec = minSeconds;
      if (maxSeconds) patch.maxSec = maxSeconds;
      // 只说了一头时，另一头跟着走，不让范围反过来。
      const now = found.document.options;
      if (maxSeconds && !minSeconds && now.minSec > maxSeconds)
        patch.minSec = Math.max(1, Math.round(maxSeconds * 0.8));
      if (minSeconds && !maxSeconds && now.maxSec < minSeconds)
        patch.maxSec = Math.min(600, Math.round(minSeconds * 1.25));
      if (simple.rhythm) changed.push(`节奏：${rhythmNames[simple.rhythm]}`);
      for (const [key, label] of [
        ["camera", "运镜设计"],
        ["lighting", "灯光设计"],
        ["dynamic", "加强动作"],
      ] as const)
        if (simple[key] !== undefined)
          changed.push(`${label}：${simple[key] ? "要" : "不要"}`);
      if (note) {
        patch.custom = [found.document.options.custom, note]
          .filter(Boolean)
          .join("\n");
        changed.push(`拍摄要求：${note}`);
      }
      const options = timedOptionsSchema.safeParse({
        ...found.document.options,
        ...patch,
      });
      if (!options.success)
        throw new Error("这样设不行，请检查每集最短和最长秒数。");
      if (minSeconds || maxSeconds)
        changed.push(
          `每集时长：${options.data.minSec} 到 ${options.data.maxSec} 秒`
        );
      if (!changed.length) throw new Error("请说清要改哪一项。");
      await store(found, { ...found.document, options: options.data });
      return {
        text: `${found.name}的分镜设置改好了。\n${changed.join("\n")}\n\n${found.board ? "现在的镜头没有动，重新拆这一集时按新的来。" : "拆这一集时就按这个来。"}`,
        suggestions: link(found, "settings"),
      };
    },
  }),
  lock_shot: pageAction({
    when: "作者说某一镜别动了、就要这一镜，或要解锁某一镜时用。",
    needs: `${episodeNeed}；scene 第几场；shot 这一场里的第几镜；locked 锁定填 true，解锁填 false`,
    cost: "不花积分",
    input: inputs.lock_shot,
    run: async (context, input) => {
      const found = await boardOf(context, input.episode);
      const board = needBoard(found);
      const frame = framesOf(board).find(
        ({ scene, number }) => scene === input.scene && number === input.shot
      );
      if (!frame)
        throw new Error(
          `${found.name}没有第 ${input.scene} 场第 ${input.shot} 镜。`
        );
      if (!!frame.shot.locked === input.locked)
        return {
          text: `${frame.label}本来就${input.locked ? "锁定着" : "没有锁定"}。`,
          suggestions: link(found),
        };
      const revised = applyShotEdits(
        board,
        { [frame.shot.id]: { locked: input.locked } },
        false
      );
      await store(found, {
        ...found.document,
        boards: found.document.boards.map((item) =>
          item === board ? revised : item
        ),
      });
      return {
        text: input.locked
          ? `${frame.label}锁定了，重做分镜时不会动它。`
          : `${frame.label}解锁了。`,
        suggestions: link(found),
      };
    },
  }),
  check_storyboard: pageAction({
    when: "作者问某集分镜有没有问题、能不能拍、前后接不接得上时用。",
    needs: episodeNeed,
    cost: "不花积分",
    readOnly: true,
    input: inputs.check_storyboard,
    run: async (context, input) => {
      const found = await boardOf(context, input.episode);
      const board = needBoard(found);
      const names = new Map(
        framesOf(board).map(({ shot, label }) => [shot.id, label])
      );
      const duration = timedDurationWarning(board.durationMs, board.options);
      const problems = [
        ...(duration ? [duration] : []),
        ...inspectStoryboardTiming(board, { forProduction: true }).map(
          (issue) =>
            issue.kind === "speech"
              ? `${names.get(issue.shotId)}：台词要念 ${issue.requiredMs / 1000} 秒，镜头只有 ${issue.availableMs / 1000} 秒。`
              : `第 ${board.scenes.findIndex(({ id }) => id === issue.sceneId) + 1} 场改过，要看看能不能接上。`
        ),
        ...reviewTimedContinuity(board)
          .filter(({ status }) => status === "FAIL")
          .map(
            ({ shotId, issues }) =>
              `${names.get(shotId)}：${issues.find(({ status }) => status === "FAIL")?.message ?? "和上一镜接不上"}`
          ),
        ...inspectStoryboardCuts(board).map(
          ({ shotId, details }) => `${names.get(shotId)}：${details.join("，")}`
        ),
      ];
      const shown = problems.slice(0, 8);
      return {
        text: problems.length
          ? `${found.name}有 ${problems.length} 处要看一眼：\n${shown.join("\n")}${problems.length > shown.length ? "\n其余的在分镜页里看。" : ""}`
          : `${found.name}的分镜没发现问题，台词念得完，前后接得上。`,
        suggestions: link(found),
      };
    },
  }),
  restore_storyboard: pageAction({
    when: "作者要把某集分镜退回上一版或指定的旧版时用。",
    needs: `${episodeNeed}；version 版本号，没说就不填，退回上一版`,
    cost: "不花积分",
    input: inputs.restore_storyboard,
    run: async (context, input) => {
      const found = await boardOf(context, input.episode);
      const row = await prisma.timedStoryboardRevision.findFirst({
        where: {
          userId: found.userId,
          scope: found.scope,
          version: input.version ?? { lt: found.version },
        },
        orderBy: { version: "desc" },
      });
      const document =
        row && portableTimedDocument(timedDocumentSchema.parse(row.document));
      if (!row || row.version === found.version || !document?.boards.length)
        throw new Error(
          input.version
            ? `没有找到${found.name}分镜的第 ${input.version} 版。`
            : `${found.name}的分镜没有更早的版本。`
        );
      await store(found, document);
      return {
        text: `${found.name}的分镜退回第 ${row.version} 版了，存成了新的一版。刚才那版还在历史里。`,
        suggestions: link(found, "history"),
      };
    },
  }),
  download_storyboard: pageAction({
    when: "作者要下载、导出某集分镜时用。",
    needs: `${episodeNeed}；format 为 txt 文字稿（默认）或 zip 全部打包`,
    cost: "不花积分",
    readOnly: true,
    input: inputs.download_storyboard,
    run: async (context, input) => {
      const found = await boardOf(context, input.episode);
      needBoard(found);
      const query = new URLSearchParams(found.query);
      query.delete("episodeId");
      query.set("download", input.format ?? "txt");
      return {
        text: `${found.name}的分镜准备好了，点下面的按钮下载。`,
        suggestions: [
          { label: "下载分镜", href: `/api/timed-storyboard?${query}` },
          ...link(found),
        ],
      };
    },
  }),
  open_storyboard_tool: pageAction({
    when: "作者要自己在分镜页改设置、重做、看历史版本、搜索、看原文、看这一集的素材或改分镜代码时用，只给入口。",
    needs: `${episodeNeed}；tool 为 settings、redo、history、search、source、assets 或 code`,
    cost: "不花积分",
    readOnly: true,
    input: inputs.open_storyboard_tool,
    run: async (context, input) => {
      const found = await boardOf(context, input.episode);
      if (input.tool === "assets")
        return {
          text: "这一集的清单和每样东西的原文出处在素材页，点下面的按钮。",
          suggestions: [
            {
              label: "看清单",
              href: assetsHref({
                work: context.workspaceId,
                episode: found.episode,
                tool: "list",
              }),
            },
          ],
        };
      return {
        text: "在分镜页里打开，点下面的按钮。",
        suggestions: link(found, input.tool),
      };
    },
  }),
};
