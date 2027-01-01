import type { CreationNode, WorkState } from "./creation-conversation";

/** 创作 Agent 页面的进度线（文档 F0.5）。顺序和作品内容的五块一致。 */
export type WorkStep = CreationNode["type"];
const order: WorkStep[] = ["script", "storyboard", "asset", "video", "export"];
const at: Record<WorkState["stage"], number> = {
  script: 0,
  storyboard: 1,
  listing: 2,
  list_failed: 2,
  images: 2,
  ready: 3,
  shooting: 3,
  done: 5,
};
const later: Record<WorkStep, string> = {
  script: "和 Agent 定好故事后开始写。",
  storyboard: "剧本定稿后，拆成一个个镜头。",
  asset: "分镜拆好后，列出要画的人物、场景和道具。",
  video: "参考图备齐后开始拍。",
  export: "片段拍好后合成，在这里观看和下载。",
};

function current(work: WorkState | undefined, reached: Set<WorkStep>) {
  if (work) return at[work.stage];
  // 读不到分集进度的旧作品，只看已经保存了什么。
  if (reached.has("export")) return 5;
  if (reached.has("video")) return 3;
  if (reached.has("storyboard")) return 2;
  return 0;
}

function doing(work?: WorkState) {
  const missing = work?.missing ?? [];
  switch (work?.stage) {
    case "storyboard":
      return "剧本已好，可以开始拆。";
    case "listing":
      return "正在整理要画哪些。";
    case "list_failed":
      return "清单没有整理好，可以重新整理。";
    case "images":
      return `还缺 ${missing.length} 张：${missing.slice(0, 8).join("、")}${missing.length > 8 ? "等" : ""}。`;
    case "ready":
      return "参考图已备齐，可以开始拍。";
    case "shooting":
      return "正在拍摄和审片。";
    default:
      return "";
  }
}

export function workSteps(
  work: WorkState | undefined,
  nodes: Pick<CreationNode, "type">[],
  awaitingScript?: boolean
) {
  // 正文通过审核、还没有定稿时，仍停在剧本。
  const now =
    awaitingScript && (!work || work.stage === "storyboard")
      ? 0
      : current(work, new Set(nodes.map((n) => n.type)));
  return order.map((type, i) => {
    const state = i < now ? "done" : i === now ? "now" : "todo";
    return {
      type,
      state: state as "done" | "now" | "todo",
      note:
        state === "todo"
          ? later[type]
          : state === "now" && !awaitingScript
            ? doing(work)
            : "",
    };
  });
}
