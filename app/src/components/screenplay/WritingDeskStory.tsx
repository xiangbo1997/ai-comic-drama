"use client";

import { useRef, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { endingChoice, episodeCards } from "@/lib/screenplay/desk";
import {
  applyStoryCard,
  readStoryCard,
  STORY_CARD_KEYS,
} from "@/lib/screenplay/story-card";
import { upgradeWritingRequirements } from "@/lib/screenplay/story-requirements";
import type { WritingSnapshot } from "@/lib/screenplay/types";
import { StoryCardFields } from "./StoryCardFields";
import { WritingActionButton } from "./WritingActionButton";
import {
  unitLabel,
  WRITING_BUTTON,
  WRITING_INPUT,
  WRITING_PRIMARY,
  writingRequest,
  writingUrl,
} from "./writing-api";

type Story = ReturnType<typeof readStoryCard> & { idea: string; must: string };

const readStory = ({ settings }: WritingSnapshot): Story => ({
  ...readStoryCard(settings),
  idea: settings.requirements,
  must: settings.mustKeep,
});
const words = (value: unknown) => (typeof value === "string" ? value : "");
const rows = (value: unknown) =>
  Array.isArray(value)
    ? value.filter(
        (item): item is Record<string, unknown> =>
          !!item && typeof item === "object"
      )
    : [];

/** 正文写好之前，也能看每集讲什么。 */
export function EpisodeCards({ snapshot }: { snapshot: WritingSnapshot }) {
  const episodes = episodeCards(snapshot);
  if (!episodes.length) return null;
  return (
    <section aria-label="每集讲什么">
      <h2 className="text-lg font-semibold">每集讲什么</h2>
      <ol className="mt-3 space-y-3">
        {episodes.map((episode) => (
          <li
            key={episode.key}
            className="border-border space-y-1 rounded-xl border p-4 leading-7"
          >
            <strong>
              第 {episode.order} {unitLabel(snapshot.settings)} {episode.title}
            </strong>
            <p>{episode.summary}</p>
            {episode.hook && (
              <p className="text-muted-foreground">结尾留下：{episode.hook}</p>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}

/** “故事”这一步：故事卡、人物和结局。改完离开输入框就保存，只有一个继续按钮。 */
export function WritingDeskStory({
  snapshot,
  working,
  starting,
  blocker,
  action,
  onStart,
  onSnapshot,
  onDirtyChange,
}: {
  snapshot: WritingSnapshot;
  working: boolean;
  starting: boolean;
  blocker?: string;
  /** 主按钮的字。没有时说明剧本已写完，不需要再开始。 */
  action?: string;
  onStart: (saved: WritingSnapshot) => void;
  onSnapshot: (next: WritingSnapshot) => void;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const [edits, setEdits] = useState<{ value: Story; version: number }>();
  const [state, setState] = useState<"" | "saving" | "saved">("");
  const [error, setError] = useState("");
  const [picked, setPicked] = useState("");
  const saving = useRef<Promise<WritingSnapshot | null> | null>(null);
  const story = edits?.value ?? readStory(snapshot);
  const skeleton = snapshot.artifacts.find(({ kind }) => kind === "skeleton");
  const structure = skeleton?.revisionId ? skeleton.content : undefined;
  const people = rows(structure?.characters);
  const names = new Map(
    people.map((person) => [words(person.id), words(person.name)])
  );
  const relations = rows(structure?.relationships).flatMap((row) => {
    const who = Array.isArray(row.characterIds)
      ? row.characterIds.map((id) => names.get(words(id))).filter(Boolean)
      : [];
    return who.length > 1
      ? [{ who: who.join("和"), text: words(row.development) }]
      : [];
  });
  const ending = endingChoice(snapshot);
  const repairs = snapshot.jobs.filter(
    (job) =>
      job.artifactKind === "skeleton" &&
      job.action === "revise" &&
      job.status === "SUCCEEDED"
  ).length;
  const locked = working || starting;

  const change = (patch: Partial<Story>) => {
    setEdits({
      value: { ...story, ...patch },
      version: edits?.version ?? snapshot.version,
    });
    setState("");
    setError("");
    onDirtyChange(true);
  };
  const write = async (value: Story, expectedVersion: number) => {
    setState("saving");
    setError("");
    try {
      const next = await writingRequest<WritingSnapshot>(
        writingUrl(snapshot.id),
        {
          settings: {
            ...applyStoryCard(
              upgradeWritingRequirements(snapshot.settings),
              value.idea,
              value
            ),
            mustKeep: value.must,
          },
          expectedVersion,
        },
        "PATCH"
      );
      onSnapshot(next);
      // 保存途中又改了字，就留着等下一次保存。
      setEdits((latest) =>
        latest && latest.value !== value
          ? { ...latest, version: next.version }
          : undefined
      );
      onDirtyChange(false);
      setState("saved");
      return next;
    } catch (cause) {
      setState("");
      setError(
        cause instanceof Error ? cause.message : "没有保存成功，请再试一次"
      );
      return null;
    }
  };
  const save = () => {
    if (saving.current) return saving.current;
    if (!edits) return Promise.resolve(snapshot);
    if (!edits.value.idea.trim()) {
      setError("你的原话不能空着。");
      return Promise.resolve(null);
    }
    saving.current = write(edits.value, edits.version).finally(() => {
      saving.current = null;
    });
    return saving.current;
  };
  const start = async () => {
    const saved = await save();
    if (saved) onStart(saved);
  };
  const choose = async (text: string) => {
    const option = ending?.options.find((item) => item.text === text);
    // 稿子本来就按推荐的写，直接往下走，不必重写。
    if (ending?.settled && option?.recommended) return start();
    const saved = await save();
    if (!saved) return;
    const next = await write(
      { ...readStory(saved), ending: text },
      saved.version
    );
    if (next) onStart(next);
  };
  const recommended = ending?.options.find((item) => item.recommended);

  return (
    <div className="space-y-8">
      {ending && (
        <section
          aria-label="选结局"
          className="border-primary/40 bg-primary/5 space-y-4 rounded-2xl border p-4 sm:p-5"
        >
          <div>
            <h2 className="text-lg font-semibold">结局想要哪一个？</h2>
            <p className="text-muted-foreground mt-1 text-sm">
              {working && ending.options.length
                ? "正在写。想换结局，先点“暂停”，停下后再选。"
                : ending.options.length
                  ? ending.settled
                    ? "你不选，就按导演推荐的写。"
                    : "稿子里留了几个结局，选定一个再往下写。"
                  : "故事结构写好了，但你还没定结局。下面写着导演现在用的结局，想换就在故事卡的“最后怎样”里改。"}
            </p>
          </div>
          {ending.options.length > 0 && (
            <>
              <fieldset
                className="space-y-2 disabled:opacity-60"
                disabled={locked}
              >
                <legend className="sr-only">结局</legend>
                {ending.options.map((option) => (
                  <label
                    key={option.text}
                    className="border-border bg-card has-checked:border-primary flex min-h-11 items-start gap-3 rounded-xl border p-3 has-enabled:cursor-pointer"
                  >
                    <input
                      type="radio"
                      name="ending"
                      className="accent-primary mt-1.5 size-4 shrink-0 disabled:hidden"
                      checked={(picked || recommended?.text) === option.text}
                      onChange={() => setPicked(option.text)}
                    />
                    <span className="leading-7">
                      {option.text}
                      {option.recommended && (
                        <span className="text-primary ml-2 text-sm">
                          导演推荐
                        </span>
                      )}
                    </span>
                  </label>
                ))}
              </fieldset>
              {!working && (
                <div className="flex flex-wrap gap-3">
                  <WritingActionButton
                    className={`${WRITING_PRIMARY} min-h-11`}
                    pending={starting || state === "saving"}
                    pendingLabel="正在开始…"
                    disabled={!!blocker}
                    onClick={() => void choose(picked || recommended!.text)}
                  >
                    就用这个结局
                  </WritingActionButton>
                  <button
                    type="button"
                    className={`${WRITING_BUTTON} min-h-11`}
                    disabled={!!blocker || starting || state === "saving"}
                    onClick={() => void choose(recommended!.text)}
                  >
                    你帮我定
                  </button>
                </div>
              )}
            </>
          )}
        </section>
      )}

      <section
        aria-label="故事卡"
        className="space-y-2"
        onBlur={() => void save()}
      >
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-lg font-semibold">故事卡</h2>
          <p role="status" className="text-muted-foreground text-sm">
            {state === "saving"
              ? "正在保存…"
              : state === "saved"
                ? "已保存"
                : locked
                  ? "正在写，想改先点“暂停”。"
                  : "哪句不对，直接点那句改。"}
          </p>
        </div>
        <StoryCardFields
          value={story}
          placeholder={
            ending ? { ending: "还没定，选了上面的结局就会写在这里。" } : {}
          }
          disabled={locked}
          onChange={(field, text) => change({ [field]: text })}
        />
        <details className="border-border rounded-xl border">
          <summary className="min-h-11 cursor-pointer px-4 py-3 text-sm">
            你的原话和要求
          </summary>
          <div className="space-y-4 p-4 pt-0">
            <label className="block text-sm">
              你的故事
              <textarea
                aria-label="你的故事"
                className={`${WRITING_INPUT} mt-2 field-sizing-content min-h-24 text-base leading-7`}
                value={story.idea}
                maxLength={20000}
                disabled={locked}
                onChange={(event) => change({ idea: event.target.value })}
              />
            </label>
            <label className="block text-sm">
              一定要或不要的
              <textarea
                className={`${WRITING_INPUT} mt-2 field-sizing-content text-base leading-7`}
                value={story.must}
                maxLength={5000}
                rows={2}
                disabled={locked}
                onChange={(event) => change({ must: event.target.value })}
              />
            </label>
          </div>
        </details>
      </section>

      {error && (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
      {!working && action && !(ending && !ending.settled) && (
        <div className="flex flex-wrap items-center gap-3">
          <WritingActionButton
            className={`${WRITING_PRIMARY} min-h-11 px-6`}
            pending={starting}
            pendingLabel="正在开始…"
            disabled={!!blocker}
            onClick={() => void start()}
          >
            {action}
          </WritingActionButton>
          {!STORY_CARD_KEYS.every((key) => story[key].trim()) && !structure && (
            <p className="text-muted-foreground text-sm">
              没写的那几句，导演会自己补。
            </p>
          )}
        </div>
      )}

      {structure && (
        <section aria-label="人物和结局" className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold">人物</h2>
              {repairs > 0 && (
                <p className="text-muted-foreground mt-1 text-sm">
                  导演检查后自己改过 {repairs} 次，旧稿在“更多”的历史里。
                </p>
              )}
            </div>
            <Dialog>
              <DialogTrigger asChild>
                <button type="button" className={`${WRITING_BUTTON} min-h-11`}>
                  看全文
                </button>
              </DialogTrigger>
              <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-3xl">
                <DialogHeader>
                  <DialogTitle>{words(structure.title) || "故事"}</DialogTitle>
                  <DialogDescription>
                    {words(structure.logline) || "导演写的完整故事"}
                  </DialogDescription>
                </DialogHeader>
                <div className="space-y-6 text-base leading-8 break-words whitespace-pre-wrap">
                  {words(structure.synopsis) || skeleton?.text}
                  {words(structure.ending) && (
                    <div>
                      <h3 className="font-semibold">结局</h3>
                      {words(structure.ending)}
                    </div>
                  )}
                </div>
              </DialogContent>
            </Dialog>
          </div>
          {people.length > 0 && (
            <ul className="divide-border border-border divide-y rounded-xl border">
              {people.map((person, index) => (
                <li
                  key={index}
                  className="grid gap-1 p-4 sm:grid-cols-[7rem_minmax(0,1fr)] sm:gap-4"
                >
                  <strong>{words(person.name)}</strong>
                  <div className="space-y-1 leading-7">
                    <p>{words(person.description)}</p>
                    <p className="text-muted-foreground">
                      想要：{words(person.goal)}
                    </p>
                    <p className="text-muted-foreground">
                      变化：{words(person.arc)}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}
          {relations.length > 0 && (
            <div>
              <h2 className="text-lg font-semibold">人物关系</h2>
              <ul className="mt-2 space-y-2 leading-7">
                {relations.map(({ who, text }, index) => (
                  <li key={index}>
                    <strong>{who}</strong>：{text}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {words(structure.ending) && (
            <div>
              <h2 className="text-lg font-semibold">结局</h2>
              <p className="mt-2 line-clamp-4 leading-7">
                {words(structure.ending)}
              </p>
            </div>
          )}
          <EpisodeCards snapshot={snapshot} />
          <p className="text-muted-foreground text-sm">
            想改人物或情节，直接告诉导演。
          </p>
        </section>
      )}
    </div>
  );
}
