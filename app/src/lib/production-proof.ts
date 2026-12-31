/** 制作证明的文字排版和时长分配。纯函数，生成端和单测共用。 */

export const PROOF_LINE_UNITS = 22;
export const PROOF_PAGE_LINES = 26;
export const PROOF_PAGE_SECONDS = 4;
export const PROOF_CLIP_SECONDS = 4;
const PROOF_MAX_CLIPS = 6;

/** 汉字和全角符号占一格，其他字符约占半格。 */
function units(char: string) {
  return /[\u2E80-\uFFEF]/u.test(char) ? 1 : 0.56;
}

/** 按画面宽度折行，保留原有换行。drawtext 不会自动折行。 */
export function wrapProofText(text: string, limit = PROOF_LINE_UNITS) {
  return text.split(/\r?\n/u).flatMap((line) => {
    const rows: string[] = [];
    let row = "";
    let width = 0;
    for (const char of line) {
      const size = units(char);
      if (row && width + size > limit) {
        rows.push(row);
        row = "";
        width = 0;
      }
      row += char;
      width += size;
    }
    return [...rows, row];
  });
}

/** 每个片段占一页提示词和一段画面，至少留一半时间给资产与分镜记录。 */
export function proofClipLimit(durationSec: number) {
  return Math.min(
    PROOF_MAX_CLIPS,
    Math.floor(durationSec / 2 / (PROOF_CLIP_SECONDS + PROOF_PAGE_SECONDS))
  );
}

/** 一段提示词放进一页。放不下时截断并写明，不让人误以为这是全文。 */
export function proofPromptPage(title: string, prompt: string) {
  const rows = wrapProofText(prompt);
  const room = PROOF_PAGE_LINES - 3;
  return [
    title,
    "",
    ...(rows.length > room
      ? [...rows.slice(0, room), "（提示词较长，本页只显示开头部分）"]
      : rows),
  ];
}

/**
 * 把固定内容和逐镜记录排进有限页数。固定内容优先，
 * 放不下的镜头在最后一页写明数量。
 */
export function planProofPages(
  head: string[],
  shots: string[][],
  maxPages: number
) {
  const capacity = Math.max(1, maxPages) * PROOF_PAGE_LINES;
  const rows = head.flatMap((line) => wrapProofText(line));
  let omitted = 0;
  if (rows.length > capacity - 2) {
    rows.length = capacity - 2;
    rows.push("（资产和剧集较多，这里只显示前面部分）");
    omitted = shots.length;
  } else
    for (const [index, shot] of shots.entries()) {
      const wrapped = shot.flatMap((line) => wrapProofText(line));
      // 末行留给数量说明。
      if (rows.length + wrapped.length > capacity - 1) {
        omitted = shots.length - index;
        break;
      }
      rows.push(...wrapped);
    }
  if (omitted) rows.push(`另有 ${omitted} 个镜头的记录没有放进本视频。`);
  const pages: string[][] = [];
  for (let i = 0; i < rows.length; i += PROOF_PAGE_LINES)
    pages.push(rows.slice(i, i + PROOF_PAGE_LINES));
  return { pages, omitted };
}
