/** 位置与 textarea.selectionStart 均用 UTF-16，下标基于原稿，不修剪标题和换行。 */
export function screenplayScenes(text: string) {
  const heads = Array.from(
    text.matchAll(
      /^[ \t　]*(?:场[ \t　]*)?(\d+)[-－—–](\d+)[ \t　]+[^\r\n]+/gmu
    )
  );
  return heads.map((h, i) => {
    const start = h.index;
    const end = heads[i + 1]?.index ?? text.length;
    return {
      episode: Number(h[1]),
      scene: Number(h[2]),
      heading: h[0],
      start,
      end,
      text: text.slice(start, end),
    };
  });
}
