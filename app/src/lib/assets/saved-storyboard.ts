/** 从分镜页地址或参数中取出工作区定位，去掉集号、版本等显示参数。 */
export function savedStoryboardQuery(value: string) {
  const source = new URLSearchParams(value.slice(value.indexOf("?") + 1));
  const query = new URLSearchParams();
  for (const key of ["board", "project", "writing"] as const) {
    const id = source.get(key);
    if (!id) continue;
    query.set(key, id);
    const unitKey = key === "writing" && source.get("unitKey");
    if (unitKey) query.set("unitKey", unitKey);
    return query.toString();
  }
  // 直接打开 /storyboards 时使用默认工作区。
  return value.startsWith("/storyboards") ? "board=default" : null;
}

/** 从分镜或画板进入素材制作，直接带上当前分镜。 */
export function storyboardAssetsHref(value: string) {
  const query = savedStoryboardQuery(value);
  return query
    ? `/asset-creation?${new URLSearchParams({ storyboard: query })}`
    : "/asset-creation";
}
