import type { EditPage } from "@/lib/edit-page";
import type {
  VideoEditAction,
  VideoEditTimelineData,
  VideoEditWorkspaceData,
} from "@/lib/video-edit";
import type { ProjectDetail } from "@/types";

/** 服务端给的错误编号，比如要先同意缩短。 */
export class EditError extends Error {
  constructor(
    message: string,
    public code?: string
  ) {
    super(message);
  }
}

export async function editRequest<T>(
  path: string,
  body?: unknown,
  method = body === undefined ? "GET" : "POST"
): Promise<T> {
  const file = body instanceof Blob;
  const response = await fetch(path, {
    method,
    cache: "no-store",
    ...(body !== undefined && {
      ...(!file && { headers: { "Content-Type": "application/json" } }),
      body: file ? body : JSON.stringify(body),
    }),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data)
    throw new EditError(
      data?.error || "没有做完，请再试一次。",
      data?.code as string | undefined
    );
  return data as T;
}

export const projectApi = (projectId: string) =>
  `/api/projects/${encodeURIComponent(projectId)}`;
export const editApi = (projectId: string) =>
  projectApi(projectId) + "/video-edit";
export const readEditPage = (projectId: string) =>
  editRequest<EditPage>(editApi(projectId) + "?view=page");
export const readEdit = (projectId: string) =>
  editRequest<VideoEditWorkspaceData>(editApi(projectId));
export const sendEdit = (projectId: string, action: VideoEditAction) =>
  editRequest<VideoEditTimelineData>(editApi(projectId), action);

export type FilmSettings = Pick<
  ProjectDetail,
  "generationParams" | "coverImageUrl" | "seriesId"
>;
export const readFilmSettings = (projectId: string) =>
  editRequest<FilmSettings>(
    projectApi(projectId) + "?view=video-edit-settings"
  );

export const FILTERS = [
  ["bw", "黑白"],
  ["vivid", "鲜艳"],
  ["sepia", "棕褐"],
  ["cold", "冷色"],
  ["warm", "暖色"],
  ["vignette", "暗角"],
  ["blur", "模糊"],
  ["oldfilm", "老电影"],
  ["sharpen", "锐化"],
  ["vintage", "复古"],
  ["tealorange", "青橙"],
  ["dreampurple", "梦幻紫"],
] as const;
