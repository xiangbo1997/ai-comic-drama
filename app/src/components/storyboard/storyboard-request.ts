/** 时间分镜接口请求，失败时抛出可直接显示的中文原因。 */
export async function storyboardRequest<T = unknown>(
  path: string,
  body?: unknown
): Promise<T> {
  const response = await fetch(
    path,
    body === undefined
      ? undefined
      : {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }
  );
  if (!response.ok) {
    const error = await response.json().catch(() => null);
    throw new Error(error?.error || "请求失败，请稍后再试");
  }
  return response.json() as Promise<T>;
}

export const withQuery = (endpoint: string, params: Record<string, string>) =>
  `${endpoint}${endpoint.includes("?") ? "&" : "?"}${new URLSearchParams(params)}`;
