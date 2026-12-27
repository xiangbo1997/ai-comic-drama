import type { CreationReceipt } from "@/lib/creation-conversation";
import type { MusePerformancePreview } from "@/lib/muse-performance";
import { stableHash } from "@/lib/stable-hash";

export function matchingPreview(
  saved: CreationReceipt,
  current: CreationReceipt
) {
  const a = saved.episodeBoard,
    b = current.episodeBoard;
  const draft = saved.musePerformance;
  return !!(
    a &&
    b &&
    a.projectId &&
    a.revisionId &&
    a.projectId === b.projectId &&
    a.revisionId === b.revisionId &&
    a.episode === 1 &&
    b.episode === 1 &&
    (saved.museSourceVersion === undefined ||
      saved.museSourceVersion === current.museSourceVersion) &&
    a.sceneIds?.join() === "1-1" &&
    b.sceneIds?.join() === "1-1" &&
    !current.pending &&
    !saved.pending &&
    draft?.version === "muse-v2.1" &&
    draft.submissionAuthorized === false &&
    draft.segments.flatMap((s) => s.shots.map((x) => x.shotId)).join() ===
      Array.from({ length: 9 }, (_, i) => "1-1/S" + (i + 1)).join() &&
    stableHash(draft) === stableHash(current.musePerformance)
  );
}

export function describePerformance(
  plan: MusePerformancePreview,
  version: number
) {
  const refs = plan.segments
    .flatMap((s) => s.references)
    .filter((r) => r.mediaId);
  const names = (purpose: string) =>
    [
      ...new Set(
        refs
          .filter((r) => r.purposes.some((p) => p === purpose))
          .map((r) => r.name)
      ),
    ].join("、");
  const identities = names("identity"),
    costumes = names("costume"),
    space = names("space"),
    props = names("prop");
  const groups = plan.segments.map(
    (s) =>
      s.shots.map((x) => x.shotId.split("/").at(-1)).join("＋") +
      " " +
      s.seconds +
      " 秒"
  );
  const missing = plan.missingProps
    .filter((p) => p.required)
    .map((p) => p.name);
  return [
    `第 1 集 1-1 九镜的 Muse 分段预览已完成，共 ${groups.length} 段，导演原时长 ${plan.directorMs / 1000} 秒，计划素材 ${plan.generationMs / 1000} 秒，建议剪辑 ${plan.editMs / 1000} 秒。`,
    groups.join("，") + "。",
    `沿用导演分镜 v${version}，预览没有重写分镜或生成新图片。`,
    identities &&
      (identities === costumes
        ? "已关联人物身份与服装图 " + identities + "。"
        : "已关联人物身份图 " + identities + "。"),
    costumes && identities !== costumes && "已关联服装图 " + costumes + "。",
    space && "已关联场景图 " + space + "。",
    props && "已关联道具图 " + props + "。",
    missing.length > 0 && "未关联的关键道具图有" + missing.join("、") + "。",
  ]
    .filter(Boolean)
    .join("\n");
}
