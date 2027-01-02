import type { EpisodeList } from "@/lib/assets/episode-list";
import {
  baseVariant,
  itemState,
  needsImage,
} from "@/lib/assets/episode-progress";
import type { AssetKind, AssetSnapshot } from "@/lib/assets/types";
import { VISUAL_STYLES } from "@/lib/screenplay/visual-styles";
import { prisma } from "@/lib/prisma";
import { stableHash } from "@/lib/stable-hash";
import { getSystemConfigs } from "@/lib/system-config";
import { episodeList } from "./episode-list";
import { readEpisodeSource } from "./episode-source";
import { defaultAssetImageModel, queueAssetMainImage } from "./generation";
import { designLooks } from "./looks";
import { openListRecords, PROFILE_KINDS } from "./list-records";
import {
  assetCandidateHash,
  AssetStoreError,
  readAsset,
  readAssetsByIds,
} from "./store";

export type EpisodeAssets = {
  list: EpisodeList;
  assets: AssetSnapshot[];
  /** 剧本现在定的画风，出图都按它画。 */
  style: string;
};
export type ImageQuote = {
  /** 确认时原样带回。清单、单价或模型变了就对不上，要重新报价。 */
  token: string;
  items: { id: string; name: string; redraw: boolean }[];
  model: string;
  price: number;
  total: number;
  credits: number;
};
type Target = { workspaceId: string; episode: number };

/** 这一集的清单，和每一样现有的图。 */
export const readEpisodeAssets = async (userId: string, target: Target) =>
  (await load(userId, target)).view;

async function load(userId: string, { workspaceId, episode }: Target) {
  const [source, work] = await Promise.all([
    readEpisodeSource(userId, workspaceId, episode),
    prisma.writingWorkspace.findFirstOrThrow({
      where: { id: workspaceId, userId },
      select: { settings: true, operationId: true },
    }),
  ]);
  const list = await episodeList(userId, source);
  const { style = "anime" } = work.settings as { style?: string };
  const ids = list.items.flatMap(({ assetId }) => assetId ?? []);
  const { items } = await readAssetsByIds(userId, undefined, ids);
  const view: EpisodeAssets = {
    list,
    assets: items,
    style: VISUAL_STYLES.find(({ value }) => value === style)?.label ?? style,
  };
  return { view, text: source.text, operationId: work.operationId };
}

async function prepare(
  userId: string,
  target: Target,
  only: string[] | undefined
) {
  const {
    view: { list, assets, style },
    text,
    operationId,
  } = await load(userId, target);
  if (list.status !== "ready")
    throw new AssetStoreError("先找出这一集要准备的，再出图。", 409);
  const byId = new Map(assets.map((asset) => [asset.id, asset]));
  const picked = list.items.filter((item) => {
    if (only ? !only.includes(item.id) : !needsImage(item)) return false;
    const state = itemState(byId.get(item.assetId ?? ""));
    // 正在出图和结果没返回的不重复提交，避免花两次钱。
    return only
      ? !["drawing", "unknown"].includes(state)
      : ["missing", "failed"].includes(state);
  });
  if (!picked.length)
    throw new AssetStoreError(
      only ? "这一样正在出图，等它出来再说。" : "这一集不缺图。",
      409
    );
  const [{ configId, config }, { COST_IMAGE_NORMAL: price }, user] =
    await Promise.all([
      defaultAssetImageModel(userId),
      getSystemConfigs(),
      prisma.user.findUniqueOrThrow({
        where: { id: userId },
        select: { credits: true },
      }),
    ]);
  const hashes = new Map(
    picked.flatMap((item) => {
      const asset = byId.get(item.assetId ?? "");
      const base = baseVariant(asset);
      return base?.media.some(
        ({ technicalStatus }) => technicalStatus === "valid"
      )
        ? [[item.id, assetCandidateHash(base, base.media)] as const]
        : [];
    })
  );
  const quote: ImageQuote = {
    token: stableHash([
      list.source,
      picked.map((item) => [
        item.id,
        byId.get(item.assetId ?? "")?.version ?? 0,
        hashes.get(item.id) ?? "",
      ]),
      configId,
      config.model,
      price,
    ]),
    items: picked.map(({ id, name }) => ({ id, name, redraw: hashes.has(id) })),
    model: config.model,
    price,
    total: picked.length * price,
    credits: user.credits,
  };
  return {
    list,
    text,
    picked,
    hashes,
    quote,
    configId,
    style,
    runId: runOf(operationId),
  };
}

/** 人物小传和场景说明写在前期资料里。 */
async function profileOf(userId: string, workspaceId: string) {
  const profile = await prisma.writingArtifact.findMany({
    where: {
      workspaceId,
      kind: { in: PROFILE_KINDS },
      stale: false,
      workspace: { userId },
    },
    select: { currentRevision: { select: { text: true } } },
  });
  return profile
    .flatMap(({ currentRevision }) => currentRevision?.text ?? [])
    .join("\n");
}

async function openItems(
  userId: string,
  target: Target,
  {
    text,
    runId,
    items,
  }: { text: string; runId?: string; items: EpisodeList["items"] }
) {
  return openListRecords(userId, {
    ...target,
    runId,
    profile: await profileOf(userId, target.workspaceId),
    script: text,
    items,
  });
}

const runOf = (operationId: string) =>
  operationId.startsWith("creation:") ? operationId.slice(9) : undefined;

/** 给要出图的先写好样子、配好声音，作者看过再决定出图。不花积分。 */
export async function openEpisodeItems(userId: string, target: Target) {
  const { view, text } = await load(userId, target);
  const items = view.list.items.filter(
    (item) => needsImage(item) && !item.assetId
  );
  if (view.list.status !== "ready" || !items.length) return view;
  const { operationId } = await prisma.writingWorkspace.findFirstOrThrow({
    where: { id: target.workspaceId, userId },
    select: { operationId: true },
  });
  await openItems(userId, target, { text, runId: runOf(operationId), items });
  return readEpisodeAssets(userId, target);
}

/** 新加的一样，按这一集的剧本和小传先写好样子，给作者看。不建档，不花积分。 */
export async function writeNewLook(
  userId: string,
  input: {
    workspaceId?: string;
    episode?: number;
    kind: AssetKind;
    name: string;
    facts: string;
  }
) {
  const { workspaceId, episode = 1, kind, name, facts } = input;
  const script = workspaceId
    ? (await readEpisodeSource(userId, workspaceId, episode)).text
    : "";
  const looks = await designLooks(userId, {
    profile: workspaceId ? await profileOf(userId, workspaceId) : "",
    script,
    items: [{ id: name, name, kind, facts: facts || name }],
    existing: [],
  });
  const look = looks.get(name);
  if (!look)
    throw new AssetStoreError(
      "没写出来。先去模型配置看看文字模型能不能用，或者自己写。",
      502
    );
  return { description: look };
}

/** 先报价，不花积分。不指定时给所有缺图的报，指定时可以重画。 */
export const quoteEpisodeImages = async (
  userId: string,
  target: Target,
  only?: string[]
) => (await prepare(userId, target, only)).quote;

/** 作者同意报价后出图。建档和出图与创作 Agent 同一条路。 */
export async function makeEpisodeImages(
  userId: string,
  target: Target,
  input: { token: string; operationId: string; only?: string[] }
) {
  const { list, text, picked, hashes, quote, configId, style, runId } =
    await prepare(userId, target, input.only);
  if (quote.token !== input.token)
    throw new AssetStoreError("清单、价格或模型变了，请重新报价。", 409);
  if (quote.credits < quote.total)
    throw new AssetStoreError(
      `要花 ${quote.total} 积分，现在只有 ${quote.credits} 积分。还没有提交，也没有扣积分。`,
      402
    );
  const ids = await openItems(userId, target, { text, runId, items: picked });
  const queued: string[] = [];
  const failures: { name: string; error: string }[] = [];
  for (const item of picked)
    try {
      const asset = await readAsset(userId, ids.get(item.id)!);
      await queueAssetMainImage(userId, asset.id, {
        expectedVersion: asset.version,
        operationId: input.operationId,
        quote: {
          configId,
          model: quote.model,
          price: quote.price,
          style,
          redrawCandidateHash: hashes.get(item.id),
          ...(item.kind === "character" && { layout: "sheet" as const }),
        },
      });
      queued.push(item.name);
    } catch (error) {
      failures.push({
        name: item.name,
        error: error instanceof Error ? error.message : "没有提交成功",
      });
    }
  return { queued, failures, episode: list.source.episode };
}
