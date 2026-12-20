import {
  type AssetDecision,
  type ContinuityShot,
} from "@/lib/assets/importance";
import {
  mergeContinuityProps,
  mentionedProductionProps,
  productionShotEvidence,
  uniqueProductionShots,
} from "@/lib/assets/production-shot-evidence";
import { visibleSpeakerName } from "@/lib/assets/subject-evidence";
import type { CreationRun } from "@/lib/creation-agent";
import { prisma } from "@/lib/prisma";

type AssetCandidate = {
  aliases?: string[];
  manual?: boolean;
  id?: string;
  kind: "character" | "location" | "prop";
  name: string;
};

export type AssetExtractionPlan = {
  decisions: AssetDecision[];
  selectedAssetIds: string[];
  summary: string;
};

export { buildAssetDecisions } from "@/lib/assets/asset-extraction-decisions";
import { buildAssetDecisions } from "@/lib/assets/asset-extraction-decisions";

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
function rows(value: unknown) {
  return Array.isArray(value) ? value.map(record) : [];
}
function label(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}
function names(value: unknown) {
  return Array.isArray(value)
    ? value
        .map((entry) => label(entry) || label(record(entry).name))
        .filter(Boolean)
    : [];
}

// 导演列出的本镜道具发生持有人或外观变化时，即便只出现一次也需要固定状态。
function changedProps(shot: Record<string, unknown>, visible: string[]) {
  const before = new Map(
    rows(record(shot.stateBefore).props).map((prop) => [label(prop.name), prop])
  );
  return rows(record(shot.stateAfter).props).flatMap((prop) => {
    const name = label(prop.name);
    const prior = before.get(name);
    return visible.includes(name) &&
      prior &&
      (prior.state !== prop.state || prior.holder !== prop.holder)
      ? [name]
      : [];
  });
}

function snapshotShots(value: unknown): ContinuityShot[] {
  return rows(record(value).boards).flatMap((board, boardIndex) =>
    rows(board.scenes).flatMap((scene, sceneIndex) =>
      rows(scene.segments).flatMap((segment, segmentIndex) =>
        rows(segment.shots).map((shot, shotIndex) => {
          const direction = record(shot.direction);
          const focus = label(direction.focus);
          const visual = label(shot.visual);
          const text = [
            [label(shot.shotSize), focus || visual].filter(Boolean).join(" "),
            focus && visual,
            label(shot.action),
            label(direction.performance),
          ]
            .filter(Boolean)
            .join("\n");
          const speaker = visibleSpeakerName(label(shot.speaker));
          const mentioned = (name: string) => text.includes(name);
          const characters = [
            ...new Set(
              [
                ...names(direction.characters),
                ...names(shot.castReferences),
                ...names(scene.characters).filter(mentioned),
                speaker,
              ].filter(Boolean)
            ),
          ];
          const manualCharacters = [
            ...names(direction.characters),
            ...names(shot.castReferences),
          ];
          const layers = rows(shot.evidenceLayers)
            .map((layer) => label(layer.prop))
            .filter(Boolean);
          const props = [
            ...new Set([
              ...names(direction.props),
              ...names(scene.props).filter(mentioned),
              ...layers,
            ]),
          ];
          return {
            id: [
              label(board.episodeId) || String(boardIndex + 1),
              label(scene.id) || String(sceneIndex + 1),
              label(shot.id) || `${segmentIndex + 1}-${shotIndex + 1}`,
            ]
              .map(encodeURIComponent)
              .join("/"),
            text,
            characters,
            props,
            location: label(scene.location),
            speaker,
            important: [...layers, ...changedProps(shot, props)],
            ...(manualCharacters.length && { manualCharacters }),
          };
        })
      )
    )
  );
}

async function productionShots(
  userId: string,
  projectIds: string[]
): Promise<ContinuityShot[]> {
  if (!projectIds.length) return [];
  const scenes = await prisma.scene.findMany({
    where: { projectId: { in: projectIds }, project: { userId } },
    orderBy: { order: "asc" },
    select: {
      id: true,
      projectId: true,
      order: true,
      description: true,
      actionBeat: true,
      shotType: true,
      locationKey: true,
      selectedCharacterIds: true,
      sceneCharacters: {
        where: { character: { userId } },
        select: {
          characterId: true,
          dialogue: true,
          character: { select: { name: true } },
        },
      },
    },
  });
  const missing = scenes.flatMap((scene) =>
    scene.selectedCharacterIds.filter(
      (id) =>
        !scene.sceneCharacters.some(({ characterId }) => characterId === id)
    )
  );
  const extra = missing.length
    ? await prisma.projectCharacter.findMany({
        where: {
          projectId: { in: projectIds },
          project: { userId },
          characterId: { in: [...new Set(missing)] },
          character: { userId },
        },
        select: {
          projectId: true,
          characterId: true,
          character: { select: { name: true } },
        },
      })
    : [];
  const linked = new Map(
    extra.map(({ projectId, characterId, character }) => [
      `${projectId}/${characterId}`,
      character.name,
    ])
  );
  const episodes = new Map(projectIds.map((id, index) => [id, index + 1]));
  return uniqueProductionShots(scenes)
    .sort(
      (a, b) =>
        episodes.get(a.projectId)! - episodes.get(b.projectId)! ||
        a.order - b.order
    )
    .map((scene) => {
      const { text, important } = productionShotEvidence(scene);
      const characters = [
        ...scene.sceneCharacters.map(({ character }) => character.name),
        ...scene.selectedCharacterIds.flatMap((id) => {
          const name = linked.get(`${scene.projectId}/${id}`);
          return name ? [name] : [];
        }),
      ];
      return {
        id: `${episodes.get(scene.projectId)}/${scene.order}/${scene.id}`,
        text,
        characters: [...new Set(characters)],
        props: important,
        speaker: scene.sceneCharacters.find(({ dialogue }) => dialogue?.trim())
          ?.character.name,
        location: scene.locationKey ?? undefined,
        important,
      };
    });
}

// 制作副本只保留画面描述。用与实际选图相同的名称消歧，防止短名借用长名的镜头证据。
function productionDecisions(
  candidates: AssetCandidate[],
  shots: ContinuityShot[]
) {
  const props = candidates
    .filter(({ kind }) => kind === "prop")
    .map((candidate, index) => ({
      id: String(index),
      name: candidate.name,
      aliases: candidate.aliases,
      candidate,
    }));
  const decisions = buildAssetDecisions(
    candidates.filter(({ kind }) => kind !== "prop"),
    shots
  );
  if (!props.length) return decisions;
  const evidence = shots.map(({ id, text, important }) => ({
    id,
    important,
    matches: mentionedProductionProps(props, text),
  }));
  for (const { id: propId, candidate } of props) {
    const appearances = evidence.flatMap(({ id, matches, important }) => {
      const match = matches.get(propId);
      return match ? [{ id, text: match.text, important }] : [];
    });
    decisions.push(...buildAssetDecisions([candidate], appearances));
  }
  return decisions.sort(
    (a, b) =>
      Number(b.selected) - Number(a.selected) ||
      b.score - a.score ||
      a.name.localeCompare(b.name, "zh-Hans-CN")
  );
}

/** 主 Agent 的只读资产规划，不调用图像模型，不创建资产，也不产生费用。 */
export async function planCreationAssets(
  userId: string,
  run: CreationRun,
  productionProjectIds?: string[]
): Promise<AssetExtractionPlan> {
  if (!run.result)
    return {
      decisions: [],
      selectedAssetIds: [],
      summary: "剧本尚未保存，暂时没有可分析的镜头。",
    };
  // 已绑定制作副本时只看这些副本，不能把原稿或旧版镜头算成复现证据。
  const revision =
    productionProjectIds === undefined
      ? await prisma.timedStoryboardRevision.findFirst({
          where: { userId, scope: run.result.storyboardId },
          orderBy: { version: "desc" },
          select: { document: true },
        })
      : undefined;
  const snapshot = [
    ...new Map(
      snapshotShots(revision?.document).map((shot) => [shot.id, shot])
    ).values(),
  ];
  const shots = snapshot.length
    ? snapshot
    : await productionShots(
        userId,
        productionProjectIds ??
          run.result.episodes.map(({ projectId }) => projectId)
      );
  const assets = await prisma.libraryAsset.findMany({
    where: {
      userId,
      deletedAt: null,
      ...(run.result.assetIds?.length
        ? { id: { in: run.result.assetIds } }
        : {
            revisions: {
              some: { source: { path: ["runId"], equals: run.id } },
            },
          }),
    },
    select: {
      id: true,
      name: true,
      kind: true,
      instances: {
        where: {
          userId,
          projectId: { in: run.result.episodes.map((ep) => ep.projectId) },
        },
        select: { id: true },
        take: 1,
      },
    },
  });
  const candidates: AssetCandidate[] = assets.flatMap((asset) =>
    ["character", "location", "prop"].includes(asset.kind)
      ? [
          {
            id: asset.id,
            ...(asset.instances?.length && { manual: true }),
            kind: asset.kind as AssetCandidate["kind"],
            name: asset.name,
          },
        ]
      : []
  );
  // 资产库只保存了已通过初筛的项目。把分镜中出现过但被初筛略过的名字
  // 加回只读决策表，用户才能看到“为什么不建档”，同时不改变资产库内容。
  const candidateMap = new Map<string, AssetCandidate>(
    candidates.map((candidate) => [
      `${candidate.kind}:${candidate.name.normalize("NFKC").trim().toLowerCase()}`,
      candidate,
    ])
  );
  for (const shot of shots) {
    for (const [kind, names] of [
      ["character", shot.characters ?? []],
      ["prop", shot.props ?? []],
      ["location", shot.location ? [shot.location] : []],
    ] as const) {
      for (const name of names) {
        const key = `${kind}:${name.normalize("NFKC").trim().toLowerCase()}`;
        if (!candidateMap.has(key)) candidateMap.set(key, { kind, name });
      }
    }
  }
  const all = [...candidateMap.values()];
  const merged = new Map<string, string>();
  const canonical = mergeContinuityProps(all, shots, merged);
  // 归并只影响自动参考。人工绑定保持可见，别名及其来源仍可在略过列表中核对。
  const aliases = all.filter((a) => a.kind === "prop" && merged.has(a.name));
  const decisions = snapshot.length
    ? buildAssetDecisions(
        canonical,
        shots.map((shot) => {
          const rename = (name: string) => merged.get(name) ?? name;
          return {
            ...shot,
            props: shot.props?.map(rename),
            important: shot.important?.map(rename),
            text: [...merged]
              .sort(([a], [b]) => b.length - a.length)
              .reduce(
                (text, [from, to]) =>
                  text.replaceAll(from, (name, index: number) =>
                    to.endsWith(name) &&
                    text.slice(0, index).endsWith(to.slice(0, -name.length))
                      ? name
                      : to
                  ),
                shot.text
              ),
          };
        })
      )
    : productionDecisions(canonical, shots);
  for (const alias of buildAssetDecisions(aliases, shots)) {
    const original = aliases.find(
      (a) => a.name.normalize("NFKC").trim() === alias.name
    );
    if (!original) continue;
    decisions.push(
      original.manual
        ? alias
        : {
            ...alias,
            selected: false,
            score: 0,
            reason: `与「${merged.get(original.name)}」为同一道具，沿用同一张参考图，原稿保留原称呼。`,
          }
    );
  }
  const selectedAssetIds = decisions.flatMap((decision) =>
    decision.selected && decision.assetId ? [decision.assetId] : []
  );
  const kept = decisions.filter((decision) => decision.selected).length;
  const skipped = decisions.length - kept;
  return {
    decisions,
    selectedAssetIds,
    summary: `资产提取 Agent 已核对 ${decisions.length} 项候选，保留 ${kept} 项作为连戏参考，略过 ${skipped} 项重复或不需固定外观的候选。每个视频镜头最多使用 9 张参考图，普通物件按原稿随镜生成。`,
  };
}
