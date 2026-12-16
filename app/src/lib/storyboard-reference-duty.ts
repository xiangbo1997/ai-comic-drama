import type { AssetKind } from "@/lib/assets/types";

export function storyboardReferenceDuty(kind?: AssetKind, firstFrame = false) {
  if (firstFrame) return "锁定起始构图与可见状态，后续动作按分镜执行";
  if (kind === "character")
    return "保留人物身份、当前服装与体态，站位和动作按本镜安排";
  if (kind === "location")
    return "保留出入口、空间关系与主光方向，机位和调度按本镜安排";
  if (kind === "prop")
    return "保留道具形状、材质和尺度，持有人与状态变化按本镜安排";
  return "保留指定外观或空间特征，构图和调度按本镜安排";
}
