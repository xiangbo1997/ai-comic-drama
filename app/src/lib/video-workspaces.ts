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
