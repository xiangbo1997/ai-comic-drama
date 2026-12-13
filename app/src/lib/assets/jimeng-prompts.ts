import type { AssetKind } from "./types";

export const JIMENG_ASSET_STYLE =
  "真人电影写实，写真风格，质感光照，自然光线，质感十足，4K高清纹理，艺术写实风格，明暗对比，超高清，高级感，电影级光影，8k分辨率，细腻画质，拍摄使用的是哈苏 X1D 相机、105 毫米微距镜头、工作室美式灯光，营造出震撼的视觉效果";

export type JimengSubject = "creature" | "same-clan" | "other-clan";

type PromptAsset = {
  kind: AssetKind;
  name: string;
  description: string;
  displayText?: string;
  jimeng?: {
    subject?: JimengSubject;
    identity?: string;
    outfits?: { name: string; description: string }[];
  };
};

const characterLayout =
  "9:16 竖图，单张真人全身正面站立照，画面只出现一人、一个站姿和一套服装。人物居中平视，双手自然放松，从头顶到鞋底完整入画，九头身，干净中性背景。成年人物成熟大气，参考抖音热门漫剧的造型审美，装饰华丽且符合身份，服饰工艺和配件细节清晰。成年女性身材性感、五官精致、皮肤白皙，穿符合身份和剧情的清凉造型。原文明示的年龄、服装和辨识特征优先。";
const sceneLayout = [
  "16:9 横向电影级环境研究艺术板，保持空镜。上方约占画面高度的 3/5，由上至下纵向排列四个完整的独立视图。",
  "正面视图展示正面结构、主要建筑外观与入口。侧面视图展示侧面结构、建筑层次和空间关系。背面视图展示背部结构、隐藏区域和整体轮廓。45 度透视视图展示纵深、建筑比例和环境关系。",
  "右下方为俯视布局图，标出道路、出入口、功能区域和主要建筑位置。左下方为场景细节研究区，将有辨识度的材质、构件和固定陈设各自成格。",
  "所有视图与细节格独立排列，有清晰留白，各自配简短的中文名称及说明。各区域互不重叠、遮挡或融合。五个视图保持同一空间的布局、尺度、结构、材质和固定陈设位置。",
].join("\n");
const propLayout =
  "16:9 横图，同一件道具的正面、侧面、背面三视图，从左到右等比例并列，统一基线、光照和简洁背景，每格标注视图名称。三个视角的材质、颜色、部件数量和位置一致，完整呈现外轮廓、纹样、细节与使用痕迹。画面仅展示该道具的三个角度，无人物或手，各视图互不遮挡。";

const special = {
  creature: {
    label: "神兽",
    layout:
      "神兽电影写实全身设定照，真实环境比例，清楚呈现体态、体型、表面材质、肢体与标志性结构。画面只展示该神兽。",
  },
  "same-clan": {
    label: "同族群像",
    layout:
      "16:9 同族群像设定照，按原文人数或规模呈现，突出共通特征、不同成员的外观差异、站位层次和身份标记。脸部、剪影和服装清楚可辨。",
  },
  "other-clan": {
    label: "异族群像",
    layout:
      "16:9 异族群像设定照，按原文人数或规模呈现，突出共通的族群特征、不同成员的外观差异、站位层次和身份标记。脸部、剪影和服装清楚可辨。",
  },
};

export function buildJimengAssetPrompts(assets: PromptAsset[]) {
  return assets.flatMap(({ kind, name, description, displayText, jimeng }) => {
    const subject = name.trim();
    if (!subject) return [];
    const make = (label: string, ...parts: (string | undefined)[]) => ({
      title: `${subject} · ${label}`,
      text: [JIMENG_ASSET_STYLE, `主体：${subject}。`, ...parts]
        .map((part) => part?.trim())
        .filter(Boolean)
        .join("\n"),
    });
    if (kind === "character" && jimeng?.subject) {
      const { label, layout } = special[jimeng.subject];
      return [make(label, description, layout)];
    }
    if (kind === "character") {
      if (jimeng?.outfits?.length) {
        return jimeng.outfits.map((outfit) =>
          make(
            `${outfit.name} · 9:16`,
            jimeng.identity,
            `本图服装：${outfit.description}。`,
            characterLayout
          )
        );
      }
      return [make("正面全身 · 9:16", description, characterLayout)];
    }
    if (kind === "location")
      return [make("场景研究板 · 16:9", description, sceneLayout)];
    return [
      make(
        "道具三视图 · 16:9",
        description,
        displayText?.trim() && `可见文字按依据逐字呈现：${displayText.trim()}`,
        propLayout
      ),
    ];
  });
}
