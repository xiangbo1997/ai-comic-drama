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
  manual?: boolean;
};

// 旧版自动拆镜给无运镜指示的每一镜填了 static。仅这种副本按动作和景别补摄影调度，
// 保留用户明确的固定机位、已发布导演分镜及同镜续拍原有镜头语言。
export function seriesDraftCamera(scene: {
  cameraMovement?: string | null;
  shotType?: string | null;
  description: string;
  actionBeat?: string | null;
  project: { generationParams: unknown; inputText?: string | null };
}) {
  const source = (
    scene.project.generationParams as {
      creationSeriesSource?: { draftVisuals?: number; storyboard?: unknown };
    } | null
  )?.creationSeriesSource;
  const original = scene.cameraMovement;
  if (
    original !== "static" ||
    source?.draftVisuals !== 1 ||
    source.storyboard ||
    !scene.project.inputText ||
    /【运镜】|固定机位|固定镜头|锁定机位/u.test(scene.project.inputText)
  )
    return original;
  const action = [scene.description, scene.actionBeat]
    .filter(Boolean)
    .join(" ");
  if (
    /【同镜续拍】|仅实物上可辨|文字区域|保持静止|正面平整|交到|递给|撕下|特写/u.test(
      action
    ) ||
    scene.shotType === "特写"
  )
    return original;
  if (/快步|走向|走进|走出|跟上|穿过|转身离开/u.test(action)) return "tracking";
  if (scene.shotType === "全景" || scene.shotType === "远景") return "zoom_out";
  if (
    scene.shotType === "近景" &&
    /停顿|抬眼|抬头|愣|看向|盯|反应|沉默|攥紧|犹豫/u.test(action)
  )
    return "dolly_in";
  return original;
}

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
  const available = MUSE_VIDEO_MAX_REFERENCES - Number(!!first);
  // 手工指定图优先。其余图按当前说话人、其他出镜角色、场景、道具的既有顺序分配。
  const rank = (item: SeriesAttachment) =>
    item.manual
      ? 0
      : item.kind === "character"
        ? 1
        : item.kind === "location"
          ? 2
          : 3;
  const ordered = [...refs].sort((a, b) => rank(a) - rank(b));
  const manifest = ordered.flatMap(({ url, manual, ...item }) => {
    const image = url.trim();
    if (!image) throw Error("本镜参考图缺失，请重新核对。");
    if (image === first && item.sheet)
      throw Error("四栏角色卡不能作为视频首帧。");
    if (image === first || seen.has(image)) return [];
    if (images.length >= available) {
      if (manual)
        throw Error(
          `人工指定的图片超过 Muse 每镜 ${MUSE_VIDEO_MAX_REFERENCES} 张上限，起画图也计入，请拆镜或减少指定图。`
        );
      return [];
    }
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
  return { images, labels: labels.join("\n"), manifest };
}
export type SeriesReferenceManifest = ReturnType<
  typeof compileSeriesVideoReferences
>["manifest"];
