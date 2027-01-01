/** 视频页一集做到哪里。 */
export type VideoEpisode = {
  order: number;
  title: string;
  /**
   * no_script 没有正文，no_storyboard 还没拆分镜，storyboard_changed 正文改过要重新拆，
   * ready 分镜好了还没准备拍摄，updated 分镜改过要重新准备，open 可以拍。
   */
  state:
    | "no_script"
    | "no_storyboard"
    | "storyboard_changed"
    | "ready"
    | "updated"
    | "open";
  board?: VideoEpisodeBoard;
  /** 按旧分镜拍过的，留着能回去看。 */
  older?: VideoEpisodeBoard[];
};
export type VideoEpisodeBoard = {
  projectId: string;
  clips: number;
  done: number;
  /** 剪辑里放了几段，导出过没有。 */
  cuts: number;
  exported: boolean;
};
export type VideoWork = {
  id: string;
  title: string;
  episodes: VideoEpisode[];
};
export type VideoPage = {
  works: VideoWork[];
  /** 没有剧本、单独拍的。 */
  others: (VideoEpisodeBoard & {
    title: string;
    /** 镜头存在 Scene 里的旧项目，用旧编辑器打开。 */
    scenes?: boolean;
  })[];
  /** 自己传视频来剪的。 */
  edits: {
    projectId: string;
    title: string;
    cuts: number;
    exported: boolean;
  }[];
};

export const videoPageHref = (target?: { work: string; episode?: number }) =>
  target
    ? `/video-generation?${new URLSearchParams({
        work: target.work,
        ...(target.episode && { episode: String(target.episode) }),
      })}`
    : "/video-generation";
export const videoBoardHref = (projectId: string) =>
  `/video-generation/${encodeURIComponent(projectId)}`;
