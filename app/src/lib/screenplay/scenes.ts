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

export function bodyOffsets(h: ReturnType<typeof screenplayScenes>[number]) {
  return {
    start:
      h.start +
      h.heading.length +
      (/^\r?\n/.exec(h.text.slice(h.heading.length))?.[0].length ?? 0),
    end: h.start + h.text.trimEnd().length,
  };
}

// 只有互不相交的场才合并，保留作者尚未保存的文字。
export function mergeOtherScenes(base: string, local: string, latest: string) {
  const heads = [base, local, latest].map(screenplayScenes);
  const [a, b, c] = heads;
  if (
    !a.length ||
    heads.some(
      (list) =>
        list.length !== a.length ||
        list.some((h, i) => h.heading !== a[i].heading)
    ) ||
    base.slice(0, a[0].start) !== latest.slice(0, c[0].start)
  )
    return;
  let merged = local.slice(0, b[0].start);
  for (const [i, h] of a.entries()) {
    if (b[i].text !== h.text && c[i].text !== h.text) return;
    merged += h.text === b[i].text ? c[i].text : b[i].text;
  }
  return merged;
}

export async function selectionDigest(text: string) {
  const hash = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify(text))
  );
  return Array.from(new Uint8Array(hash), (x) =>
    x.toString(16).padStart(2, "0")
  ).join("");
}
