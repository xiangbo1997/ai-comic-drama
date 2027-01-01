import { videoBoardShotSections } from "@/lib/video-board-direction";

export type ClipShotView = {
  title: string;
  /** 画面和动作。 */
  lines: string[];
  dialogue: { speaker: string; text: string }[];
};
const heading =
  /^(?:镜头|分镜)\s*(\d+|[一二三四五六七八九十]+)\s*(?:[（(]([^）)]*)[）)])?\s*[：:]?\s*/u;
// 给模型看的衔接和录音说明，作者看镜头时用不上。
const technical =
  /^(?:本[镜段]资产：|承接上一动作|保留与可见动作匹配|竖屏，|以.{1,20}为说话主体|参考图)/u;
const spoken =
  /^([^，。：:“”「」\s]{1,16}(?:[（(][^）)]{0,20}[）)])?)[：:]\s*(.+)$/u;
const notSpeaker =
  /^(?:场景|人物|道具|画面|动作|机位|景别|运镜|光线|声音|音效|时长|构图|站位|情绪|台词|对白|字幕|衔接|结束状态|镜头|空间锚点|初始站位|视线|表演|全片统一)/u;

/** 把给模型的提示词整理成人能看懂的逐镜说明，只用来看，不参与提交。 */
export function clipShotViews(prompt: string): ClipShotView[] {
  const views = videoBoardShotSections(prompt).flatMap((section) => {
    const [first, ...rest] = section.trim().split(/\r?\n/u);
    const found = heading.exec(first ?? "");
    if (!found) return [];
    const view: ClipShotView = {
      title: `镜头 ${found[1]}${found[2] ? `，${found[2]}` : ""}`,
      lines: [],
      dialogue: [],
    };
    for (const raw of [first.slice(found[0].length), ...rest]) {
      const line = raw.trim().replace(/ ?\/ ?按动作取景/u, "");
      if (!line || technical.test(line)) continue;
      const said = spoken.exec(line);
      if (said && !notSpeaker.test(said[1]))
        view.dialogue.push({ speaker: said[1], text: said[2] });
      else if (!view.lines.some((seen) => seen.includes(line)))
        view.lines.push(line);
    }
    return view.lines.length || view.dialogue.length ? [view] : [];
  });
  return views;
}

/** 一个镜头里作者会改的那几行：画面、动作和台词。给模型的说明不在里面。 */
function editableLines(section: string) {
  const lines = section.split(/\r?\n/u);
  const head = heading.exec(lines[0])?.[0] ?? "";
  lines[0] = lines[0].slice(head.length);
  return {
    head,
    lines,
    own: lines.map((line) => !!line.trim() && !technical.test(line.trim())),
  };
}
export function clipShotTexts(prompt: string) {
  return videoBoardShotSections(prompt).map((section) => {
    const { lines, own } = editableLines(section);
    return lines.filter((_, index) => own[index]).join("\n");
  });
}
/** 只换一个镜头的画面、动作和台词，镜头标题、衔接说明和别的镜头原样保留。 */
export function editClipShot(prompt: string, index: number, text: string) {
  const section = videoBoardShotSections(prompt)[index];
  if (section === undefined) return prompt;
  let start = 0;
  for (const earlier of videoBoardShotSections(prompt).slice(0, index))
    start = prompt.indexOf(earlier, start) + earlier.length;
  start = prompt.indexOf(section, start);
  const { head, lines, own } = editableLines(section);
  const first = own.indexOf(true);
  const at = first < 0 ? 0 : first;
  // 标题独占一行时，画面从下一行写起。
  const inserted = lines[0].trim() ? [text, lines[0]] : ["", text];
  const next = lines.flatMap((line, row) =>
    row === at ? (first < 0 ? inserted : [text]) : own[row] ? [] : [line]
  );
  return (
    prompt.slice(0, start) +
    head +
    next.join("\n") +
    prompt.slice(start + section.length)
  );
}
