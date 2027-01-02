import {
  CUT_LABELS,
  cutIssues,
  cutName,
  type CutIssue,
} from "@/lib/stage-cuts";
import type { VideoBoardCard } from "@/lib/video-board";

const SHOWN = 8;
export const tellCuts = (issues: CutIssue[], advise = true) =>
  [
    ...issues
      .slice(0, SHOWN)
      .map(
        (issue) =>
          `- ${cutName(issue)}，${CUT_LABELS[issue.kind]}：${issue.message}${advise ? issue.advice : ""}`
      ),
    issues.length > SHOWN &&
      `还有 ${issues.length - SHOWN} 处，在视频页能看全。`,
  ]
    .filter(Boolean)
    .join("\n");
/** 说了第几段，就只看它和前后两段接得上没有。 */
export const cutsAbout = (issues: CutIssue[], clips?: number[]) =>
  clips?.length
    ? issues.filter(
        ({ from, to }) =>
          clips.includes(from.clip + 1) || clips.includes(to.clip + 1)
      )
    : issues;
export const mendRequest = (episode: number) =>
  `把第 ${episode} 集接不上的镜头都改好`;
/** 报价前说一声哪里接不上。没有就什么都不说。 */
export function cutNotice(
  cards: readonly VideoBoardCard[],
  episode: number,
  clips: number[]
) {
  const issues = cutsAbout(cutIssues(cards), clips);
  return issues.length
    ? {
        text: `先留意：有 ${issues.length} 处前后两镜接不上，照现在这样也能拍。\n${tellCuts(issues.slice(0, 3), false)}`,
        suggestion: {
          label: "先把接不上的改好",
          message: mendRequest(episode),
        },
      }
    : undefined;
}
