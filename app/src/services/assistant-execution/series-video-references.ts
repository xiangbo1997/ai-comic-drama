import { MUSE_VIDEO_MAX_REFERENCES } from "@/lib/muse2api-settings";
import { stableHash } from "@/lib/stable-hash";
import type { SeriesVideoSource } from "@/lib/assistant-execution";

export type SeriesAttachment = {
  kind: "character" | "location" | "prop";
  name: string;
  id: string;
  url: string;
  sheet?: boolean;
  mediaId?: string;
  revisionId?: string;
  variantId?: string;
  contentHash?: string;
  taskId?: string;
};

// 普通切镜允许重新构图。只有同一长镜拆段才继承尾帧，不能用“同地点”代替动作接续判断。
export function planSeriesSource(scene: {
  imageUrl: string | null;
  description: string;
  actionBeat?: string | null;
  shotType?: string | null;
  locationKey: string | null;
  sceneCharacters: unknown[];
}): SeriesVideoSource {
  if (scene.imageUrl) return "still";
  if (scene.description.startsWith("【同镜续拍】")) return "previous";
  const visual = [scene.description, scene.actionBeat].join(" ");
  if (
    !scene.locationKey?.trim() ||
    scene.sceneCharacters.length === 0 ||
    scene.sceneCharacters.length >= 3 ||
    /(?:大?特写|俯拍布局)/u.test(scene.shotType ?? "") ||
    /首帧|起画|精准站位|可辨|可读|只露|特写|撕下|揭下|递给|交到|接到手|从.{0,10}手[边中里]抽回|[0-9一二三四五六七八九十]+万元|压在.{0,10}(?:页|行)/u.test(
      visual
    )
  )
    return "still";
  return "references";
}

const purpose = {
  character: "角色",
  location: "场景",
  prop: "道具",
};
export function compileSeriesVideoReferences(
  firstImage: string | undefined,
  refs: SeriesAttachment[]
) {
  const first = firstImage?.trim();
  const images: string[] = [];
  const labels: string[] = [];
  const seen = new Set<string>();
  const manifest = refs.flatMap(({ url, ...item }) => {
    const image = url.trim();
    if (!image) throw Error("本镜参考图缺失，请重新核对。");
    if (image === first && item.sheet)
      throw Error("四栏角色卡不能作为视频首帧。");
    if (image === first || seen.has(image)) return [];
    seen.add(image);
    images.push(image);
    const slot = images.length + Number(!!first);
    const name = item.name.replace(/[\r\n\[\]]/gu, " ").slice(0, 100);
    const use =
      item.kind === "location"
        ? "只参考空间布局、材质和光位，按本镜道具状态布景，已移除物品不得复原。"
        : item.kind === "prop"
          ? "只参考外观与比例，位置、持有人和状态以本镜动作为准。"
          : (item.sheet ? "四栏均为同一人，" : "") +
            "只参考身份、发型和服装，同一人只出现一次，不展示图板。";
    labels.push(
      "[图" + slot + "] " + purpose[item.kind] + "「" + name + "」" + use
    );
    return [{ ...item, name, slot, sourceHash: stableHash(image) }];
  });
  if (!first && images.length < 2)
    throw Error(
      "全剧按资产构图至少需要角色和场景两张不同参考图，请补齐场景或指定起画图。"
    );
  if (images.length + Number(!!first) > MUSE_VIDEO_MAX_REFERENCES)
    throw Error("Muse 每镜最多 10 张图片，起画图也计入，请拆镜或减少参考。");
  return { images, labels: labels.join("\n"), manifest };
}
export type SeriesReferenceManifest = ReturnType<
  typeof compileSeriesVideoReferences
>["manifest"];
