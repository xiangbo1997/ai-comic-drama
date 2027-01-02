"use client";
import { useState } from "react";
import {
  canUseTopicAction,
  topicActionLabel,
  topicStatus,
  type TopicAction,
  type TopicCard,
} from "@/lib/creation-research";
import {
  plainTitle,
  SCREENPLAY_RESEARCH_PLATFORMS,
  type ScreenplayDirection,
} from "@/lib/screenplay/research";
export function TopicResearchCard({
  card,
  turnId,
  current,
  busy,
  disabled,
  error,
  onSubmit,
}: {
  card: TopicCard;
  turnId: string;
  current: boolean;
  busy?: TopicAction;
  disabled: boolean;
  error?: string;
  onSubmit: (message: string, action: TopicAction) => void;
}) {
  const [count, setCount] = useState(
    card.episodeCount?.toString() ?? (card.seconds ? "1" : "")
  );
  const [seconds, setSeconds] = useState(card.seconds?.toString() ?? "");
  const spec = {
    ...(!card.episodeCount && { episodeCount: Number(count) }),
    ...(!card.seconds && { seconds: Number(seconds) }),
  };
  const valid =
    Number.isInteger(Number(count)) &&
    Number(count) >= 1 &&
    Number(count) <= 20 &&
    Number.isInteger(Number(seconds)) &&
    Number(seconds) >= 10 &&
    Number(seconds) <= 600;
  const evidence = card.report ?? card.evidence;
  if (!current && !evidence) return null;
  function button(action: TopicAction["action"], index?: number) {
    const data = { turnId, action, index, ...(action === "create" && spec) };
    if (action === "create" && !valid) return null;
    if (!current || !canUseTopicAction(card, data)) return null;
    const label = topicActionLabel(card, action, index, data);
    const loading =
      busy?.turnId === turnId && busy.action === action && busy.index === index;
    return (
      <button
        type="button"
        disabled={disabled}
        aria-busy={loading}
        onClick={() => onSubmit(label, data)}
        className="mt-2 min-h-11 w-full rounded-lg border border-sky-700 bg-sky-950/40 px-3 py-2 text-sky-200 disabled:opacity-60"
      >
        {loading
          ? action === "adopt"
            ? "正在采用方向 " + (index! + 1) + "…"
            : action === "create"
              ? "正在创建写作草稿…"
              : action === "recommend"
                ? "正在重新生成建议…"
                : "正在搜索并整理选题…"
          : label}
      </button>
    );
  }
  const content = (d: ScreenplayDirection, index: number) => (
    <>
      <p>{d.premise}</p>
      <p>
        <span className="text-sky-200">开场　</span>
        {d.opening}
      </p>
      <p>
        <span className="text-sky-200">推进与兑现　</span>
        {d.progression}
      </p>
      {index !== 0 && <p>{d.rationale}</p>}
      {d.sourceIds.length ? (
        evidence?.platforms.flatMap((p) =>
          p.sources
            .filter((s) => d.sourceIds.includes(s.id))
            .map((s) => (
              <a
                key={s.id}
                className="block py-1 text-xs text-sky-200 underline"
                href={s.url}
                target="_blank"
                rel="noopener noreferrer"
              >
                {s.kind === "news" ? "参考报道" : "参考链接"} · {s.title}
              </a>
            ))
        )
      ) : (
        <p className="text-xs text-zinc-400">独立构思，无直接引用</p>
      )}
    </>
  );
  const article = (d: ScreenplayDirection, index: number) => (
    <article className="border-t border-zinc-700 py-2" key={index}>
      <h5 className="mb-1 font-semibold">
        {card.selected === index
          ? "已采用"
          : index === 0
            ? "首推"
            : "方向 " + (index + 1)}
        《{plainTitle(d.title)}》
      </h5>
      {card.selected === index ? (
        <details className="text-zinc-300">
          <summary className="cursor-pointer py-2 text-sky-200">
            查看方向内容
          </summary>
          {content(d, index)}
        </details>
      ) : (
        content(d, index)
      )}
      {current &&
        card.canCreate &&
        card.selected === index &&
        (!card.seconds || !card.episodeCount) && (
          <fieldset
            className="mt-2 space-y-1 border-t border-zinc-700 pt-2"
            disabled={disabled}
          >
            <legend className="text-sm text-sky-200">核对写作规格</legend>
            {!card.episodeCount && (
              <label className="flex items-center justify-between gap-2">
                集数（1–20）
                <input
                  type="number"
                  min="1"
                  max="20"
                  value={count}
                  onChange={(event) => setCount(event.target.value)}
                  className="min-h-11 w-20 rounded border border-zinc-600 bg-zinc-950 px-2"
                />
              </label>
            )}
            {!card.seconds && (
              <label className="flex items-center justify-between gap-2">
                每集秒数（10–600）
                <input
                  type="number"
                  min="10"
                  max="600"
                  value={seconds}
                  onChange={(event) => setSeconds(event.target.value)}
                  className="min-h-11 w-20 rounded border border-zinc-600 bg-zinc-950 px-2"
                />
              </label>
            )}
            {!valid && (
              <p role="status" className="text-xs text-amber-200">
                请按范围填写集数和单集时长，再创建写作草稿。
              </p>
            )}
          </fieldset>
        )}
      {button(
        card.selected === index ? "create" : "adopt",
        card.selected === index ? undefined : index
      )}
    </article>
  );
  const directions = card.report?.directions ?? [];
  const adopted =
    card.selected === undefined ? undefined : directions[card.selected];
  return (
    <section
      aria-label="选题搜索 Agent"
      className="my-3 min-w-0 space-y-2 rounded-xl border border-zinc-700 bg-zinc-900 p-3 text-sm leading-relaxed text-zinc-200"
    >
      <h4 className="font-semibold text-sky-200">选题搜索 Agent</h4>
      {(card.agent || card.seconds) && (
        <p className="text-xs text-zinc-300">
          {[card.agent, card.seconds && "约 " + card.seconds + " 秒"]
            .filter(Boolean)
            .join(" · ")}
        </p>
      )}
      {evidence && (
        <details className="text-xs leading-relaxed text-zinc-300">
          <summary className="cursor-pointer py-2 text-sky-200">
            查看公开来源与检索范围
          </summary>
          <p>公开关键词 · {evidence.keywords}</p>
          {evidence.retrievedAt && (
            <p>
              检索时间 ·{" "}
              {new Date(evidence.retrievedAt).toLocaleString("zh-CN")}
            </p>
          )}
          <p>{topicStatus(evidence)}</p>
          {evidence.nativeSearch && (
            <p>
              联网模型 ·{" "}
              {
                {
                  unconfigured: "未配置或未通过验证",
                  unavailable: "配置暂不可读",
                  completed: "已完成",
                  failed: "搜索请求失败，已使用公开网页搜索",
                }[evidence.nativeSearch]
              }
            </p>
          )}
          {evidence.platforms.map((p) => (
            <div key={p.platform} className="mt-2">
              <p>
                {SCREENPLAY_RESEARCH_PLATFORMS[p.platform].label}
                {p.pageSearch === "failed" && " · 网页查询失败"}
                {p.newsSearch === "failed" && " · 新闻查询失败"}
              </p>
              {p.sources.map((s) => (
                <a
                  key={s.id}
                  className="block py-1 text-sky-200 underline"
                  href={s.url}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {s.kind === "news" ? "媒体报道" : "平台链接"} · {s.title} ·
                  日期{" "}
                  {s.publishedAt
                    ? new Date(s.publishedAt).toLocaleDateString("zh-CN")
                    : evidence.retrievedAt
                      ? new Date(evidence.retrievedAt).toLocaleDateString(
                          "zh-CN"
                        )
                      : "未提供"}
                </a>
              ))}
            </div>
          ))}
        </details>
      )}
      {adopted ? (
        <>
          {article(adopted, card.selected!)}
          {directions.length > 1 && (
            <details>
              <summary className="cursor-pointer py-2 text-sky-200">
                其他 {directions.length - 1} 个方向
              </summary>
              {directions.map((d, index) =>
                index === card.selected ? null : article(d, index)
              )}
            </details>
          )}
        </>
      ) : (
        directions.map(article)
      )}
      {current && (
        <>
          <p className="text-xs text-zinc-400">
            仅向公开平台发送通用关键词。搜索和推荐可能产生模型费用，不会提交制作。
          </p>
          {error && (
            <p role="alert" className="text-amber-200">
              {error}
            </p>
          )}
          {button("recommend")}
          {button("search")}
        </>
      )}
    </section>
  );
}
