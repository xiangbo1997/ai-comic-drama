import { filmOpening, type FilmOpening } from "@/lib/director-film";
import { buildCredentialLines } from "@/lib/title-cards";
import { escapeAssText, formatAssTime } from "./builder";

// 直接叠在起始画面，纯视频时间线也有片头，不插黑场，不移动对白或剪辑点。
export function directorOpeningEvents(
  opening: FilmOpening,
  width: number,
  height: number,
  total: number
) {
  if (!Number.isFinite(total) || total < 2)
    throw Error("成片须至少 2 秒，才能完整展示片头标识。");
  const valid = filmOpening.parse(opening);
  const extent = Math.min(width, height);
  const x = Math.ceil(extent * 0.04);
  const end = formatAssTime(Math.min(total, 3));
  let y = x;
  function line(text: string, size: number) {
    const event =
      "Dialogue: 3,0:00:00.00," +
      end +
      ",AiDisclosure,,0,0,0,,{\\an7\\pos(" +
      x +
      "," +
      y +
      ")\\fs" +
      size +
      "\\bord2\\b1\\1c&HFFFFFF&\\3c&H000000&\\alpha&H00&}" +
      escapeAssText(text);
    y += Math.ceil(size * 1.24);
    return event;
  }
  // ASS 字号含字面外留白，用 8% 短边保证实际字形高度，并为长编号主动换行。
  const events = [line("本片由 AI 生成", Math.ceil(extent * 0.08))];
  function block(text: string, size: number) {
    const chars = Array.from(text);
    const n = Math.max(1, Math.floor((width - 2 * x) / (size * 1.05)));
    for (let i = 0; i < chars.length; i += n)
      events.push(line(chars.slice(i, i + n).join(""), size));
  }
  block(valid.title, Math.ceil(extent * 0.043));
  for (const item of buildCredentialLines(valid))
    block(item.text, Math.ceil(extent * 0.032));
  return events;
}
