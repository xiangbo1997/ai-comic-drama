import { randomUUID } from "node:crypto";
import { ASSET_KIND_NAMES, assetsHref } from "@/lib/assets/library";
import {
  approvedImage,
  baseVariant,
  candidateImages,
  itemState,
  itemStateLabel,
  needsImage,
} from "@/lib/assets/episode-progress";
import { assetImageName, cleanImageName } from "@/lib/assets/image-name";
import type { AssetSnapshot } from "@/lib/assets/types";
import { stepMessage } from "@/lib/episode-steps";
import { prisma } from "@/lib/prisma";
import { readEpisodeAssets } from "@/services/assets/episode-make";
import { addAssetLook } from "@/services/assets/asset-images";
import {
  adoptAssetImage,
  renameAssetImage,
  matchVoice,
  rewriteAssetLook,
  setAssetVoice,
} from "@/services/assets/episode-item";
import {
  assetsActionInputs as inputs,
  pageAction,
  type PageAction,
  type PageActionContext,
} from "./page-actions";

const episodeNeed = "episode 第几集，只有一集时不填";
const nameNeed = "name 人物、场景或道具的名字，照作者原话";

async function episodeOf(
  { userId, workspaceId }: PageActionContext,
  order?: number
) {
  const units = await prisma.writingUnit.findMany({
    where: { workspaceId, workspace: { userId, deletedAt: null } },
    select: { order: true },
    orderBy: { order: "asc" },
  });
  if (!order && units.length > 1)
    throw new Error("这部剧有好几集，请说清是第几集。");
  const episode = order ?? units[0]?.order ?? 1;
  const found = await readEpisodeAssets(userId, { workspaceId, episode });
  return {
    ...found,
    episode,
    label: units.length > 1 ? `第 ${episode} 集` : "这一集",
    href: assetsHref({ work: workspaceId, episode }),
  };
}

/** 找到作者说的这一样。同名时先问，不猜。 */
async function itemOf(
  context: PageActionContext,
  input: { episode?: number; name: string }
) {
  const found = await episodeOf(context, input.episode);
  const same = (name: string) =>
    name.normalize("NFKC").trim().toLowerCase() ===
    input.name.normalize("NFKC").trim().toLowerCase();
  const exact = found.list.items.filter(
    ({ name, aliases }) => same(name) || aliases?.some(same)
  );
  const items = exact.length
    ? exact
    : found.list.items.filter(({ name }) => name.includes(input.name));
  if (!items.length)
    throw new Error(`${found.label}的素材里没有“${input.name}”。`);
  if (items.length > 1)
    throw new Error(
      `有 ${items.length} 样都对得上：${items
        .map((item) => `${ASSET_KIND_NAMES[item.kind]}“${item.name}”`)
        .join("、")}。请说清是哪一样。`
    );
  const asset = found.assets.find(({ id }) => id === items[0].assetId);
  if (!asset)
    throw new Error(
      `“${items[0].name}”还没有图。先出图，再改样子、挑图或换声音。`
    );
  return { ...found, item: items[0], asset };
}
/** 作者说的是哪一张图：按图名，或者第几张。都没说时用正在用的，或者唯一的一张。 */
function imageOf(
  asset: AssetSnapshot,
  { image, number }: { image?: string; number?: number }
) {
  const looks = asset.revision.variants;
  const all = looks.flatMap((look) =>
    look.media
      .filter(({ technicalStatus }) => technicalStatus === "valid")
      .map((media) => ({
        media,
        title: assetImageName(asset, looks, look, media),
      }))
  );
  const names = (list: typeof all) =>
    list.map(({ title }) => `“${title}”`).join("、");
  if (!all.length) throw new Error(`“${asset.name}”还没有图。`);
  if (image) {
    const wanted = cleanImageName(image);
    const exact = all.filter(({ title }) => title === wanted);
    const found = exact.length
      ? exact
      : all.filter(({ title }) => title.includes(wanted));
    if (found.length !== 1)
      throw new Error(
        `${found.length ? "有几张都对得上" : `没有叫“${image}”的图`}。现在有：${names(all)}。请说清是哪一张。`
      );
    return found[0];
  }
  const images = candidateImages(asset);
  const at = number ?? (images.length === 1 ? 1 : undefined);
  const media = at ? images[at - 1] : undefined;
  if (at && !media)
    throw new Error(`“${asset.name}”只有 ${images.length} 张图。`);
  const one = all.find((item) => item.media.id === media?.id);
  if (!one)
    throw new Error(
      `“${asset.name}”有 ${all.length} 张图：${names(all)}。请说用哪一张。`
    );
  return one;
}
const link = (href: string, label = "看素材") => [{ label, href }];

/** 素材页的功能清单。出图、把某样加进或移出清单沿用导演原有的工具。 */
export const ASSETS_ACTIONS: Record<keyof typeof inputs, PageAction> = {
  check_assets: pageAction({
    when: "作者问某集还缺什么图、素材准备得怎么样时用。",
    needs: episodeNeed,
    cost: "不花积分",
    readOnly: true,
    input: inputs.check_assets,
    run: async (context, input) => {
      const { list, assets, label, href, episode } = await episodeOf(
        context,
        input.episode
      );
      if (list.status !== "ready")
        return {
          text: `${label}还没找过要准备的素材，或者剧本、分镜改过了。在素材页点“找出要准备的”，或者直接说“出参考图，先报价”。`,
          suggestions: link(href),
        };
      const byId = new Map(assets.map((asset) => [asset.id, asset]));
      const rows = list.items.filter(needsImage).map((item) => ({
        ...item,
        state: itemState(byId.get(item.assetId ?? "")),
      }));
      const left = rows.filter(({ state }) => state !== "ready");
      return {
        text: !rows.length
          ? `${label}没有要单独出图的。`
          : left.length
            ? `${label}要准备 ${rows.length} 样，还有 ${left.length} 样没好：\n${left
                .map(
                  ({ kind, name, state }) =>
                    `${ASSET_KIND_NAMES[kind]}“${name}”：${itemStateLabel[state]}`
                )
                .join("\n")}`
            : `${label}的 ${rows.length} 样素材都选好了，可以去拍视频。`,
        suggestions: [
          ...(left.some(({ state }) => ["missing", "failed"].includes(state))
            ? [
                {
                  label: "给缺的出图，先报价",
                  message: stepMessage("images", episode),
                },
              ]
            : []),
          ...link(href),
        ],
      };
    },
  }),
  edit_asset: pageAction({
    when: "作者要改某个人物、场景或道具长什么样时用，比如换发型、换衣服颜色、改场景陈设。不是改剧本，也不是改某一镜。",
    needs: `${episodeNeed}；${nameNeed}；change 怎么改，照作者原话`,
    cost: "用作者自己的文字模型",
    input: inputs.edit_asset,
    run: async (context, input) => {
      const { asset, href, episode } = await itemOf(context, input);
      await rewriteAssetLook(context.userId, asset, input.change);
      return {
        text: `“${asset.name}”的样子改好了：${input.change}。旧图按原来的样子画的，留在历史里，要重新出一张。`,
        suggestions: [
          {
            label: "重新出图，先报价",
            message: stepMessage("images", episode),
          },
          ...link(href),
        ],
      };
    },
  }),
  choose_asset_image: pageAction({
    when: "某个人物、场景或道具已经出了图，作者说就用这张、用第几张时用。",
    needs: `${episodeNeed}；${nameNeed}；image 图的名字，比如“王秀莲-雨衣”；number 第几张，从 1 数。都没说就不填`,
    cost: "不花积分",
    input: inputs.choose_asset_image,
    run: async (context, input) => {
      const { asset, href } = await itemOf(context, input);
      const { media, title } = imageOf(asset, input);
      await adoptAssetImage(
        context.userId,
        asset,
        media.id,
        "作者在对话里说用这张"
      );
      return {
        text: `“${asset.name}”就用“${title}”，拍视频时按它来。`,
        suggestions: link(href),
      };
    },
  }),
  rename_asset_image: pageAction({
    when: "作者要给某张图起名或改名时用，比如“这口锅的图叫双耳铁锅”“第二张改名叫雨夜”。只改图的叫法，人物、场景和道具本来的名字不变。",
    needs: `${episodeNeed}；${nameNeed}；image 图现在的名字；number 第几张，从 1 数，都没说就不填；to 新名字，作者说用回原来的名字时填空字符串`,
    cost: "不花积分",
    input: inputs.rename_asset_image,
    run: async (context, input) => {
      const { asset, href } = await itemOf(context, input);
      const { media, title } =
        input.image || input.number || !approvedImage(asset)
          ? imageOf(asset, input)
          : {
              media: approvedImage(asset)!,
              title: assetImageName(
                asset,
                asset.revision.variants,
                baseVariant(asset)!,
                approvedImage(asset)!
              ),
            };
      const next = await renameAssetImage(
        context.userId,
        asset,
        media.id,
        input.to
      );
      const look = next.revision.variants.find((item) =>
        item.media.some(({ id }) => id === media.id)
      )!;
      const now = assetImageName(
        next,
        next.revision.variants,
        look,
        look.media.find(({ id }) => id === media.id)!
      );
      return {
        text: `“${title}”改叫“${now}”了。视频页和提示词里也这么叫，图没变，不用重拍。`,
        suggestions: link(href),
      };
    },
  }),
  set_asset_voice: pageAction({
    when: "作者要给某个角色换声音时用。",
    needs: `${episodeNeed}；${nameNeed}；voice 声音的名字，或性别加年龄段，比如“老年女声”`,
    cost: "不花积分",
    input: inputs.set_asset_voice,
    run: async (context, input) => {
      const { asset, href } = await itemOf(context, input);
      if (asset.kind !== "character") throw new Error("只有角色能配声音。");
      const voice = matchVoice(input.voice);
      if (!voice)
        throw new Error(
          "没找到这种声音。可以说性别和年纪，比如“老年女声”，或在素材页里挑。"
        );
      await setAssetVoice(context.userId, asset, voice.id);
      return {
        text: `“${asset.name}”的声音换成“${voice.name}”了。试听在素材页，会花少量积分。`,
        suggestions: link(href, "去试听"),
      };
    },
  }),
  add_asset_look: pageAction({
    when: "作者要给同一个人物加一身衣服、一个角度，给场景加夜戏或另一个机位，给道具加打碎、拿在手里的样子时用。原来的样子保留。要把原来的样子改掉时用 edit_asset。",
    needs: `${episodeNeed}；${nameNeed}；kind 人物用 outfit 换衣服、angle 换角度、sheet 四个角度拼一张，场景用 time 换时间天气、camera 换机位，道具用 state 变样、detail 细节、hold 拿在手里；look 要变成什么样，照作者原话`,
    cost: "不花积分",
    input: inputs.add_asset_look,
    run: async (context, input) => {
      const { asset, href } = await itemOf(context, input);
      await addAssetLook(context.userId, asset, {
        kind: input.kind,
        text: input.look,
        operationId: randomUUID(),
      });
      return {
        text: `给“${asset.name}”加好了：${input.look}。原来的样子不变。还没有出图，打开后先看报价，同意了才花积分。`,
        suggestions: link(
          `${href}&assetId=${encodeURIComponent(asset.id)}`,
          "去出这张图"
        ),
      };
    },
  }),
  open_assets_tool: pageAction({
    when: "作者要自己上传图、看全部素材、做角色换装造型、用素材套装或导入素材时用，只给入口。",
    needs: `${episodeNeed}；name 哪一样，没说就不填；tool 为 episode 这一集的素材、all 全部素材、upload 传自己的图、looks 换装和更多视角、sets 素材套装或 import 导入`,
    cost: "不花积分",
    readOnly: true,
    input: inputs.open_assets_tool,
    run: async (context, { tool, episode, name }) => {
      if (tool === "all" || tool === "sets" || tool === "import")
        return {
          text: "在素材页里打开，点下面的按钮。",
          suggestions: link(
            assetsHref({ tab: "all", tool: tool === "all" ? undefined : tool })
          ),
        };
      if (!name) {
        const { href } = await episodeOf(context, episode);
        return {
          text: "在素材页里打开，点下面的按钮。",
          suggestions: link(href),
        };
      }
      const { asset, href } = await itemOf(context, { episode, name });
      return {
        text: `在素材页里打开“${asset.name}”，点下面的按钮。`,
        suggestions: link(
          `${href}&assetId=${encodeURIComponent(asset.id)}${tool === "upload" ? "&action=upload" : ""}`
        ),
      };
    },
  }),
};
