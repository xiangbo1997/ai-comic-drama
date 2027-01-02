export const referenceLabels = {
  character: "角色",
  location: "场景",
  prop: "道具",
  image: "图片",
  voice: "声音",
};
export function boardReferenceImageHref(projectId: string, mediaId: string) {
  return mediaId.startsWith("upload:")
    ? `/api/projects/${encodeURIComponent(projectId)}/video-board/media?id=${encodeURIComponent(mediaId.slice(7))}`
    : `/api/asset-media/${encodeURIComponent(mediaId)}/content`;
}
