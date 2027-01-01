import type { VideoBoardCard } from "./video-board";
import { resolveIdentity } from "./episode-identity";

const missing = (s?: string | null) =>
  !s?.trim() ||
  /^(未指定|未确认|待核对|待确认|未知|不详|待补|不明|unknown|[?？-]+)$/iu.test(
    s.trim()
  );

export type DirectionChange = {
  shotId: string;
  field: string;
  value: string;
  reason: string;
};

// 只在拍摄副本补空项。不能推断身份、服装、实物编号、归属或已经拍到的内容。
export function prepareDirectorCard(original: VideoBoardCard) {
  const changes: DirectionChange[] = [];
  if (
    (typeof process !== "undefined" && process.env.DIRECTOR_PREPARE === "0") ||
    !original.shotSources?.length ||
    !original.direction
  )
    return { card: original, changes };
  const card = structuredClone(original);
  for (const [i, s] of card.direction!.shots.entries()) {
    const p = s.continuityPlan,
      source = card.shotSources![i];
    if (!p || !source || source.locked || !s.stateBefore || !s.stateAfter)
      continue;
    const fill = (
      obj: object,
      key: string,
      value: string | undefined,
      reason: string,
      owner = ""
    ) => {
      const fields = obj as Record<string, string>;
      if (!missing(fields[key]) || missing(value)) return;
      fields[key] = value!;
      changes.push({
        shotId: source.shotId,
        field: owner + key,
        value: value!,
        reason,
      });
    };
    const names = p.visible.join("、").slice(0, 130);
    fill(s, "size", p.visible.length > 2 ? "全景" : "中景", "按出镜人数取景");
    fill(
      s,
      "lens",
      /特写/.test(s.size!)
        ? "85mm"
        : /全景|远景/.test(s.size!)
          ? "35mm"
          : "50mm",
      "按景别选择焦段"
    );
    fill(s, "position", "平视固定机位", "保持空间关系");
    fill(
      s,
      "composition",
      names ? names + "入画，保留视线空间" : "主体居中，保留动作空间",
      "依据出镜清单构图"
    );
    fill(s, "axis", "neutral", "缺少轴侧时沿轴线取景");
    for (const [boundary, state, other] of [
      ["入镜", s.stateBefore, s.stateAfter],
      ["镜末", s.stateAfter, s.stateBefore],
      ["画外入镜", p.offscreenBefore, p.offscreenAfter],
      ["画外镜末", p.offscreenAfter, p.offscreenBefore],
    ] as const) {
      if (!state) continue;
      for (const [j, a] of state.characters.entries()) {
        const peer = other?.characters.find(
          (b) =>
            a.characterId &&
            b.characterId === a.characterId &&
            !a.movementReason &&
            !b.movementReason
        );
        const who = resolveIdentity(a.name, p.cast);
        const speaker = p.cast.find((c) => c.id === p.speakerId);
        const target =
          speaker && speaker.id !== who?.id
            ? speaker.name
            : (p.visible.find(
                (n) => resolveIdentity(n, p.cast)?.id !== who?.id
              ) ??
              s.focus ??
              "画外前方");
        const prefix = boundary + "·" + a.name + "·";
        const keep = (
          k:
            | "gaze"
            | "pose"
            | "anchorId"
            | "position"
            | "screenSide"
            | "facing",
          fallback: string,
          why: string
        ) => {
          const v = peer?.[k];
          fill(
            a,
            k,
            missing(v) ? fallback : v,
            missing(v) ? why : "同镜无位移，沿用另一端",
            prefix
          );
        };
        keep("anchorId", state.locationId ?? "", "沿用场景定位");
        keep(
          "screenSide",
          state.characters.length === 1 ? "center" : j % 2 ? "right" : "left",
          "按同框顺序安排"
        );
        keep(
          "position",
          a.screenSide === "left"
            ? "画面左侧"
            : a.screenSide === "right"
              ? "画面右侧"
              : a.screenSide === "out"
                ? "画外"
                : "画面中央",
          "按画面方位安排"
        );
        keep("pose", "保持当前姿态", "避免凭空换姿势");
        keep("gaze", target.slice(0, 160), "按说话人和对手安排视线");
        keep("facing", a.gaze?.slice(0, 160) ?? "画外前方", "顺着视线安排朝向");
      }
      for (const prop of state.props) {
        const peer = other?.props.find(
          (x) =>
            x.instanceId &&
            x.instanceId === prop.instanceId &&
            x.holder === prop.holder &&
            !x.handover &&
            !prop.handover &&
            !x.movementReason &&
            !prop.movementReason
        );
        const prefix = boundary + "·" + prop.name + "·";
        fill(
          prop,
          "position",
          !missing(peer?.position)
            ? peer?.position
            : prop.holder
              ? prop.holder.slice(0, 120) + "手中"
              : undefined,
          "同一实物的持有关系",
          prefix
        );
        fill(prop, "state", peer?.state, "同一实物未发生交接", prefix);
      }
    }
    const audio = s.cues?.audio;
    if (
      audio &&
      audio.delivery !== "silent" &&
      p.dialogue &&
      !p.dialogueLines?.length
    ) {
      const end = Math.round((s.seconds ?? card.duration) * 1000);
      for (const [key, value] of [
        ["speechStartMs", 0],
        ["speechEndMs", end],
      ] as const)
        if (audio[key] == null) {
          audio[key] = value;
          changes.push({
            shotId: source.shotId,
            field: key,
            value: String(value),
            reason: "使用单句可用时间窗",
          });
        }
    }
  }
  return { card: changes.length ? card : original, changes };
}
