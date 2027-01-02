import {
  describePageActions,
  type PageAction,
  type PageActionContext,
} from "./page-actions";
import { ASSETS_ACTIONS } from "./assets-page";
import { EDIT_ACTIONS } from "./edit-page";
import { MODEL_ACTIONS } from "./models-page";
import { SCREENPLAY_ACTIONS } from "./screenplay-page";
import { STORYBOARD_ACTIONS } from "./storyboard-page";
import { VIDEO_ACTIONS } from "./video-page";

/** 各页面的功能都登记在这里。新页面只加自己的清单，不另写一套对话逻辑。 */
export const PAGE_ACTIONS: Record<string, PageAction> = {
  ...SCREENPLAY_ACTIONS,
  ...STORYBOARD_ACTIONS,
  ...ASSETS_ACTIONS,
  ...VIDEO_ACTIONS,
  ...EDIT_ACTIONS,
  ...MODEL_ACTIONS,
};

export const pageActionPolicy = `
页面上的功能也由你操作。作者要用下面这些功能时，输出 {"intent":"page_action","confidence":0.9,"action":{"name":"功能名","input":{参数}}}。参数只取作者原话里明确说的，不猜。改某一场、某几句正文，拆分镜，改某一镜的画面都不在这里，仍用原来的工具。作者只是问怎么改、好不好时仍用 discussion。
${describePageActions(PAGE_ACTIONS)}
`;

export async function runPageAction(
  context: PageActionContext,
  call: { name: string; input: Record<string, unknown> },
  execute: boolean
) {
  const action = Object.hasOwn(PAGE_ACTIONS, call.name)
    ? PAGE_ACTIONS[call.name]
    : undefined;
  const input = action?.input.safeParse(
    Object.fromEntries(
      Object.entries(call.input).filter(([, value]) => value !== null)
    )
  );
  if (!action || !input?.success)
    return { text: "没有改动。我没听清要改哪一处、改成什么，请再说一次。" };
  if (!execute && !action.readOnly)
    return { text: "现在还没有改动。要我动手，就直接说要改成什么。" };
  // 没说第几集时，就是作者正开着的那一集。
  const opened = context.page?.episode;
  return action.run(
    context,
    opened && "episode" in action.input.shape && !input.data.episode
      ? { ...input.data, episode: opened }
      : input.data
  );
}
