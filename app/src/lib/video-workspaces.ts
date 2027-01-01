export const videoWorkspaceModules = {
  "video-generation": {
    prefix: "video-generation-",
    title: "视频生成",
    item: "视频画板",
  },
  "video-edit": {
    prefix: "video-edit-",
    title: "视频剪辑",
    item: "剪辑时间线",
  },
} as const;

export type VideoWorkspaceKind = keyof typeof videoWorkspaceModules;

export function isVideoWorkspaceKind(
  value: string
): value is VideoWorkspaceKind {
  return Object.prototype.hasOwnProperty.call(videoWorkspaceModules, value);
}

export const EPISODE_BOARD_PREFIX = "video-generation-episode-";

/**
 * 生成工作区优先打开可关联资产的画板，旧项目继续回到旧编辑器。
 *
 * 旧版项目的分镜和视频仍保存在 Scene 上，必须显式打开旧编辑器才能
 * 看到这些媒体。直接打开新版 VideoBoardWorkspace 会得到一个空画板，
 * 这也是历史项目从「视频生成」入口消失时最容易误判的原因。
 */
export function videoGenerationHref(projectId: string) {
  const encoded = encodeURIComponent(projectId);
  return projectId.startsWith(videoWorkspaceModules["video-generation"].prefix)
    ? `/video-generation/${encoded}`
    : `/editor/${encoded}?legacy=1`;
}

/**
 * 片头、封面上写的剧名和集数。整集画板的名称带着分镜版本，观众不该看到。
 * 集名就叫“第 3 集”时拆成集数，另起一行显示。
 */
export function filmName(name: string): { title: string; episode?: number } {
  const title = name.replace(/ · 分镜 v\d+$/u, "").trim();
  const match = /^(.+) · 第\s*(\d{1,4})\s*集$/u.exec(title);
  return match ? { title: match[1], episode: Number(match[2]) } : { title };
}
