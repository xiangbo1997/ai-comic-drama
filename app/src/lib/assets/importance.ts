import { propContinuity } from "./prop-continuity";
/** 全剧建档按独立镜头取证，每次生成再按本镜出现的主体分配参考图。 */
export type ContinuityShot = {
  id?: string;
  episodeId?: string;
  text: string;
  characters?: string[];
  props?: string[];
  location?: string;
  speaker?: string;
  important?: string[];
  /** 分镜导演明确逐镜安排的角色。对白中的姓名和电话提及不属于此字段。 */
  manualCharacters?: string[];
};
/**
 * 资产提取 Agent 对每个候选给出的可解释决策。assetId 只在候选已经
 * 进入当前作品资产库时存在，缺少它的略过项仍然保留，方便用户核对原稿。
 */
export type AssetDecision = {
  method?: import("./episode-list").Treatment;
  id: string;
  assetId?: string;
  kind: "character" | "location" | "prop";
  name: string;
  selected: boolean;
  score: number;
  occurrences: number;
  shots: string[];
  reason: string;
};
type Candidate = { kind: "character" | "location" | "prop"; name: string };
const normalized = (text: string) =>
  text.normalize("NFKC").toLowerCase().trim();
const extras =
  /^(?:路人|群众|过客|背景人物|围观者|顾客|行人|群演|人群|围观群众|店员|服务员|乘客|保安|司机|同事|宾客)[甲乙丙丁一二三四\dA-Za-z]*$/u;
const offscreen = /旁白|画外音?|电话音|广播声|仅声音|未入镜|不可见/u;
const focus = /特写|大近景|聚焦|定格|对准|局部放大|清晰可见|镜头推近/u;
const background =
  /背景|角落|远处|路过|一闪而过|虚化|摆设|装饰|不起眼|未入镜|不入镜|看不清|不可见|提到|提及/u;
export function continuityTextShots(text: string): ContinuityShot[] {
  // 不把场次清单和同镜对白重复计入出镜次数。
  return text.split(/\r?\n|(?<=[。！？])/u).flatMap((line) => {
    const part = line.trim();
    if (
      !part ||
      /^(?:出场人物|场次人物|人物|角色|道具|场次道具|【运镜】)\s*[：:]/u.test(
        part
      )
    )
      return [];
    const speaker = part.match(/^([^：:]{1,24})[：:]/u)?.[1];
    if (speaker && offscreen.test(speaker)) return [];
    return [{ text: part, speaker }];
  });
}

export function chooseContinuityAssets<T extends Candidate>(
  assets: readonly T[],
  shots: readonly ContinuityShot[]
): T[] {
  const prepared = shots.map((shot) => ({
    id: shot.id,
    episodeId: shot.episodeId,
    text: normalized(shot.text),
    characters: shot.characters?.map(normalized),
    props: shot.props?.map(normalized),
    location: shot.location && normalized(shot.location),
    speaker: shot.speaker && normalized(shot.speaker),
    important: shot.important?.map(normalized),
  }));
  return assets
    .flatMap((asset) => {
      const name = normalized(asset.name);
      if (
        !name ||
        /^(无|无道具|未定场景|地点待核对|未知|暂无|待定)$/u.test(name)
      )
        return [];
      if (asset.kind === "prop") {
        const { priority, count } = propContinuity(name, prepared);
        return priority ? [{ asset, priority, count }] : [];
      }
      let count = 0,
        priority = 0;
      for (const shot of prepared) {
        if (shot.important?.includes(name)) priority = 100;
        const visible =
          asset.kind === "character"
            ? shot.characters?.includes(name)
            : asset.kind === "location" && shot.location
              ? shot.location === name
              : undefined;
        const speaks = asset.kind === "character" && shot.speaker === name;
        if (
          visible === false ||
          (!visible && !speaks && !shot.text.includes(name))
        )
          continue;
        // 只检查物件所在短句，不能因「戒指特写，背景放纸杯」给纸杯分配参考图。
        const clauses = shot.text
          .split(/[，,。；;！!？?\n]/u)
          .filter((part) => part.includes(name));
        const foreground = clauses.filter((part) => !background.test(part));
        if (clauses.length && !foreground.length && !speaks) continue;
        count++;
        if (foreground.some((part) => focus.test(part)))
          priority = Math.max(priority, 85);
        if (asset.kind === "character") {
          if (!offscreen.test(name) && (!extras.test(name) || speaks))
            priority = Math.max(priority, 80);
        }
      }
      if (asset.kind === "character" && offscreen.test(name)) return [];
      if (count >= 2 && !(asset.kind === "character" && extras.test(name))) {
        priority = Math.max(priority, asset.kind === "character" ? 90 : 65);
      }
      return priority ? [{ asset, priority, count }] : [];
    })
    .sort((a, b) => b.priority - a.priority || b.count - a.count)
    .map(({ asset }) => asset);
}
