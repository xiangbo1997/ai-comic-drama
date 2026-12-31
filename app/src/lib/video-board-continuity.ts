import { prepareDirectorCard } from "./director-preparation";
import type { TimedEpisode } from "./timed-storyboard";
import { directedShot } from "./video-board-file";
import {
  newContinuityMemory,
  inspectCast,
  readBoundary,
  remember,
  compareBoundary,
  type ContinuityStatus,
  type PlanIssue,
  type ReportIssue,
} from "./director-continuity";
import type { VideoBoardShot } from "./video-board-direction";
import { resolveIdentity } from "./episode-identity";
import type { VideoBoardCard } from "./video-board";
import {
  inspectShotCut,
  inspectShotState,
  type ContinuityNote,
} from "./shot-continuity";

export interface VideoBoardContinuityIssue {
  cardId: string;
  shotIndex: number;
  shotId: string;
  previousCardId?: string;
  previousShotId?: string;
  kind: ContinuityNote["kind"] | "source";
  message: string;
}
function shotCount(card: VideoBoardCard) {
  return Math.max(
    card.direction?.shots.length ?? 0,
    card.shotSources?.length ?? 0
  );
}
function shotId(card: VideoBoardCard, index: number) {
  return card.shotSources?.[index]?.shotId ?? `${card.id}/S${index + 1}`;
}

/** 只比较同场来源，旧画板跨卡必须显式指定前驱。缺少计划状态时不推断实拍结果。 */
export function inspectVideoBoardContinuity(
  cards: readonly VideoBoardCard[]
): VideoBoardContinuityIssue[] {
  const result: VideoBoardContinuityIssue[] = [];
  const byId = new Map(cards.map((card) => [card.id, card]));
  for (const [cardIndex, card] of cards.entries()) {
    for (let index = 0; index < shotCount(card); index++) {
      const current = card.direction?.shots[index];
      const location = {
        cardId: card.id,
        shotIndex: index,
        shotId: shotId(card, index),
      };
      for (const note of inspectShotState(
        current?.stateBefore,
        current?.stateAfter
      ))
        result.push({ ...location, ...note });
      const previousCard = index
        ? card
        : card.predecessorCardId
          ? byId.get(card.predecessorCardId)
          : cards[cardIndex - 1];
      if (!previousCard) continue;
      const prevIndex = index ? index - 1 : shotCount(previousCard) - 1;
      if (prevIndex < 0) continue;
      const previous = previousCard.direction?.shots[prevIndex];
      const prior = previousCard.shotSources?.[prevIndex];
      const source = card.shotSources?.[index];
      const edge = {
        ...location,
        previousCardId: previousCard.id,
        previousShotId: shotId(previousCard, prevIndex),
      };
      if (prior && source) {
        if (
          prior.episodeId !== source.episodeId ||
          prior.sceneId !== source.sceneId
        ) {
          if (!index && card.predecessorCardId)
            result.push({
              ...edge,
              kind: "source",
              message: "跨场或跨集引用了前卡尾帧，请核对后改用本场起画图。",
            });
          continue;
        }
        if (
          prior.revisionId !== source.revisionId ||
          prior.sourceBasis !== source.sourceBasis
        ) {
          result.push({
            ...edge,
            kind: "source",
            message: "相邻镜头的来源版本不同，请核对原稿后重新导入。",
          });
          continue;
        }
        if (prior.endMs !== source.startMs)
          result.push({
            ...edge,
            kind: "source",
            message: `原分镜在 ${prior.endMs}ms 与 ${source.startMs}ms 之间时间不连续，请核对卡片顺序及删减。`,
          });
      } else if (!index && !card.predecessorCardId) continue;
      if (!current || !previous) continue;
      for (const note of inspectShotCut(previous, current))
        result.push({
          ...edge,
          ...note,
          message:
            note.kind === "axis"
              ? note.message
              : `${note.message}。请核对前镜末与本镜入镜状态。`,
        });
    }
  }
  return result;
}

export type ContinuityReview = {
  cardId: string;
  shotId: string;
  shotIndex: number;
  status: ContinuityStatus;
  issues: PlanIssue[];
  evidence: string[];
};
type Origin = NonNullable<VideoBoardCard["shotSources"]>[number];
type BoundaryRecord = {
  cardId: string;
  shotId: string;
  source?: Origin;
  shot: VideoBoardShot;
};

// 与旧版的剪接建议分开。只核对导演预期，不从预期构造候选状态或自动采用结论。
export function reviewVideoBoardContinuity(
  cards: readonly VideoBoardCard[]
): ContinuityReview[] {
  const reviews: ContinuityReview[] = [];
  const identities = new Map<string, string>();
  const origins = new Set<string>();
  let memory = newContinuityMemory();
  let previous: BoundaryRecord | undefined;
  for (const card of cards) {
    for (let i = 0; i < shotCount(card); i++) {
      const shot = card.direction?.shots[i] ?? {};
      const source = card.shotSources?.[i];
      const plan = shot.continuityPlan;
      const id = shotId(card, i);
      const issues: PlanIssue[] = [];
      const issue: ReportIssue = (
        status,
        field,
        message,
        previousShotId,
        reviewOnly
      ) => {
        if (!issues.some((n) => n.message === message && n.field === field))
          issues.push({
            status,
            field,
            message,
            previousShotId,
            ...(reviewOnly && { reviewOnly }),
          });
      };
      const prior = previous;
      const edge = (status: PlanIssue["status"], message: string) =>
        issue(status, "edge", message, prior?.shotId);
      if (!source) issue("PENDING", "source", "缺少原镜号及剧集来源。");
      else {
        const origin = JSON.stringify([
          source.episodeId,
          source.revisionId,
          source.shotId,
        ]);
        if (origins.has(origin))
          issue("FAIL", "source", "原镜号重复，请核对镜头顺序。");
        origins.add(origin);
      }
      if (!shot.axis) issue("PENDING", "axis", "请补充机位轴侧。");
      inspectCast(
        shot,
        issue,
        Math.round((shot.seconds ?? card.duration) * 1000)
      );
      const strictState =
        shot.stateBefore?.continuityVersion === 2 ||
        shot.stateAfter?.continuityVersion === 2;
      if (strictState && !shot.lens?.trim())
        issue(
          "PENDING",
          "lens",
          "新版导演状态缺少焦距，请补充焦段或明确待核。"
        );
      if (strictState && !shot.composition?.trim())
        issue(
          "PENDING",
          "composition",
          "新版导演状态缺少构图，请补充画面构图或明确待核。"
        );
      const start = readBoundary(shot, "stateBefore", issue);
      const end = readBoundary(shot, "stateAfter", issue);
      for (const actor of plan?.cast ?? []) {
        for (const [key, value] of [
          ["id:" + actor.id, actor.name],
          ["name:" + actor.name.normalize("NFKC").toLowerCase(), actor.id],
          ...actor.aliases.map((alias) => [
            "name:" + alias.normalize("NFKC").toLowerCase(),
            actor.id,
          ]),
        ]) {
          const k = JSON.stringify([source?.episodeId, key]);
          if (identities.has(k) && identities.get(k) !== value)
            issue("FAIL", "cast", actor.name + " 跨镜人物编号或姓名不一致。");
          else identities.set(k, value);
        }
      }
      // 图片只提供身份交叉核对，不把图槽或文件中声明的编号当作授权。
      for (const ref of card.references) {
        if (
          !plan ||
          ref.kind !== "character" ||
          !ref.assetId ||
          ref.type !== "image" ||
          (shot.referenceIds && !shot.referenceIds.includes(ref.id))
        )
          continue;
        const person = resolveIdentity(ref.name, plan.cast);
        if (person && person.id !== ref.assetId)
          issue(
            "FAIL",
            "reference",
            ref.name + " 的参考图与导演人物编号不一致。"
          );
      }
      if (
        !i &&
        card.predecessorCardId &&
        prior?.cardId !== card.predecessorCardId
      )
        edge("PENDING", "前卡尾帧与相邻原镜不一致，请核对前驱。");
      if (plan?.previousShotId && plan.previousShotId !== prior?.shotId)
        edge(
          "PENDING",
          "缺少指定前镜 " + plan.previousShotId + "，请核对排序和来源。"
        );
      const last = prior?.shot.stateAfter;
      const sameEpisode =
        source && prior?.source && source.episodeId === prior.source.episodeId;
      const sameScene = sameEpisode && source.sceneId === prior.source?.sceneId;
      const sameLocation =
        start?.locationId && start.locationId === last?.locationId;
      const sameGroup =
        start?.continuityGroupId &&
        start.continuityGroupId === last?.continuityGroupId;
      const reset =
        !!start?.resetReason?.trim() &&
        start.continuityGroupId !== last?.continuityGroupId;
      if (sameEpisode && prior?.source) {
        if (
          source.revisionId !== prior.source.revisionId ||
          source.sourceBasis !== prior.source.sourceBasis
        )
          edge("FAIL", "前后镜来源版本不一致。");
        if (!reset && (!last || !last.locationId || !last.continuityGroupId))
          edge("PENDING", "缺少前镜 " + prior.shotId + " 的末态或空间依据。");
        if (prior.source.endMs !== source.startMs)
          edge("PENDING", "原镜时码不连续，请核对删减和顺序。");
        if (
          start &&
          last &&
          !sameGroup &&
          !reset &&
          (sameScene || sameLocation)
        )
          edge("PENDING", "同一空间切换连续组，需补时间跳跃或转场依据。");
      }
      if (
        !sameEpisode ||
        reset ||
        (!sameScene && !sameGroup && !sameLocation)
      ) {
        memory = newContinuityMemory();
      } else if (prior) {
        if (!prior.shot.axis) edge("PENDING", "缺少前镜机位轴侧。");
        const axisChanged = shot.axis !== prior.shot.axis;
        const neutral =
          shot.axis === "neutral" || prior.shot.axis === "neutral";
        if (
          axisChanged &&
          !neutral &&
          shot.axis &&
          prior.shot.axis &&
          !start?.axisChangeReason
        )
          issue(
            "FAIL",
            "edge",
            "机位越轴，需注明换轴原因及新站位。",
            prior.shotId,
            "axis"
          );
        if (start) {
          if (last?.locationId && start.locationId && !sameLocation)
            edge("FAIL", "连续拍摄的地点编号改变。");
          for (const key of ["light", "background"] as const) {
            if (last?.[key] && last[key] !== start[key])
              edge(
                "PENDING",
                (key === "light" ? "场景光线" : "场景背景") +
                  "改变，请核对转场依据。"
              );
          }
          for (const prop of start.props) {
            if (!prop.instanceId || memory.props.has(prop.instanceId)) continue;
            const priorProp = [...memory.props.values()].find(
              (p) => p.value.name === prop.name
            );
            if (priorProp && !prop.movementReason)
              issue(
                "PENDING",
                "props",
                prop.name + " 的实物编号改变，请说明是否换件。",
                priorProp.shotId
              );
          }
          compareBoundary(
            memory,
            start,
            issue,
            axisChanged || neutral ? "axis" : "cut"
          );
        }
      }
      if (start && end) {
        if (
          (start.locationId &&
            end.locationId &&
            start.locationId !== end.locationId) ||
          (start.continuityGroupId &&
            end.continuityGroupId &&
            start.continuityGroupId !== end.continuityGroupId)
        )
          issue("FAIL", "stateAfter", "同镜地点或连续组变化，请拆开核对。");
        const current = newContinuityMemory();
        remember(current, start, id);
        compareBoundary(
          current,
          end,
          issue,
          plan?.action?.trim() ? "action" : "still",
          plan?.action
        );
        for (const prop of end.props) {
          if (!prop.instanceId) continue;
          const old = start.props.find((p) => p.instanceId === prop.instanceId);
          if (
            !old &&
            start.props.some((p) => p.name === prop.name) &&
            !plan?.action
          )
            issue("FAIL", "props", prop.name + " 镜内实物编号发生变化。");
          if (
            old?.holder &&
            prop.holder &&
            old.holder !== prop.holder &&
            !prop.handover &&
            !plan?.action
          )
            issue("PENDING", "props", prop.name + " 需明确交接动作。");
        }
      }
      remember(memory, end, id);
      const status = issues.some((n) => n.status === "FAIL")
        ? "FAIL"
        : issues.length
          ? "PENDING"
          : "PASS";
      reviews.push({
        cardId: card.id,
        shotId: id,
        shotIndex: i,
        status,
        issues,
        evidence: [
          ...(source
            ? [source.shotId + " " + source.startMs + "–" + source.endMs + "ms"]
            : []),
          ...(start ? ["stateBefore"] : []),
          ...(end ? ["stateAfter"] : []),
          ...(plan ? ["continuityPlan.v1"] : []),
        ],
      });
      previous = { cardId: card.id, shotId: id, shot, source };
    }
  }
  return reviews;
}

export function blockingContinuityIssue(review: ContinuityReview) {
  // 对每个原因独立分类，未知原因保持阻断。保留原报告供逐镜复查。
  return (
    review.issues.find((n) => !n.reviewOnly && n.status === "FAIL") ??
    review.issues.find((n) => !n.reviewOnly)
  );
}
export type ContinuityGate = { conflicts: string[]; pending: string[] };

/** 冲突必须先改，待确认表示依据不足，由作者决定补齐还是按当前提示词生成。 */
export function continuityGates(
  cards: readonly VideoBoardCard[],
  prepare = true
) {
  const gates = new Map<string, ContinuityGate>();
  const managed = new Set(
    cards
      .filter(
        (c) =>
          c.shotSources?.length ||
          c.direction?.shots.some((s) => s.continuityPlan)
      )
      .map((c) => c.id)
  );
  for (const r of reviewVideoBoardContinuity(
    prepare ? cards.map((c) => prepareDirectorCard(c).card) : cards
  )) {
    if (!managed.has(r.cardId) || r.status === "PASS") continue;
    const reason = blockingContinuityIssue(r);
    if (!reason) continue;
    const gate = gates.get(r.cardId) ?? { conflicts: [], pending: [] };
    (reason.status === "FAIL" ? gate.conflicts : gate.pending).push(
      r.shotId +
        " · " +
        (reason.status === "FAIL" ? "连戏冲突" : "连戏待确认") +
        " · " +
        reason.message
    );
    gates.set(r.cardId, gate);
  }
  return gates;
}

export function continuityBlockers(
  cards: readonly VideoBoardCard[],
  prepare = true,
  acceptPending = false
) {
  const blocked = new Map<string, string[]>();
  for (const [id, { conflicts, pending }] of continuityGates(cards, prepare)) {
    const messages = acceptPending ? conflicts : [...conflicts, ...pending];
    if (messages.length) blocked.set(id, messages);
  }
  return blocked;
}

// 在分镜工作区直接投影原镜。不要构造临时画板或按画板限制截断长集。
export function reviewTimedContinuity(board: TimedEpisode) {
  let prior: string | undefined;
  const cards: VideoBoardCard[] = board.scenes.flatMap((scene) =>
    scene.segments.map((segment) => {
      const shots = segment.shots.map((shot) => {
        const value = directedShot(shot, prior);
        prior = shot.id;
        return value;
      });
      return {
        id: segment.id,
        title: scene.id,
        prompt: "",
        duration: Math.ceil((segment.endMs - segment.startMs) / 1000),
        aspectRatio: board.options.aspect,
        sourceSceneIds: [],
        references: [],
        direction: { shots },
        shotSources: segment.shots.map((shot) => ({
          episodeId: board.episodeId,
          sceneId: scene.id,
          segmentId: segment.id,
          shotId: shot.id,
          startMs: shot.startMs,
          endMs: shot.endMs,
        })),
      };
    })
  );
  return reviewVideoBoardContinuity(cards);
}
