import { notesRequest, reviewRequest } from "@/lib/clip-quote";
import { rewriteClipText } from "@/services/clip-text";
import { auditConfig } from "@/services/director-audit-config";
import { failureText } from "../goal-store";
import {
  savedView,
  takeChecks,
  unseenView,
  viewTake,
  type TakeCheck,
  type TakeView,
} from "../take-review";
import {
  pageAction,
  reviewActionInputs as inputs,
  type PageAction,
  type PageActionContext,
  type PageActionReceipt,
} from "./page-actions";
import {
  atClip,
  clipAt,
  clipsOf,
  quote,
  VIDEO_ACTIONS,
  type Clips,
} from "./video-page";
import { workAgentGuidance } from "@/services/screenplay/skill-selection";

/** 一次最多新看几条，看过的不算。再多这一轮会等太久。 */
const MAX_NEW = 8;
const TOGETHER = 3;
const MAX_EDITS = 5;
const list = (numbers: number[]) => numbers.join("、");
const time = (ms: number) => `第 ${Number((ms / 1000).toFixed(1))} 秒`;
const sentence = (text: string) => text.replace(/[。！？；\s]*$/u, "。");

async function inTurns<T>(items: T[], run: (item: T) => Promise<void>) {
  const left = [...items];
  await Promise.all(
    Array.from({ length: TOGETHER }, async () => {
      for (let item = left.shift(); item; item = left.shift()) await run(item);
    })
  );
}

/** 这一段最近一次拍的几条。operationId 用来只看某一次开拍的。 */
function latestTakes(found: Clips, cardId: string, operationId?: string) {
  const history = found.groups.filter((group) => group.cardId === cardId);
  const group = history.find(
    (group) =>
      (!operationId || group.operationId === operationId) &&
      group.results.some(({ status }) => status === "COMPLETED")
  );
  return {
    group,
    ids: (group?.results ?? [])
      .filter(({ status }) => status === "COMPLETED")
      .map(({ id }) => id),
    taken: history
      .flatMap(({ results }) => results)
      .filter(({ status }) => status === "COMPLETED").length,
  };
}

const order = ["use", "trim", "look", "rewrite", "again"];
/** 几条里挑最省事的那条：能用的先，其次剪一下就行的。 */
const best = (takes: { id: string; view: TakeView }[]) =>
  takes.reduce((first, take) =>
    order.indexOf(take.view.verdict) < order.indexOf(first.view.verdict)
      ? take
      : first
  );

/** 一条结论写成一行话。 */
export function viewLine({
  verdict,
  good,
  problem,
  atMs,
  change,
  cut,
  seen,
}: TakeView) {
  const issue =
    problem &&
    sentence(`${atMs === undefined ? "" : `${time(atMs)}，`}${problem}`);
  if (!seen)
    return verdict === "again"
      ? `${issue}建议原样再拍一条。`
      : (issue ?? "自动检查没发现问题，画面请你看一眼。");
  if (verdict === "use")
    return `能用。${good ? sentence(good) : ""}${issue ? `小毛病：${issue}` : ""}`;
  if (verdict === "trim")
    return `剪一下就行。${issue}${[
      cut!.start && `开头剪掉 ${cut!.start} 秒`,
      cut!.end && `结尾剪掉 ${cut!.end} 秒`,
    ]
      .filter(Boolean)
      .join("，")}。`;
  if (verdict === "rewrite")
    return `建议改了再拍。${issue}改法：${sentence(change!)}`;
  if (verdict === "again") return `建议原样再拍一条，写法没问题。${issue}`;
  return `请你看一眼。${issue ?? ""}`;
}

/** 看拍好的片段，给结论，附上重拍要多少积分。 */
export async function reviewClips(
  context: PageActionContext,
  input: { episode?: number; clips?: number[] },
  operationId?: string
): Promise<PageActionReceipt> {
  const found = await clipsOf(context, input.episode);
  const wanted = (
    input.clips?.length
      ? [...new Set(input.clips)].map((at) => clipAt(found, context, at))
      : found.items.map((item, index) => ({ ...item, at: index + 1 }))
  ).map((item) => ({
    ...item,
    ...latestTakes(found, item.card.id, operationId),
  }));
  const shot = wanted.filter(({ ids }) => ids.length);
  const missed = wanted.filter(
    ({ ids, label }) => !ids.length && (operationId || label === "生成失败")
  );
  if (!shot.length)
    return {
      undone: true,
      text: missed.length
        ? `第 ${list(missed.map(({ at }) => at))} 段没拍成，没有片子可以看。没拍成的会退积分。`
        : "还没有拍好的片子，拍好了我再看。",
      suggestions: [
        ...(missed.length
          ? [
              {
                label: "再拍一次，先报价",
                message: `拍第 ${found.episode} 集第 ${list(missed.map(({ at }) => at))} 段，先报价`,
              },
            ]
          : []),
        { label: "看视频", href: found.href },
      ],
    };

  const ids = shot.flatMap(({ ids }) => ids);
  const checks = await takeChecks(context.userId, found.projectId, ids);
  const views = new Map<string, TakeView>();
  const todo: { id: string; check?: TakeCheck; taken: number }[] = [];
  const checking = new Set<string>();
  for (const { ids, taken } of shot)
    for (const id of ids) {
      const check = checks.get(id);
      const saved = savedView(check);
      const unseen = unseenView(check);
      if (saved) views.set(id, saved);
      else if (["queued", "running"].includes(check?.status ?? ""))
        checking.add(id);
      else if (unseen.verdict === "again") views.set(id, unseen);
      else todo.push({ id, check, taken });
    }
  const able = !!(await auditConfig(context.userId));
  const now = able ? todo.slice(0, MAX_NEW) : todo;
  const later = new Set(todo.slice(now.length).map(({ id }) => id));
  let done = 0;
  const agent = now.length
    ? await workAgentGuidance(context.userId, context)
    : "";
  await inTurns(now, async ({ id, check, taken }) => {
    const view = able
      ? await viewTake(context.userId, found.projectId, id, check, taken, agent)
      : undefined;
    views.set(id, view ?? unseenView(check));
    await context.progress?.(
      `正在看片，看了 ${++done} 条，共 ${now.length} 条`
    );
  });

  const rows = shot.flatMap(({ card, at, ids, group }) => {
    const takes = ids.flatMap((id) => {
      const view = views.get(id);
      return view ? [{ id, view }] : [];
    });
    if (!takes.length) return [];
    const pick = best(takes);
    return [
      {
        card,
        at,
        view: pick.view,
        // 拍了几条时说清说的是哪一条。
        text: `第 ${at} 段：${ids.length > 1 ? `第 ${found.numbers.get(pick.id)} 条最好。` : ""}${viewLine(pick.view)}${group?.cardVersion === card.version ? "" : "（拍完以后这一段又改过。）"}`,
      },
    ];
  });
  const waiting = shot.filter(
    ({ ids }) =>
      !ids.some((id) => views.has(id)) && ids.some((id) => checking.has(id))
  );
  const rest = shot.filter(
    ({ ids }) =>
      !ids.some((id) => views.has(id)) && ids.some((id) => later.has(id))
  );
  const retake = rows.filter(({ view }) =>
    ["rewrite", "again"].includes(view.verdict)
  );
  const prices = retake.length ? await quote(found, retake) : [];
  const total = prices.reduce((sum, { credits }) => sum + (credits ?? 0), 0);
  const stuck = prices.find(({ credits }) => credits === null);
  const good = rows.filter(({ view }) =>
    ["use", "trim"].includes(view.verdict)
  );
  const seen = rows.some(({ view }) => view.seen);
  const batch = retake.slice(0, MAX_EDITS).map(({ at }) => at);
  return {
    ...(!rows.length && { undone: true as const }),
    text: [
      rows.length &&
        `${found.label}${operationId ? "拍好了，" : ""}${seen ? "我看过了" : "先给你自动检查的结果"}：\n${rows.map(({ text }) => text).join("\n")}`,
      !able &&
        "你现在的文字模型看不了图，所以我没看画面，也不给重拍建议。换一个能看图的模型，我就能看。",
      able && rows.some(({ view }) => !view.seen) && seen
        ? "没写结论的那几段，这次没看成画面。"
        : able &&
          rows.length > 0 &&
          !seen &&
          "这次没看成画面，请你自己看一眼。",
      missed.length &&
        `第 ${list(missed.map(({ at }) => at))} 段没拍成，会退积分。`,
      waiting.length &&
        `第 ${list(waiting.map(({ at }) => at))} 段还在自动检查，大约半分钟，等一下再问我。`,
      rest.length &&
        `第 ${list(rest.map(({ at }) => at))} 段还没看，可以接着看。`,
      retake.length &&
        (stuck
          ? `第 ${stuck.number} 段现在还不能重拍：${stuck.issue}`
          : `重拍第 ${list(retake.map(({ at }) => at))} 段一共 ${total} 积分，还没有提交。`),
      seen && "我只看了抽出来的画面，声音请你自己听一遍。",
    ]
      .filter(Boolean)
      .join("\n\n"),
    suggestions: [
      ...(retake.length
        ? [
            {
              label: `按建议改第 ${list(batch)} 段，先报价`,
              message: notesRequest(found.episode, batch),
            },
          ]
        : []),
      ...(good.length && good.some(({ card }) => !inEdit(found, card.id))
        ? [
            {
              label: "拍好的都用上",
              message: `第 ${found.episode} 集拍好的都用上，放进剪辑`,
            },
          ]
        : []),
      ...(rest.length
        ? [
            {
              label: "接着看",
              message: reviewRequest(
                found.episode,
                rest.map(({ at }) => at)
              ),
            },
          ]
        : []),
      {
        label: "看视频",
        href: atClip(found.href, (retake[0] ?? rows[0] ?? shot[0]).at),
      },
    ],
  };
}
const inEdit = (found: Clips, cardId: string) =>
  found.items
    .find(({ card }) => card.id === cardId)
    ?.candidates.some(({ id }) => found.used.has(id));

/** 按看片建议改好文字，再报价。没有建议、或者拍完又改过的，只报价。 */
export async function applyReview(
  context: PageActionContext,
  input: { episode?: number; clips?: number[] }
): Promise<PageActionReceipt> {
  const found = await clipsOf(context, input.episode);
  const asked = input.clips?.length
    ? [...new Set(input.clips)].map((at) => clipAt(found, context, at))
    : found.items.map((item, index) => ({ ...item, at: index + 1 }));
  const takes = asked.map((item) => ({
    ...item,
    ...latestTakes(found, item.card.id),
  }));
  const checks = await takeChecks(
    context.userId,
    found.projectId,
    takes.flatMap(({ ids }) => ids)
  );
  const advised = takes.flatMap((item) => {
    const views = item.ids.flatMap((id) => {
      const view = savedView(checks.get(id));
      return view ? [{ id, view }] : [];
    });
    return [{ ...item, view: views.length ? best(views).view : undefined }];
  });
  // 没说哪几段时，就是看片时建议重拍的那几段。
  const chosen = (
    input.clips?.length
      ? advised
      : advised.filter(({ view }) =>
          ["rewrite", "again"].includes(view?.verdict ?? "")
        )
  ).slice(0, MAX_EDITS);
  if (!chosen.length)
    return {
      undone: true,
      text: "还没有要重拍的建议。要我先看一遍吗？",
      suggestions: [
        {
          label: "看看拍得怎么样",
          message: reviewRequest(found.episode),
        },
      ],
    };
  const edits = chosen.filter(
    ({ view, group, card, busy }) =>
      view?.verdict === "rewrite" &&
      !busy &&
      group?.cardVersion === card.version
  );
  const notes = new Map<number, string>();
  const failed = new Set<number>();
  const agent = edits.length
    ? await workAgentGuidance(context.userId, context)
    : "";
  const changed = new Map<string, Clips["cards"][number]>();
  await inTurns(edits, async ({ card, at, view }) => {
    try {
      const {
        card: next,
        before,
        after,
        check,
      } = await rewriteClipText(context.userId, card, view!.change!, agent);
      changed.set(card.id, next);
      const quoted = (lines: string[]) =>
        lines.map((text) => `> ${text}`).join("\n") || "> （没有）";
      notes.set(
        at,
        `第 ${at} 段按建议改好了。\n原来的：\n${quoted(before)}\n现在的：\n${quoted(after)}\n${check}`
      );
    } catch (error) {
      failed.add(at);
      notes.set(
        at,
        `第 ${at} 段没改成，文字没动：${failureText(error, "文字模型这次没有返回。")}`
      );
    }
  });
  if (changed.size)
    await found.save(found.cards.map((card) => changed.get(card.id) ?? card));
  for (const { at, view, card, group } of chosen)
    if (!notes.has(at))
      notes.set(
        at,
        view?.verdict === "rewrite" && group?.cardVersion !== card.version
          ? `第 ${at} 段拍完以后已经改过，没有再动。`
          : `第 ${at} 段照现在的写法再拍一条。`
      );
  const told = [...notes].sort(([a], [b]) => a - b).map(([, text]) => text);
  const clips = chosen.map(({ at }) => at).filter((at) => !failed.has(at));
  if (!clips.length)
    return {
      undone: true,
      text: told.join("\n\n"),
      suggestions: [
        {
          label: "再改一次",
          message: notesRequest(found.episode, [...failed]),
        },
        { label: "看视频", href: found.href },
      ],
    };
  const price = await VIDEO_ACTIONS.shoot_clips.run(context, {
    episode: found.episode,
    clips,
  });
  return { ...price, text: [...told, price.text].join("\n\n") };
}

/** 看片和按建议改。和视频页的清单一起登记。 */
export const REVIEW_ACTIONS: Record<keyof typeof inputs, PageAction> = {
  review_clips: pageAction({
    when: "作者问拍好的视频怎么样、哪段要重拍、哪条更好，或者让你看看片子时用。你会抽画面来看，给结论和改法。问拍到哪了用 check_video。",
    needs: "episode 第几集，没说就不填；clips 第几段，数组，没说或说全部时不填",
    cost: "用作者自己的文字模型",
    readOnly: true,
    input: inputs.review_clips,
    run: reviewClips,
  }),
  apply_review: pageAction({
    when: "你看过片、给过重拍建议以后，作者同意照建议改或照建议重拍时用。会改好文字再报价，不直接拍。作者自己说了别的改法时用 edit_clip_text。",
    needs: "episode 第几集，没说就不填；clips 第几段，数组，没说就不填",
    cost: "用作者自己的文字模型",
    input: inputs.apply_review,
    run: applyReview,
  }),
};
