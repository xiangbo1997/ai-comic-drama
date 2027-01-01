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

/** 有前缀的直接进视频页。没有前缀的由 `/editor/[id]` 看它有没有画板再决定去哪。 */
export function videoGenerationHref(projectId: string) {
  const encoded = encodeURIComponent(projectId);
  return projectId.startsWith(videoWorkspaceModules["video-generation"].prefix)
    ? `/video-generation/${encoded}`
    : `/editor/${encoded}`;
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
