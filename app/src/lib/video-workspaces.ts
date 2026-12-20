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
