"use client";

import { Fragment, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Search } from "lucide-react";
import type {
  WritingSnapshot,
  WritingAuthorSnapshot,
  WritingSettings,
} from "@/lib/screenplay/types";
import {
  defaultWritingSettings,
  WritingSpecificationZ,
} from "@/lib/screenplay/contracts";
import { writingTagSelectionError } from "@/lib/screenplay/tags";
import {
  screenplayDirectionBrief,
  type ScreenplayDirection,
} from "@/lib/screenplay/research";
import {
  applyStoryCard,
  emptyStoryCard,
  STORY_CARD_FIELDS,
  STORY_CARD_KEYS,
  wordsForSeconds,
  type StoryCard,
  type StoryCardTask,
} from "@/lib/screenplay/story-card";
import { StoryCardFields } from "./StoryCardFields";
import { WritingResearch } from "./WritingResearch";
import { VISUAL_STYLES } from "@/lib/screenplay/visual-styles";
import { WritingSettingsForm } from "./WritingSettingsForm";
import { WritingAuthors } from "./WritingAuthors";
import { WritingActionButton } from "./WritingActionButton";
import {
  writingRequest,
  writingUrl,
  WRITING_BUTTON,
  WRITING_PRIMARY,
  WRITING_INPUT,
} from "./writing-api";
import { readWritingDraft, storeWritingDraft } from "./writing-draft-storage";

const cardsApi = "/api/screenplays/story-cards";
const subscribeToHydration = () => () => {};
const browserReady = () => true;
const serverReady = () => false;
const episodeLimits = WritingSpecificationZ.options[0].shape;
const examples = [
  "爸爸临终前要改房本，三个孩子抢着照顾他",
  "女儿回老家卖房，发现母亲每天还在等一个不会来的人",
];

/** 正在进行的故事卡。刷新后接着等同一个任务，不重新调用模型。 */
type CardDraft = {
  operationId?: string;
  card?: StoryCard;
  seen: string[];
};

function readCardDraft(key: string): CardDraft {
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) ?? "null");
    if (saved && Array.isArray(saved.seen)) return saved;
  } catch {
    // 会话存储不可用时，从头填写。
  }
  return { seen: [] };
}

export function NewWritingWorkspace({ accountId }: { accountId: string }) {
  const ready = useSyncExternalStore(
    subscribeToHydration,
    browserReady,
    serverReady
  );
  if (!ready)
    return (
      <p role="status" className="px-4 py-6">
        正在恢复草稿…
      </p>
    );
  return <NewWritingForm accountId={accountId} />;
}

function newSettings(): WritingSettings {
  return {
    ...defaultWritingSettings(),
    specification: {
      medium: "short_drama",
      episodeCount: 1,
      targetEpisodeSeconds: 120,
    },
    requirementsFormat: 2,
    wordsPerUnit: wordsForSeconds(120),
    style: "realistic",
    technique: "motion_comic",
    primaryConflictTag: null,
  };
}

function NewWritingForm({ accountId }: { accountId: string }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const draftKey = `screenplay:new:${accountId}`;
  const cardKey = `${draftKey}:card`;
  const [draft, setDraft] = useState(
    () =>
      readWritingDraft(draftKey) ?? {
        title: "",
        settings: newSettings(),
        operationId: "",
      }
  );
  const [cardDraft, setCardDraft] = useState(() => readCardDraft(cardKey));
  const { settings } = draft;
  const spec = settings.specification;
  const idea = settings.requirements;
  const [error, setError] = useState("");
  const [asking, setAsking] = useState(false);
  const [starting, setStarting] = useState(false);
  const [researching, setResearching] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [productionOpen, setProductionOpen] = useState(false);
  const [showAuthors, setShowAuthors] = useState(false);
  const submitting = useRef(false);
  const tagError = writingTagSelectionError(
    settings.tags,
    settings.primaryConflictTag || undefined
  );
  const authors = useQuery({
    queryKey: ["writing-authors"],
    queryFn: () =>
      writingRequest<WritingAuthorSnapshot[]>("/api/writing-authors"),
    retry: false,
  });
  // 和“更多要求”里的模型选择共用一份缓存。
  const models = useQuery({
    queryKey: ["ai-configs"],
    queryFn: () =>
      writingRequest<{
        configs?: {
          provider: { category: string };
          isEnabled?: boolean;
          testStatus: string | null;
        }[];
      }>("/api/ai-models/configs"),
    staleTime: 30000,
  });
  const noModel =
    models.isSuccess &&
    !models.data.configs?.some(
      (config) =>
        config.provider.category === "LLM" &&
        config.isEnabled !== false &&
        config.testStatus === "SUCCESS"
    );

  const { operationId, card, seen } = cardDraft;
  const taskKey = (id?: string) => ["story-cards", id];
  const task = useQuery({
    queryKey: taskKey(operationId),
    queryFn: ({ signal }) =>
      writingRequest<StoryCardTask>(
        `${cardsApi}?operationId=${encodeURIComponent(operationId ?? "")}`,
        undefined,
        "GET",
        signal
      ),
    enabled: !!operationId && !card && !asking,
    retry: false,
    refetchOnWindowFocus: false,
    refetchInterval: (query) =>
      query.state.data?.status === "processing" || query.state.error
        ? 2000
        : false,
  });
  const writing =
    asking || (!!operationId && !card && task.data?.status === "processing");
  const result =
    !card && task.data?.status === "completed" ? task.data.result : undefined;
  const failed =
    task.data?.status === "failed" ? task.data.error : task.error?.message;

  function change(next: typeof draft) {
    setDraft(next);
    storeWritingDraft(draftKey, next);
  }
  const changeSettings = (value: WritingSettings) =>
    change({ ...draft, settings: value, operationId: "" });
  function changeCard(next: CardDraft) {
    setCardDraft(next);
    try {
      sessionStorage.setItem(cardKey, JSON.stringify(next));
    } catch {
      // 会话存储不可用时，当前页面继续保留内容。
    }
  }
  const editCard = (next: StoryCard) => {
    changeCard({ ...cardDraft, card: next });
    // 改过的卡是新的一份，旧的创建凭证不能再用。
    if (draft.operationId) change({ ...draft, operationId: "" });
  };

  async function askDirector(more = false) {
    if (submitting.current || !idea.trim()) return;
    submitting.current = true;
    setAsking(true);
    setError("");
    const id = crypto.randomUUID();
    const nextSeen = more
      ? [
          ...seen,
          ...(result?.cards ?? []).map((item) =>
            `${item.title}：${item.protagonist}`.slice(0, 200)
          ),
        ].slice(-30)
      : [];
    try {
      const started = await writingRequest<StoryCardTask>(cardsApi, {
        operationId: id,
        idea,
        extra: settings.mustKeep,
        episodeCount: spec.medium === "short_drama" ? spec.episodeCount : 1,
        seconds:
          spec.medium === "short_drama"
            ? spec.targetEpisodeSeconds
            : spec.medium === "film"
              ? Math.min(7200, spec.targetRuntimeSeconds)
              : spec.targetSeconds,
        configId: settings.configId,
        modelId: settings.modelId,
        seen: nextSeen,
        writingAgentId: settings.writingAgentId,
      });
      queryClient.setQueryData(taskKey(id), started);
      changeCard({ operationId: id, seen: nextSeen });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "没有发出去，请重试");
    } finally {
      submitting.current = false;
      setAsking(false);
    }
  }

  function adoptTopic(direction: ScreenplayDirection) {
    const text = [idea.trim(), screenplayDirectionBrief(direction)]
      .filter(Boolean)
      .join("\n\n");
    if (text.length > 20000) {
      setError("故事太长了，请先删短一些再用这个选题。");
      return false;
    }
    change({
      ...draft,
      title: draft.title.trim() ? draft.title : direction.title,
      settings: { ...settings, requirements: text },
      operationId: "",
    });
    setResearching(false);
    return true;
  }

  async function start() {
    if (starting || !card || !filled || tagError) return;
    const next = {
      title: card.title.trim() || "未命名剧本",
      settings: {
        ...applyStoryCard(settings, idea, card),
        primaryConflictTag: settings.primaryConflictTag || undefined,
      },
      operationId: draft.operationId || crypto.randomUUID(),
    };
    change({ ...draft, operationId: next.operationId });
    setStarting(true);
    setError("");
    try {
      const created = await writingRequest<WritingSnapshot>(
        "/api/screenplays",
        next
      );
      const story = created.artifacts.find(({ kind }) => kind === "idea");
      if (story)
        // 作品已经建好。没能开始写时，写作页会说明原因并给出同一个按钮。
        await writingRequest(`${writingUrl(created.id)}/start`, {
          expectedVersion: created.version,
          revisionId: story.revisionId,
        }).catch(() => null);
      storeWritingDraft(draftKey, null);
      try {
        sessionStorage.removeItem(cardKey);
        sessionStorage.removeItem(`${draftKey}:research`);
      } catch {
        // 会话存储不可用时直接打开作品。
      }
      void queryClient.invalidateQueries({ queryKey: ["screenplays"] });
      router.replace(`/screenplays/${created.id}?stage=script`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "没有建成，请重试");
      setStarting(false);
    }
  }

  const filled = !!card && STORY_CARD_KEYS.every((key) => card[key].trim());
  const back = () => changeCard({ seen: [] });
  const problem = (message: string) => (
    <p role="alert" className="text-destructive text-sm">
      {message}
    </p>
  );

  return (
    <main className="mx-auto max-w-3xl space-y-6 px-4 py-6 sm:px-6">
      <Link
        href="/screenplays"
        className="text-muted-foreground inline-flex min-h-11 items-center text-sm hover:underline"
      >
        返回剧本列表
      </Link>

      {card ? (
        <section aria-label="故事卡" className="space-y-5">
          <h1 className="text-2xl font-semibold">看看故事对不对</h1>
          <p className="text-muted-foreground">哪句不对，直接点那句改。</p>
          <div className="border-border bg-card rounded-2xl border p-4 sm:p-6">
            <input
              aria-label="书名"
              value={card.title}
              maxLength={60}
              disabled={starting}
              placeholder="给故事起个名字"
              onChange={(event) =>
                editCard({ ...card, title: event.target.value })
              }
              className="hover:border-border focus:border-border focus:ring-primary w-full rounded-lg border border-transparent bg-transparent px-3 py-2 text-xl font-semibold focus:ring-2 focus:outline-none"
            />
            <StoryCardFields
              value={card}
              disabled={starting}
              onChange={(field, text) => editCard({ ...card, [field]: text })}
            />
          </div>
          {error && problem(error)}
          {tagError && problem(`${tagError}。请返回，在“更多要求”里调整。`)}
          <div className="flex flex-wrap items-center gap-3">
            <WritingActionButton
              className={`${WRITING_PRIMARY} min-h-11 px-6`}
              pending={starting}
              pendingLabel="正在开始…"
              disabled={!filled || !!tagError}
              onClick={() => void start()}
            >
              开始写剧本
            </WritingActionButton>
            <button
              type="button"
              className={`${WRITING_BUTTON} min-h-11`}
              disabled={starting}
              onClick={back}
            >
              返回改故事
            </button>
            <p className="text-muted-foreground text-sm">
              {filled
                ? "写作在后台进行，可以关掉页面。"
                : "四句都写上才能开始。"}
            </p>
          </div>
        </section>
      ) : result ? (
        <section
          aria-label={result.kind === "card" ? "导演的故事卡" : "三个故事方向"}
          className="space-y-5"
        >
          <h1 className="text-2xl font-semibold">
            {result.kind === "card" ? "导演写好了故事卡" : "选一个你想写的故事"}
          </h1>
          <ul className="space-y-4">
            {result.cards.map((item, index) => (
              <li
                key={index}
                className="border-border bg-card space-y-3 rounded-2xl border p-5"
              >
                <h2 className="text-lg font-semibold">{item.title}</h2>
                <dl className="grid gap-x-4 gap-y-2 leading-7 sm:grid-cols-[6rem_minmax(0,1fr)]">
                  {STORY_CARD_KEYS.map((key) => (
                    <Fragment key={key}>
                      <dt className="text-primary text-sm font-medium sm:pt-0.5">
                        {STORY_CARD_FIELDS[key].label}
                      </dt>
                      <dd>{item[key]}</dd>
                    </Fragment>
                  ))}
                </dl>
                <button
                  type="button"
                  className={`${result.kind === "card" ? WRITING_PRIMARY : WRITING_BUTTON} min-h-11`}
                  onClick={() => changeCard({ ...cardDraft, card: item })}
                >
                  就写《{item.title}》
                </button>
              </li>
            ))}
          </ul>
          {error && problem(error)}
          <div className="flex flex-wrap gap-3">
            <WritingActionButton
              className={`${WRITING_BUTTON} min-h-11`}
              pending={asking}
              pendingLabel="导演正在想…"
              onClick={() => void askDirector(true)}
            >
              {result.kind === "card" ? "换几个方向" : "都不行，换一批"}
            </WritingActionButton>
            <button
              type="button"
              className={`${WRITING_BUTTON} min-h-11`}
              disabled={asking}
              onClick={back}
            >
              返回改故事
            </button>
          </div>
        </section>
      ) : (
        <section aria-label="说故事" className="space-y-6">
          <h1 className="text-2xl font-semibold">你想讲个什么故事？</h1>
          <div className="space-y-3">
            <label className="block font-medium">
              你的故事
              <textarea
                value={idea}
                maxLength={20000}
                disabled={writing}
                placeholder={`一句话就行，例如：${examples[0]}。`}
                onChange={(event) =>
                  changeSettings({
                    ...settings,
                    requirements: event.target.value,
                  })
                }
                className={`${WRITING_INPUT} mt-2 min-h-36 p-4 text-base leading-7`}
              />
            </label>
            {!idea.trim() && (
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="text-muted-foreground">没想好？试试</span>
                {examples.map((example) => (
                  <button
                    key={example}
                    type="button"
                    className={`${WRITING_BUTTON} min-h-11 text-left`}
                    onClick={() =>
                      changeSettings({ ...settings, requirements: example })
                    }
                  >
                    {example}
                  </button>
                ))}
              </div>
            )}
          </div>
          <label className="block font-medium">
            有什么一定要或不要的？
            <span className="text-muted-foreground ml-2 text-sm font-normal">
              可以不填
            </span>
            <textarea
              value={settings.mustKeep}
              maxLength={5000}
              rows={2}
              disabled={writing}
              placeholder="例如：结局要团圆，不要打骂孩子。"
              onChange={(event) =>
                changeSettings({ ...settings, mustKeep: event.target.value })
              }
              className={`${WRITING_INPUT} mt-2 p-4 text-base leading-7`}
            />
          </label>
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            {spec.medium === "short_drama" && (
              <>
                <QuickNumber
                  label="集数"
                  value={spec.episodeCount}
                  min={episodeLimits.episodeCount.minValue!}
                  max={episodeLimits.episodeCount.maxValue!}
                  disabled={writing}
                  onChange={(episodeCount) =>
                    changeSettings({
                      ...settings,
                      specification: { ...spec, episodeCount },
                    })
                  }
                />
                <QuickNumber
                  label="每集多少秒"
                  value={spec.targetEpisodeSeconds}
                  min={episodeLimits.targetEpisodeSeconds.minValue!}
                  max={episodeLimits.targetEpisodeSeconds.maxValue!}
                  disabled={writing}
                  onChange={(targetEpisodeSeconds) =>
                    changeSettings({
                      ...settings,
                      wordsPerUnit: wordsForSeconds(targetEpisodeSeconds),
                      specification: {
                        ...spec,
                        targetEpisodeSeconds,
                        secondsRange: undefined,
                      },
                    })
                  }
                />
              </>
            )}
            <label className="block text-sm">
              画风
              <select
                className={`${WRITING_INPUT} mt-2 min-h-11`}
                value={settings.style}
                disabled={writing}
                onChange={(event) =>
                  changeSettings({ ...settings, style: event.target.value })
                }
              >
                {VISUAL_STYLES.map(({ value, label }) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-sm">
              画面
              <select
                className={`${WRITING_INPUT} mt-2 min-h-11`}
                value={settings.aspectRatio}
                disabled={writing}
                onChange={(event) =>
                  changeSettings({
                    ...settings,
                    aspectRatio: event.target
                      .value as WritingSettings["aspectRatio"],
                  })
                }
              >
                <option value="9:16">竖屏 9:16</option>
                <option value="16:9">横屏 16:9</option>
                <option value="1:1">方形 1:1</option>
              </select>
            </label>
          </div>

          {(error || failed) && !writing && (
            <div className="space-y-2">
              {problem(error || failed!)}
              {failed && (
                <button
                  type="button"
                  className="text-sm underline"
                  onClick={() =>
                    changeCard({ seen: [], card: emptyStoryCard(draft.title) })
                  }
                >
                  我自己写故事卡
                </button>
              )}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-3">
            {noModel ? (
              <Link
                href="/settings/ai-models"
                className={`${WRITING_PRIMARY} inline-flex min-h-11 items-center px-6`}
              >
                先接入文字模型
              </Link>
            ) : (
              <button
                type="button"
                className={`${WRITING_PRIMARY} inline-flex min-h-11 items-center gap-2 px-6`}
                disabled={!idea.trim() || writing}
                aria-busy={writing}
                onClick={() => void askDirector()}
              >
                {writing && (
                  <Loader2 size={16} className="animate-spin" aria-hidden />
                )}
                {writing ? "导演正在写故事卡…" : "让导演写故事卡"}
              </button>
            )}
            <button
              type="button"
              className={`${WRITING_BUTTON} inline-flex min-h-11 items-center gap-2`}
              aria-expanded={researching}
              disabled={writing}
              onClick={() => setResearching(!researching)}
            >
              <Search size={16} aria-hidden />
              帮我找选题
            </button>
            <p className="text-muted-foreground w-full text-sm" role="status">
              {noModel
                ? "剧本用你自己的文字模型写。接好后回到这里，写的内容还在。"
                : writing
                  ? "一般不到一分钟，可以先离开，回来接着看。"
                  : "导演会写清主角、目标、阻碍和结局，你看过再开始。"}
            </p>
          </div>
          {researching && (
            <WritingResearch
              storageKey={`${draftKey}:research`}
              settings={settings}
              disabled={writing}
              onAdopt={adoptTopic}
            />
          )}

          <details
            className="border-border rounded-xl border"
            open={moreOpen}
            onToggle={(event) => setMoreOpen(event.currentTarget.open)}
          >
            <summary className="min-h-11 cursor-pointer px-4 py-3">
              更多要求
              <span className="text-muted-foreground ml-2 text-sm">
                不填也能写，导演会自己判断
              </span>
            </summary>
            <div className="p-4 pt-0">
              <WritingSettingsForm
                quickStart
                titleField={null}
                productionOpen={productionOpen}
                onProductionToggle={setProductionOpen}
                autoSelectModel
                value={settings}
                onChange={changeSettings}
                authors={authors.data ?? []}
                onManageAuthors={() => setShowAuthors(true)}
                disabled={writing}
              />
              {authors.error &&
                problem(`作者库读取失败：${authors.error.message}`)}
            </div>
          </details>
          {tagError && problem(`${tagError}。请在“更多要求”的题材标签里调整。`)}
        </section>
      )}

      {showAuthors && (
        <WritingAuthors
          authors={authors.data ?? []}
          onClose={() => setShowAuthors(false)}
          onRefresh={() => authors.refetch()}
        />
      )}
    </main>
  );
}

/** 输入过程中允许暂时清空，离开时回到允许的范围。 */
function QuickNumber({
  label,
  value,
  min,
  max,
  disabled,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  disabled: boolean;
  onChange: (value: number) => void;
}) {
  const [typing, setTyping] = useState<string | null>(null);
  return (
    <label className="block text-sm">
      {label}
      <input
        className={`${WRITING_INPUT} mt-2 min-h-11`}
        type="number"
        min={min}
        max={max}
        value={typing ?? value}
        disabled={disabled}
        onChange={(event) => {
          setTyping(event.target.value);
          const next = Number(event.target.value);
          if (Number.isInteger(next) && next >= min && next <= max)
            onChange(next);
        }}
        onBlur={() => {
          if (typing !== null && typing !== "")
            onChange(
              Math.min(max, Math.max(min, Math.round(Number(typing)) || min))
            );
          setTyping(null);
        }}
      />
    </label>
  );
}
