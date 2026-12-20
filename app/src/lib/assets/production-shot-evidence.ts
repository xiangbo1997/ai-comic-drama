import type { ContinuityShot } from "./importance";
import { screenContent } from "./prop-continuity";
import { normalizeStoryboardAssetName } from "./storyboard-intake";

type ProductionVisual = {
  description: string;
  shotType?: string | null;
  actionBeat?: string | null;
};

// 输入按镜号排序。剪辑产生的同镜续拍只计一次，跨集同文或后来改过的镜头仍各自取证。
export function uniqueProductionShots<
  T extends ProductionVisual & { projectId: string },
>(scenes: T[]) {
  const previous = new Map<string, string>();
  return scenes.filter((scene) => {
    const description = scene.description.replace(/^【同镜续拍】/u, "");
    const key = JSON.stringify([description, scene.shotType, scene.actionBeat]);
    if (
      description !== scene.description &&
      previous.get(scene.projectId) === key
    )
      return false;
    previous.set(scene.projectId, key);
    return true;
  });
}

function visibleAction(visual: string) {
  // 去掉对白和整场背景。屏显仍保留可读文字的事实，但文字内容不能当作其他道具入镜。
  return visual
    .normalize("NFKC")
    .toLowerCase()
    .replace(/^(?:空间与陈设 |场次(?:人物|空间|开场|道具):).*$/gmu, "")
    .replace(/(?:^|[。\n])\s*(?:道具为|场次道具:|道具清单:)[^。\n]*/gmu, "。")
    .replace(/(?:显示|写着|印着|屏幕|屏显)[ \t]*:?[ \t]*(?=[「“"『])/gu, "屏显")
    .replace(
      /(?::[ \t]*)?(?:“[^”\n]*”|「[^」\n]*」|『[^』\n]*』|"[^"\n]*"|‘[^’\n]*’|《[^》\n]*》)/gu,
      " "
    )
    .replace(/(?:画面|动作|镜头|构图|焦点|道具|场景|机位)[ \t]*:/gu, " ")
    .replace(
      /(?<!特写)(?:(?<!\d):|:(?!\d)|【(?:对白|台词|旁白|画外音)】)[^\n]*/gu,
      " "
    )
    .replace(
      /(?:提到|提及|谈起|说起|聊到|提起(?=[^。,!?;\n]*的事))[^。,!?;\n]*/gu,
      " "
    )
    .replace(/(?:不需要|没有|无需|不做|没|无|非)特写/gu, "")
    .replace(/[ \t]+/gu, " ")
    .trim();
}

export function productionShotEvidence(scene: ProductionVisual) {
  const description = scene.description.replace(/^【同镜续拍】/u, "");
  const visual = visibleAction(description);
  // timedShotDirectionVisual 按「机位 …。焦点 …。」写入。景别仅修饰焦点，不能抬高同镜的其他陈设。
  const focus = description.match(
    /(?:^|[。\n])\s*焦点[ ：:\t]+([^。\n]+)/u
  )?.[1];
  const text = [
    [scene.shotType, focus ? visibleAction(focus) : visual]
      .filter(Boolean)
      .join(" "),
    focus && visual,
    scene.actionBeat && visibleAction(scene.actionBeat),
  ]
    .filter(Boolean)
    .join("\n");
  // timedEvidenceSpace 为后期叠字保留的区域来自分镜的文字图层。
  const important = [
    ...description.matchAll(
      /(?:^|。\s+)([^。\n]+?)的文字区域保持正视、清晰、无遮挡、无反光/gmu
    ),
  ].map((match) => match[1].trim());
  return { text, important };
}

const color = /^(深|浅)?([黑白红黄蓝绿紫灰棕金银])色?(.{2,})$/u;
const priorColor = /(?:深|浅)?[黑白红黄蓝绿紫灰棕金银]色?$/u;
function colorLabel(name: string) {
  const parts = name.match(color);
  // 即使纸色相同，银行凭证、单据和合同也可能代表不同日期与交易，绝不按后缀合并。
  if (
    !parts ||
    /(?:凭证|回单|回执|发票|票据|单据|证|证明|收据|协议|合同|条|单|申请|文件|登记|记录|流水|明细|截图|页面|照片|编号)$/u.test(
      parts[3]
    )
  )
    return;
  return { base: parts[3], shade: (parts[1] ?? "") + parts[2] };
}

export function mergeContinuityProps<T extends { kind: string; name: string }>(
  candidates: readonly T[],
  shots: readonly ContinuityShot[],
  merged = new Map<string, string>()
): (T & { aliases?: string[] })[] {
  const props = candidates.filter((candidate) => candidate.kind === "prop");
  const visible = shots.map(({ text }) => visibleAction(text));
  const ignored = new Set<T>();
  for (const item of props) {
    const name = normalizeStoryboardAssetName(item.name);
    const label = colorLabel(name);
    if (!label || !visible.some((text) => text.includes(name))) continue;
    const { base, shade } = label;
    const plain = props.filter(
      (p) => normalizeStoryboardAssetName(p.name) === base
    );
    if (plain.length > 1) continue;
    let hasPlain = false;
    // 色名必须在可见原文中出现且只有一种。同镜并置两件时，即使后者只写简称，也不能假设同物。
    const conflict = visible.some((text) => {
      const parts = text.split(base).slice(0, -1);
      if (
        parts.length > 1 &&
        parts.some((part) => priorColor.test(part)) &&
        parts.some((part) => !priorColor.test(part))
      )
        return true;
      return parts.some((part) => {
        const prefix = part.match(priorColor)?.[0];
        if (!prefix) hasPlain = true;
        return !!prefix && prefix.replace(/色$/u, "") !== shade;
      });
    });
    if (conflict || !hasPlain || ignored.has(item) || ignored.has(plain[0]))
      continue;
    if (!plain.length) merged.set(base, item.name);
    for (const p of props) {
      const other = colorLabel(normalizeStoryboardAssetName(p.name));
      if (
        p === plain[0] ||
        (p !== item &&
          other?.base === base &&
          other.shade === shade &&
          p.name !== item.name)
      ) {
        ignored.add(p);
        merged.set(p.name, item.name);
      }
    }
  }
  return candidates
    .filter((candidate) => !ignored.has(candidate))
    .map((candidate) => {
      const aliases =
        candidate.kind === "prop"
          ? [...merged]
              .filter(([, canonical]) => canonical === candidate.name)
              .map(([alias]) => alias)
          : [];
      return aliases.length ? { ...candidate, aliases } : candidate;
    });
}

export function mentionedProductionProps<
  T extends { id: string; name: string; aliases?: string[] },
>(assets: T[], visual: string, priorityIds?: string[]) {
  const names = new Map<string, T | null>();
  for (const asset of assets) {
    const name = normalizeStoryboardAssetName(asset.name);
    if (
      [...name].length < 2 ||
      /^(?:道具|物品|物件|东西|暂无|未知|待定|待核对|无道具)$/u.test(name)
    )
      continue;
    names.set(name, names.has(name) ? null : asset);
  }

  // 规划已将颜色别名收敛为一张图。匹配简称时只允许唯一的在用色名接管，明确写了别的颜色时仍拒绝。
  const shortened = new Map<string, T | null>();
  for (const [name, asset] of names) {
    if (!asset || (priorityIds && !priorityIds.includes(asset.id))) continue;
    const label = colorLabel(name);
    if (!label || (!priorityIds && !asset.aliases?.includes(label.base)))
      continue;
    const current = names.get(label.base);
    if (
      current === null ||
      (current && (!priorityIds || priorityIds.includes(current.id)))
    )
      continue;
    shortened.set(label.base, shortened.has(label.base) ? null : asset);
  }
  for (const [base, asset] of shortened) {
    if (asset) names.set(base, asset);
  }

  // 歧义或未通过审核的长名也要占住其原文，不能把“车钥匙”降级成“钥匙”。
  const matches = new Map<string, { asset: T; text: string }>();
  for (const name of [...names.keys()].sort((a, b) => b.length - a.length)) {
    const asset = names.get(name);
    const clauses: string[] = [];
    visual = visual.replaceAll(name, (text, index: number) => {
      const left = visual.slice(0, index);
      const right = visual.slice(index + text.length);
      if (
        (/[a-z0-9_]$/u.test(left) && /^[a-z0-9_]/u.test(name)) ||
        (/[a-z0-9_]$/u.test(name) && /^[a-z0-9_]/u.test(right))
      )
        return text;
      const before = left.split(/[，,。；;！!？?\n]/u).at(-1) ?? "";
      const after = right.split(/[，,。；;！!？?\n]/u, 1)[0];
      if (
        !screenContent(name, before, after) &&
        !(shortened.get(name) && priorColor.test(left)) &&
        !/(?:画外的?|未展示|不展示|不出现|不入镜)$/u.test(left) &&
        !/^(?:未入镜|不入镜|不出现|不可见|在画外)/u.test(right)
      ) {
        const clause = before + (asset?.name ?? text) + after;
        if (
          !/背景|角落|虚化|一闪而过|不起眼|未入镜|不入镜|不可见|看不清/u.test(
            clause
          )
        )
          clauses.push(clause);
      }
      return "\0";
    });
    if (asset && clauses.length)
      matches.set(asset.id, {
        asset,
        text: [matches.get(asset.id)?.text, ...clauses]
          .filter(Boolean)
          .join("。"),
      });
  }
  return matches;
}
