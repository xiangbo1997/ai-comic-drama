"use client";
import {
  canUseTopicAction,
  topicActionLabel,
  topicStatus,
  type TopicAction,
  type TopicCard,
} from "@/lib/creation-research";
import { SCREENPLAY_RESEARCH_PLATFORMS } from "@/lib/screenplay/research";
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
  const evidence = card.report ?? card.evidence;
  if (!current && !evidence) return null;
  function button(action: TopicAction["action"], index?: number) {
    const data = { turnId, action, index };
    if (!current || !canUseTopicAction(card, data)) return null;
    const label = topicActionLabel(card, action, index);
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
                  failed: "未取得可核验结果",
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
                  {s.kind === "news" ? "媒体报道" : "平台链接"} · {s.title}
                </a>
              ))}
            </div>
          ))}
        </details>
      )}
      {card.report?.directions.map((d, index) => (
        <article className="border-t border-zinc-700 py-2" key={index}>
          <h5 className="mb-1 font-semibold">
            {card.selected === index
              ? "已采用"
              : index === 0
                ? "首推"
                : "方向 " + (index + 1)}
            《{d.title}》
          </h5>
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
          {button(
            card.selected === index ? "create" : "adopt",
            card.selected === index ? undefined : index
          )}
        </article>
      ))}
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
