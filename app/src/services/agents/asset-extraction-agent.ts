import { episodePlan, type PlanAction } from "../assets/episode-plan";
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
import { parseTraditionalScript } from "@/lib/timed-storyboard";
import { screenplayStoryboardBlock } from "@/lib/screenplay/storyboard-source";
import type { CreationRun } from "@/lib/creation-agent";
import { prisma } from "@/lib/prisma";
import { stableHash } from "@/lib/stable-hash";
import { readCanvasDocument } from "../creation-canvas";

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
  ready?: boolean;
  sources?: import("@/lib/assets/episode-list").Basis[];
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

// 只在当前正文仍与入库快照一致时使用原稿明确标记的关键道具。不能从其他聊天补全名单。
async function sourceProps(
  userId: string,
  run: CreationRun,
  workspaceId: string,
  text: string
) {
  if (!run.result?.assetIds?.length) return [];
  const task = await prisma.generationTask.findFirst({
    where: {
      id: run.id,
      type: "SCRIPT_PARSE",
      status: "COMPLETED",
      AND: [
        { input: { path: ["kind"], equals: "creation_agent" } },
        { input: { path: ["userId"], equals: userId } },
      ],
      output: { path: ["writingWorkspaceId"], equals: workspaceId },
    },
    select: { input: true },
  });
  const { canvasSource, conversationThread, sourceBasis, operationId } = record(
    task?.input
  );
  if (
    !label(canvasSource) ||
    !label(conversationThread) ||
    !label(sourceBasis) ||
    canvasSource === operationId
  )
    return [];
  const turn = await prisma.generationTask.findFirst({
    where: {
      type: "SCRIPT_PARSE",
      status: "COMPLETED",
      AND: [
        { input: { path: ["kind"], equals: "creation_conversation_turn" } },
        { input: { path: ["userId"], equals: userId } },
        { input: { path: ["thread"], equals: label(conversationThread) } },
        { input: { path: ["requestId"], equals: label(canvasSource) } },
      ],
      output: { path: ["screenplayIntent"], equals: "discussion" },
    },
    select: { output: true },
  });
  const doc = readCanvasDocument(
    label(record(record(turn?.output).receipt).text)
  );
  if (!doc || doc.draft.text !== text || stableHash(doc.draft) !== sourceBasis)
    return [];
  return [...doc.keyProps];
}

// 仅归一化提取用的副本。保留行号，让跨行台词、场景标题和表格不会变成虚构角色。
function formattedShots(
  order: number,
  text: string,
  assets: AssetCandidate[]
): ContinuityShot[] {
  const places = assets.filter((a) => a.kind === "location").map((a) => a.name);
  const cast = assets.filter((a) => a.kind === "character").map((a) => a.name);
  const props = assets.filter((a) => a.kind === "prop").map((a) => a.name);
  const shots: ContinuityShot[] = [];
  let location: string | undefined;
  let speaker: string | undefined;
  const placeName = (raw: string) => {
    const name = raw
      .split(/[，,]/u)[0]
      .split(/[·•]/u)
      .filter(
        (part) =>
          !/^(?:内|外|日|夜|日内|日外|夜内|夜外|清晨|上午|中午|下午|傍晚|深夜|稍后|白天|夜晚)$/u.test(
            part.trim()
          )
      )
      .join("")
      .trim();
    if (!name || places.includes(name)) return name;
    // 空间简称只归到唯一匹配的档案，多处同名保留待核对，不能误计入两处。
    const matches = places.filter(
      (p) =>
        (name.length >= 3 && p.includes(name)) ||
        (name.length >= 3 && p.endsWith(name.slice(-3))) ||
        (name.length >= 4 &&
          p.slice(0, -2).includes(name.slice(0, -2)) &&
          p.endsWith(name.slice(-2)))
    );
    return matches.length === 1 ? matches[0] : name;
  };
  for (const [i, original] of text.split(/\r?\n/u).entries()) {
    const line = original.trim().replaceAll("**", "").replaceAll("__", "");
    if (!line) continue;
    const id = order + "/L" + (i + 1);
    if (
      /^#{1,6}\s*(?:片尾字幕|附录|资产汇总)|^【(?:AI真人视频生成)?分镜提示词】/u.test(
        line
      )
    )
      break;
    const heading = line.replace(/^#{1,6}\s*/u, "");
    if (
      /^(?:第[\d零一二两三四五六七八九十百]+场|场?\d+[-—–]\d+)/u.test(heading)
    ) {
      const title = heading.replace(
        /^(?:第[\d零一二两三四五六七八九十百]+场|场?\d+[-—–]\d+)[\s:：、]*/u,
        ""
      );
      location =
        title.includes("·") || places.includes(title)
          ? placeName(title)
          : undefined;
      speaker = undefined;
      continue;
    }
    const back = heading.match(/^【回到(.+)】$/u);
    if (back) {
      location = placeName(back[1]);
      speaker = undefined;
      continue;
    }
    const place = heading.match(
      /^(?:场景|地点|回忆[一二三四五六七八九十\d]*|闪回[一二三四五六七八九十\d]*)\s*[：:]\s*(.+)$/u
    );
    if (place) {
      location = placeName(place[1]);
      speaker = undefined;
      continue;
    }
    if (
      /^(?:[#>|]|-{3,}|(?:预计时长|时长|人物|角色|出场人物|道具|主要道具|金额|时间|音效|字幕|制作注|拍摄注|屏显)\s*[：:])/u.test(
        line
      )
    )
      continue;
    const speech = line.match(
      /^([^：:△【“「，。！？,]{1,48})\s*[：:]\s*(.*)$/u
    );
    const voice = speech && !/^(?:动作|镜头|画面|特写)$/u.test(speech[1]);
    if (voice) {
      speaker = visibleSpeakerName(speech[1]);
      if (!speech[2]) continue;
    }
    // 空字符串表示上一行是画外音标签。台词不作为道具或其他角色出镜的证据。
    const dialogue =
      voice ||
      (speaker !== undefined && !/^[△【]/u.test(line)) ||
      /^[“「]/u.test(line);
    const action = dialogue ? "" : line.replace(/^△/u, "");
    const visible = dialogue ? speaker : undefined;
    speaker = undefined;
    if (dialogue && !visible) continue;
    if (/^【[^】]+】$/u.test(action) && !props.some((p) => action.includes(p)))
      continue;
    shots.push({
      id,
      episodeId: String(order),
      location,
      text: action,
      speaker: visible,
      characters: visible ? [visible] : cast.filter((n) => action.includes(n)),
    });
  }
  return shots;
}

// 未交接的连续剧还没有制作镜头。用正文行号定位证据，清单只提供名称，不证明出镜。
async function screenplayShots(
  userId: string,
  workspaceId: string,
  run: CreationRun,
  assets: AssetCandidate[]
) {
  const artifacts = await prisma.writingArtifact.findMany({
    where: {
      workspaceId,
      kind: "script",
      workspace: { userId, deletedAt: null },
      currentRevision: { candidate: false },
    },
    select: { unitKey: true, currentRevision: { select: { text: true } } },
  });
  const sourceText =
    artifacts.length === 1 && artifacts[0].currentRevision?.text;
  const core = sourceText
    ? await sourceProps(userId, run, workspaceId, sourceText)
    : [];
  const shots = artifacts.flatMap(
    ({ unitKey, currentRevision }): ContinuityShot[] => {
      const order = Number(unitKey.match(/^episode-(\d+)$/u)?.[1]);
      const text = currentRevision?.text;
      if (!order || !text) return [];
      if (
        (run.result?.assetIds?.length &&
          /^场\d+[-—–]\d+[\s:：]+.+·.+/mu.test(text)) ||
        /^(?:#{1,6}\s*(?:第.+场|场?\d+[-—–]\d+)|\*\*(?:人物|场景|角色)\s*[：:])/mu.test(
          text
        )
      )
        return formattedShots(order, text, assets);
      const list = (match?: string) =>
        (match ?? "")
          .split(/[、，,；;]/u)
          .map((name) => name.trim())
          .filter(Boolean);
      const props = list(text.match(/^主要道具\s*[：:](.+)$/mu)?.[1]);
      const cast = list(text.match(/^出场人物\s*[：:](.+)$/mu)?.[1]);
      const source = screenplayStoryboardBlock(order, "", text);
      return parseTraditionalScript(source).episodes.flatMap(({ id, scenes }) =>
        scenes.flatMap((scene) => {
          const location = scene.location.replace(
            /^.{1,16}(?:内|外|早晨|清晨|上午|下午|傍晚|夜晚)·/u,
            ""
          );
          const prefix = id + "/" + scene.id + "/";
          return [
            ...(location
              ? location.split(/[／/]/u).map((place) => ({
                  id: prefix + "场景",
                  location: place.trim(),
                  text: "",
                }))
              : []),
            ...scene.lines.map((line) => {
              const speaker = visibleSpeakerName(line.speaker ?? "");
              const action = line.kind === "action" ? line.text : "";
              return {
                id: prefix + "L" + line.line,
                episodeId: id,
                text: action,
                speaker,
                characters: speaker
                  ? [speaker]
                  : [...cast, ...scene.characters].filter((name) =>
                      action.includes(name)
                    ),
                props: [...props, ...scene.props].filter((name) =>
                  action.includes(name)
                ),
              };
            }),
          ];
        })
      );
    }
  );
  if (core.length)
    shots.push({ id: "1/核心道具表", text: "", important: core });
  return shots;
}

/** 主 Agent 的只读资产规划，不调用图像模型，不创建资产，也不产生费用。 */
export async function planCreationAssets(
  userId: string,
  run: CreationRun,
  productionProjectIds?: string[],
  request?: PlanAction
): Promise<AssetExtractionPlan> {
  if (!run.result)
    return {
      decisions: [],
      selectedAssetIds: [],
      summary: "剧本尚未保存，暂时没有可分析的镜头。",
    };
  const sharedScreenplaySource =
    !productionProjectIds &&
    run.workflow === "screenplay" &&
    run.result.storyboardId.startsWith("screenplay:") &&
    run.writingVersion != null &&
    !run.result.episodes.length;
  if (sharedScreenplaySource && request) {
    return episodePlan(userId, run, request);
  }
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
  const fromScript =
    !snapshot.length &&
    productionProjectIds === undefined &&
    run.workflow === "screenplay" &&
    !run.result.episodes.length;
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
  const shots = fromScript
    ? await screenplayShots(
        userId,
        run.writingWorkspaceId ?? run.result.screenplayId,
        run,
        candidates
      )
    : snapshot.length
      ? snapshot
      : await productionShots(
          userId,
          productionProjectIds ??
            run.result.episodes.map(({ projectId }) => projectId)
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
  const decisions =
    snapshot.length || fromScript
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
    summary: `资产提取 Agent ${fromScript ? "根据已保存的分集正文初筛，未交接制作。" : ""}已核对 ${decisions.length} 项候选，保留 ${kept} 项作为连戏参考，略过 ${skipped} 项重复或不需固定外观的候选。每个视频镜头最多使用 9 张参考图，普通物件按原稿随镜生成。`,
  };
}
