import { CHARACTER_SHEET_INTENT } from "./character-sheet";
import type { AssetKind } from "./types";

const MAX = 40;
type Named = { kind: AssetKind; name: string };
type Look = { name: string; role?: string; axes: Record<string, unknown> };
type Picture = {
  id: string;
  name?: string | null;
  technicalStatus: string;
  createdAt: string | Date;
};
type DrawnLook = Look & {
  id: string;
  selectedMediaId?: string | null;
  media: Picture[];
};

/** 名字要放进“@图名”里，去掉会断开引用的字符。 */
export const cleanImageName = (value: string) =>
  value
    .normalize("NFKC")
    .replace(/[@\r\n\t]+/gu, " ")
    .replace(/ {2,}/gu, " ")
    .trim()
    .slice(0, MAX)
    .trim();

/** 主图和各个样子自动叫什么：“王秀莲-常态”“周家堂屋-基础场景”“铁锅”。 */
export function lookImageName({ kind, name }: Named, look: Look) {
  const own = cleanImageName(name) || "素材";
  const label =
    look.role === "base"
      ? { character: "常态", location: "基础场景", prop: "" }[kind]
      : look.axes.intent === CHARACTER_SHEET_INTENT
        ? "四个角度"
        : // 有的样子自己就带着素材名，不重复写。
          cleanImageName(look.name)
            .replace(own, "")
            .replace(/^[-·\s]+/u, "");
  return label ? cleanImageName(`${own}-${label}`) : own;
}

/** 同一样素材里几个样子重名时，后面的加编号。 */
export function lookImageNames<T extends Look & { id: string }>(
  asset: Named,
  looks: T[]
) {
  const seen = new Map<string, number>();
  return new Map(
    looks.map((look) => {
      const name = lookImageName(asset, look);
      const count = (seen.get(name) ?? 0) + 1;
      seen.set(name, count);
      return [look.id, count > 1 ? `${name}${count}` : name] as const;
    })
  );
}

/** 一张图叫什么。作者起过名字就用它；没在用的候选写明第几张。 */
export function assetImageName(
  asset: Named,
  looks: (Look & { id: string })[],
  variant: DrawnLook,
  media: Picture
) {
  if (media.name) return media.name;
  const base = lookImageNames(asset, looks).get(variant.id)!;
  // 按画出来的先后数，挑了哪张、又画了几张，编号都不变。
  const drawn = variant.media
    .filter(({ technicalStatus }) => technicalStatus === "valid")
    .sort((a, b) => +new Date(a.createdAt) - +new Date(b.createdAt));
  return media.id === variant.selectedMediaId || drawn.length < 2
    ? base
    : `${base}，第 ${drawn.findIndex(({ id }) => id === media.id) + 1} 张`;
}

/** 相机、截图和生成工具自动起的文件名，作者看不懂。 */
const MACHINE =
  /^(?:(?:img|image|images|dsc|dscn|pic|picture|photo|screenshot|screen shot|cleanshot|snipaste|download|output|result|temp|untitled|unnamed|mmexport|wx|wechat\w*|chatgpt image|gemini_generated_image|generated|comfyui)(?:[\s\d_.\-:,()（）]|@|x|at|am|pm|copy|副本)*|微信图片[\s\d_.\-()（）]*|截屏.*|屏幕截图.*|截图[\s\d_.\-()（）]*|下载[\s\d_.\-()（）]*|图片[\s\d_.\-()（）]*|[\s\d_.\-()（）]+|[a-f\d]{8,}[a-f\d-]*)$/iu;

/** 上传的图叫什么：文件名看得懂就用它，看不懂时按放在哪里起。 */
export function uploadImageName(filename: string, fallback: string) {
  const stem = cleanImageName(filename.replace(/\.[^.]+$/u, ""));
  return !stem || MACHINE.test(stem) ? fallback : stem;
}
