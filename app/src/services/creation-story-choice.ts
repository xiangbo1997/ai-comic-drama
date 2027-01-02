import type { CreationReceipt } from "@/lib/creation-conversation";

/** 同一会话里的一轮，按时间从新到旧传入。 */
export type StoryTurn = {
  receipt?: CreationReceipt;
  /** 选题卡有完整的需求范围时才能直接开写。 */
  canAdopt: boolean;
};
export type StoryPick =
  | { kind: "proposal"; turn: number; option?: number }
  | { kind: "topic"; turn: number; direction: number }
  | { kind: "ask"; titles: string[]; previous: string };

const ordinal = "一二三";
/** “方向 2”“第二个方向”“选 2”。 */
function namedDirection(message: string) {
  const found = message
    .normalize("NFKC")
    .match(/方向\s*([1-3一二三])|第\s*([1-3一二三])\s*个(?:方向|故事|选题)/u);
  const value = found?.[1] ?? found?.[2];
  return value
    ? Number(value) || ordinal.indexOf(value) + 1 || undefined
    : undefined;
}
const plain = (title: string) => title.replace(/[《》\s]/gu, "");

/**
 * 说“写吧”时写哪个故事（文档 A19 第 2 条）。
 * 点了名字或序号的听作者的，否则取最后一次选定的。有更新的方向还没选时先问。
 */
export function chooseStory(
  turns: StoryTurn[],
  message: string,
  storyChoice?: number
): StoryPick | undefined {
  const report = turns.findIndex((t) => t.canAdopt && t.receipt?.topic?.report);
  const proposal = turns.findIndex((t) => t.receipt?.storyProposal);
  const adopted = turns.findIndex(
    (t) =>
      t.canAdopt &&
      t.receipt?.topic?.report &&
      t.receipt.topic.selected !== undefined
  );
  const directions = turns[report]?.receipt?.topic?.report?.directions ?? [];
  const story = turns[proposal]?.receipt;
  // 旧方案只有排版文字，片名从正文第一个书名号里取。
  const titles = story?.storyOptions?.map((s) => s.title) ?? [
    story?.story?.title ?? story?.text.match(/《([^》\n]{1,80})》/u)?.[1] ?? "",
  ];
  const said = plain(message);
  const names = (title: string) => {
    const key = plain(title);
    return key.length >= 2 && said.includes(key);
  };
  const direction = directions.findIndex((d) => names(d.title));
  if (direction >= 0) return { kind: "topic", turn: report, direction };
  const named = titles.findIndex(names);
  if (named >= 0)
    return {
      kind: "proposal",
      turn: proposal,
      ...(story?.storyOptions && { option: named + 1 }),
    };
  const choice = namedDirection(message) ?? storyChoice;
  const reportIsNewer = report >= 0 && (proposal < 0 || report < proposal);
  if (choice && reportIsNewer && directions[choice - 1])
    return { kind: "topic", turn: report, direction: choice - 1 };
  const adoptedIsNewer = adopted >= 0 && (proposal < 0 || adopted < proposal);
  // 采用以后又搜了一轮，新方向还没选。
  if (
    report >= 0 &&
    reportIsNewer &&
    (adopted < 0 || report < adopted) &&
    (proposal >= 0 || adopted >= 0)
  )
    return {
      kind: "ask",
      titles: directions.map((d) => plain(d.title)),
      previous: plain(
        (adoptedIsNewer
          ? turns[adopted].receipt?.topic?.report?.directions[
              turns[adopted].receipt!.topic!.selected!
            ]?.title
          : titles[0]) ?? ""
      ),
    };
  if (adoptedIsNewer)
    return {
      kind: "topic",
      turn: adopted,
      direction: turns[adopted].receipt!.topic!.selected!,
    };
  return proposal >= 0
    ? {
        kind: "proposal",
        turn: proposal,
        ...(storyChoice && { option: storyChoice }),
      }
    : undefined;
}
