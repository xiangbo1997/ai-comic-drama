import {
  describePageActions,
  type PageAction,
  type PageActionContext,
  type PageActionReceipt,
} from "./page-actions";
import type { CreationReceipt } from "@/lib/creation-conversation";
import { failureText } from "../goal-store";
import { ASSETS_ACTIONS } from "./assets-page";
import { EDIT_ACTIONS } from "./edit-page";
import { MODEL_ACTIONS } from "./models-page";
import { SCREENPLAY_ACTIONS } from "./screenplay-page";
import { STORYBOARD_ACTIONS } from "./storyboard-page";
import { VIDEO_ACTIONS } from "./video-page";
import { REVIEW_ACTIONS } from "./video-review";
import { STAGE_ACTIONS } from "./video-stage";

/** 一句话最多连着做几步。 */
const MAX_STEPS = 6;

/** 各页面的功能都登记在这里。新页面只加自己的清单，不另写一套对话逻辑。 */
export const PAGE_ACTIONS: Record<string, PageAction> = {
  ...SCREENPLAY_ACTIONS,
  ...STORYBOARD_ACTIONS,
  ...ASSETS_ACTIONS,
  ...VIDEO_ACTIONS,
  ...REVIEW_ACTIONS,
  ...STAGE_ACTIONS,
  ...EDIT_ACTIONS,
  ...MODEL_ACTIONS,
};

export const pageActionPolicy = `
页面上的功能也由你操作。作者要用下面这些功能时，输出 {"intent":"page_action","confidence":0.9,"action":{"name":"功能名","input":{参数}}}。参数只取作者原话里明确说的，不猜。改某一场、某几句正文，拆分镜，改某一镜的画面都不在这里，仍用原来的工具。作者只是问怎么改、好不好时仍用 discussion；问拍好的视频怎么样、要不要重拍时用 review_clips。
作者一句话里要做几件事，都能用下面的功能做时，不要 clarify，改用 actions 按先后列出，最多 ${MAX_STEPS} 步：{"intent":"page_action","confidence":0.9,"actions":[{"name":"功能名","input":{参数},"say":"作者要做这一步的那半句原话"}]}。每一步都写清第几集第几段，作者前半句说过的，后面照填。要改完再拍时，报价排在最后。作者说了、下面又没有的要求，照原话写进 rest，不丢掉，也不拿别的功能顶替。
${describePageActions(PAGE_ACTIONS)}
`;

type Call = {
  name: string;
  input: Record<string, unknown>;
  say?: string | null;
};

export async function runPageAction(
  context: PageActionContext,
  call: Call,
  execute: boolean
): Promise<PageActionReceipt> {
  const action = Object.hasOwn(PAGE_ACTIONS, call.name)
    ? PAGE_ACTIONS[call.name]
    : undefined;
  const input = action?.input.safeParse(
    Object.fromEntries(
      Object.entries(call.input).filter(([, value]) => value !== null)
    )
  );
  if (!action || !input?.success)
    return {
      undone: true,
      text: "没有改动。我没听清要改哪一处、改成什么，请再说一次。",
    };
  if (!execute && !action.readOnly)
    return {
      undone: true,
      text: "现在还没有改动。要我动手，就直接说要改成什么。",
    };
  // 没说第几集时，就是作者正开着的那一集。
  const opened = context.page?.episode;
  return action.run(
    context,
    opened && "episode" in action.input.shape && !input.data.episode
      ? { ...input.data, episode: opened }
      : input.data
  );
}

/** 这一步说过第几集第几段，后面没说的就沿用。剪辑里的第几段另外数。 */
function carry(
  page: PageActionContext["page"],
  { name, input }: Call
): PageActionContext["page"] {
  const number = (value: unknown) =>
    typeof value === "number" ? value : undefined;
  const episode = number(input.episode) ?? page?.episode;
  const same = episode === page?.episode;
  const clip = number(input.clip);
  const inEdit = Object.hasOwn(EDIT_ACTIONS, name);
  return {
    episode,
    clip: (inEdit ? undefined : clip) ?? (same ? page?.clip : undefined),
    cut: (inEdit ? clip : undefined) ?? (same ? page?.cut : undefined),
  };
}

const trim = (text: string) => text.replace(/[，。；！\s]+$/u, "");

/**
 * 作者一句话里的几步，按先后一步步做。每一步都重新读取上一步保存的结果。
 * 有一步做不成就停，后面的往往要靠它的结果（主文档 F0.15）。
 */
export async function runPageActions(
  context: PageActionContext,
  calls: Call[],
  execute: boolean,
  rest?: string | null
): Promise<CreationReceipt> {
  const cannot = rest
    ? `没做的：${trim(rest)}。这一件我在这里还做不到。`
    : undefined;
  if (calls.length === 1) {
    const { undone: _, ...receipt } = await runPageAction(
      context,
      calls[0],
      execute
    );
    return cannot
      ? { ...receipt, text: `${receipt.text}\n\n${cannot}` }
      : receipt;
  }
  const steps = calls.slice(0, MAX_STEPS);
  const said = (call: Call) => trim(call.say?.trim() || "") || "这一步";
  const told: string[] = [];
  const clips = new Set<number>();
  let page = context.page;
  let last: PageActionReceipt = { text: "" };
  let done = 0;
  for (const step of steps) {
    await context.progress?.(
      `正在做第 ${done + 1} 步，共 ${steps.length} 步：${said(step).slice(0, 40)}`
    );
    const call = { ...step, input: { ...step.input } };
    // “改完第三段再报价”说的是刚改的那几段，不是剩下没拍的。
    if (
      call.name === "shoot_clips" &&
      !call.input.clips &&
      !call.input.trial &&
      clips.size &&
      !/剩|全部|都|每|所有|没拍/u.test(call.say ?? "")
    )
      call.input.clips = [...clips];
    try {
      last = await runPageAction({ ...context, page }, call, execute);
    } catch (error) {
      last = {
        undone: true,
        text: failureText(error, "这一步没做成，请再说一次。"),
      };
    }
    told.push(`${done + 1}. ${said(step)}\n${last.text}`);
    if (last.undone) break;
    done++;
    page = carry(page, call);
    const changed =
      (Object.hasOwn(VIDEO_ACTIONS, call.name) ||
        call.name === "stage_scene") &&
      page?.clip;
    if (changed && !PAGE_ACTIONS[call.name].readOnly) clips.add(changed);
  }
  const stopped = done < steps.length;
  const after = calls.slice(stopped ? done + 1 : done);
  // 停下的那一步自己带了按钮时，先点它的按钮，剩下的另外接着做。
  const retry =
    stopped && !last.suggestions?.some((item) => "message" in item)
      ? [steps[done]]
      : [];
  const left = [...retry, ...after].filter(({ say }) => say?.trim());
  const { undone: _, suggestions = [], ...receipt } = last;
  return {
    ...receipt,
    text: [
      stopped
        ? `${done ? `做好了 ${done} 步，` : ""}停在第 ${done + 1} 步${after.length ? "，后面的没做" : ""}。`
        : `${done} 步都做好了。`,
      ...told,
      after.length && `还没做的：${after.map(said).join("；")}。`,
      cannot,
    ]
      .filter(Boolean)
      .join("\n\n"),
    suggestions: [
      ...suggestions,
      ...(left.length && execute
        ? [
            {
              label: "接着做剩下的",
              message: `接着做：${left.map(said).join("；")}`,
            },
          ]
        : []),
    ],
  };
}
