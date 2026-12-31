"use client";
import { useState, type FormEvent } from "react";
import { directorGuide, type GuideIntent } from "@/lib/director-guide";
import { ChevronDown, Clapperboard } from "lucide-react";
import {
  stages,
  statusLabel,
  type DirectorOperation,
  type ProductionState,
  type SceneIntent,
  type Bible,
} from "@/lib/director-production";
const button =
  "min-h-10 rounded-md border border-sky-800 bg-sky-950/40 px-3 py-1.5 text-sky-100 hover:bg-sky-900 disabled:opacity-60";
const field =
  "w-full min-w-0 rounded-md border border-zinc-700 bg-zinc-950 px-2 py-2 text-sm text-zinc-100";
const grid = "grid gap-2 sm:grid-cols-2";
const bibleFields: Record<keyof Bible, string> = {
  premise: "立意",
  characters: "人物",
  relationships: "关系",
  visual: "视觉规则",
};
const intentFields: Record<keyof Omit<SceneIntent, "scene">, string> = {
  purpose: "这场的作用",
  emotion: "情绪变化",
  visible: "必须看清的动作（每行一项）",
  question: "观众想知道什么",
  test: "如何判断拍对",
  continuity: "场末持物、服装和站位",
};
function EditableFields({
  labels,
  values,
}: {
  labels: Record<string, string>;
  values?: Record<string, string | string[] | number>;
}) {
  const [edits, setEdits] = useState<Record<string, string>>({});

  return (
    <div className={grid}>
      {Object.entries(labels).map(([name, label]) => {
        const v = values?.[name];
        return (
          <label key={name} className="space-y-1">
            {label}
            <textarea
              name={name}
              className={field}
              required
              rows={2}
              maxLength={name === "visible" ? 4800 : 600}
              value={
                edits[name] ?? (Array.isArray(v) ? v.join("\n") : (v ?? ""))
              }
              onChange={(e) => setEdits({ ...edits, [name]: e.target.value })}
            />
          </label>
        );
      })}
    </div>
  );
}
export function ProductionPanel({
  state,
  runId,
  disabled,
  refresh,
  onGuide,
  handoffAvailable,
}: {
  handoffAvailable?: boolean;
  onGuide?: (intent: GuideIntent) => void;
  state: ProductionState;
  runId: string;
  disabled: boolean;
  refresh: () => void;
}) {
  const [busy, setBusy] = useState(""),
    [message, setMessage] = useState(""),
    [error, setError] = useState("");
  const [episode, setEpisode] = useState(0),
    [scene, setScene] = useState(1),
    [editing, setEditing] = useState(""),
    [removing, setRemoving] = useState("");
  const ep =
    state.episodes.find((e) => e.episode === episode) ?? state.episodes[0];
  const card = state.intents.find(
    (c) => c.episode === ep?.episode && c.scene === String(scene)
  );
  const [awaiting, setAwaiting] = useState<{ version: string; key: string }>();
  const pending =
    busy || (awaiting?.version === state.stateVersion ? awaiting.key : "");
  const saving = !!pending || disabled || !!state.working;
  const [saved, setSaved] = useState<Record<string, number>>({});
  const memory = state.memories.find((m) => m.id === editing);
  const [draft, setDraft] = useState(""),
    [scope, setScope] = useState<"work" | "author">("work");
  const [retention, setRetention] = useState("");
  async function send(op: DirectorOperation, key: string = op.name) {
    if (pending || disabled) return;
    setBusy(key);
    setError("");
    setMessage("");
    try {
      const deleting = op.name === "forget";
      const res = await fetch("/api/creation-agent/director", {
        method: deleting ? "DELETE" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          deleting
            ? {
                runId,
                baseVersion: state.stateVersion,
                memoryId: op.id,
              }
            : {
                runId,
                baseVersion: state.stateVersion,
                operation: op,
              }
        ),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "请核对版本再试。");
        refresh();
        return;
      }
      if (op.name === "remember") {
        setDraft("");
        setEditing("");
      }
      if (op.name === "forget") setRemoving("");
      if (op.name === "retention") setRetention("");
      if (op.name === "draft_bible" || op.name === "write_scene_intent")
        setSaved((prev) => ({ ...prev, [key]: (prev[key] ?? 0) + 1 }));
      if (data.status === "queued")
        setAwaiting({ version: state.stateVersion, key });
      setMessage(data.status === "queued" ? "" : data.summary);
      refresh();
    } catch {
      setError("暂未收到保存回执。输入已保留，请刷新状态核对后重试。");
    } finally {
      setBusy("");
    }
  }
  function submitFields(
    e: FormEvent<HTMLFormElement>,
    kind: "bible" | "scene"
  ) {
    e.preventDefault();
    const data = new FormData(e.currentTarget),
      value = (k: string) => String(data.get(k) ?? "").trim();
    if (kind === "bible")
      void send({
        name: "draft_bible",
        content: {
          premise: value("premise"),
          characters: value("characters"),
          relationships: value("relationships"),
          visual: value("visual"),
        },
      });
    else if (ep)
      void send({
        name: "write_scene_intent",
        episode: ep.episode,
        content: {
          scene: String(scene),
          purpose: value("purpose"),
          emotion: value("emotion"),
          visible: value("visible")
            .split("\n")
            .map((s) => s.trim())
            .filter(Boolean),
          question: value("question"),
          test: value("test"),
          continuity: value("continuity"),
        },
      });
  }
  const cap = state.capabilities;
  const guide = directorGuide(state);
  const completed = Object.values(state.stages)
    .filter((s) => s.status === "ready")
    .map((s) => stages[s.target]);
  const waitingForScript =
    guide.action === "writing" &&
    state.episodes.some((e) => e.ready && !e.confirmed);
  return (
    <section
      id="director-next-step"
      tabIndex={-1}
      aria-label="导演制作进度"
      className="border-b border-zinc-800 bg-zinc-900/50 px-4 py-3 text-sm text-zinc-300 sm:px-6"
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <strong className="inline-flex items-center gap-1.5 text-sky-200">
          <Clapperboard size={16} />
          {state.current}
        </strong>
        {!!completed.length && (
          <span className="text-xs text-emerald-300">
            已完成 · {completed.join("、")}
          </span>
        )}
        {state.activity !== "暂无在途任务" &&
          !guide.next.includes(state.activity) && (
            <span role="status">{state.activity}</span>
          )}
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-2">
        <span className="min-w-0 flex-1 basis-48 break-words text-zinc-100">
          {guide.next}
        </span>
        {onGuide && (
          <button
            type="button"
            className={button}
            onClick={() => onGuide(guide.action)}
          >
            {guide.label}
          </button>
        )}
      </div>
      {state.notice && (
        <p className="mt-1 max-h-32 overflow-auto wrap-anywhere whitespace-pre-wrap text-zinc-200">
          {state.notice}
        </p>
      )}
      {state.working && (
        <button
          type="button"
          disabled={!!busy || disabled}
          className={button}
          onClick={() => void send({ name: "stop" })}
        >
          {pending === "stop" ? "正在停止整理…" : "停止本次整理"}
        </button>
      )}
      <details
        id="director-production-plan"
        className="group mt-1 scroll-mt-20"
      >
        <summary className="inline-flex min-h-10 cursor-pointer items-center gap-1 text-sky-300">
          制作计划与导演记忆
          <ChevronDown className="group-open:rotate-180" size={15} />
        </summary>
        <div className="space-y-3">
          <ol className={grid}>
            {Object.values(state.stages).map((s) => (
              <li key={s.target} className="border-l-2 border-zinc-700 pl-2">
                <strong className="text-zinc-100">{stages[s.target]}</strong> ·{" "}
                {statusLabel[s.status]}
                <p className="mt-1 text-xs text-zinc-400">{s.reason}</p>
              </li>
            ))}
          </ol>
          {state.affected.length > 0 && (
            <p className="text-amber-200">
              本次变动影响 {state.affected.join("、")}。其他镜头保留。
            </p>
          )}
          {state.budget.approved > 0 && (
            <p>
              最近一单 · 上限 {state.budget.approved} 积分，已扣{" "}
              {state.budget.charged}，预留 {state.budget.reserved}，剩余{" "}
              {state.budget.available}。
            </p>
          )}
          {cap && (
            <p>
              {cap.model ?? "尚未选择视频模型"}{" "}
              {cap.referenceLimit &&
                "· 最多 " + cap.referenceLimit + " 张参考图"}{" "}
              ·{" "}
              {cap.quality
                ? "审片校准 " + cap.calibrated + "/" + cap.required
                : "审片服务待升级"}{" "}
              · {cap.voice ? "可配音" : "配音服务待升级"}
              {cap.unverified?.length
                ? "。待实拍验证 " + cap.unverified.join("、")
                : ""}
            </p>
          )}
          {!state.storage ? (
            <p>导演记录尚未启用，仍可在对话和剧本页处理原任务。</p>
          ) : (
            <>
              <label className="flex flex-wrap items-center gap-2">
                协作方式
                <select
                  className={field + " max-w-52"}
                  disabled={saving}
                  value={state.mode}
                  onChange={(e) =>
                    void send({
                      name: "mode",
                      mode: e.target.value as ProductionState["mode"],
                    })
                  }
                >
                  <option value="standard">关键决定问我</option>
                  <option value="ask">每步都问我</option>
                  <option value="delegate">更多准备工作交给导演</option>
                </select>
                {pending === "mode" ? "正在保存偏好…" : "费用和定稿仍需确认"}
              </label>
              {ep && (
                <div className="space-y-2 border-t border-zinc-800 pt-3">
                  <div className="flex flex-wrap gap-2">
                    <select
                      aria-label="选择导演工作集"
                      className={field + " max-w-32"}
                      value={ep.episode}
                      disabled={saving}
                      onChange={(e) => {
                        setEpisode(Number(e.target.value));
                        setScene(1);
                      }}
                    >
                      {state.episodes.map((e) => (
                        <option value={e.episode} key={e.episode}>
                          第 {e.episode} 集
                        </option>
                      ))}
                    </select>
                    {ep.ready &&
                      !ep.confirmed &&
                      (!handoffAvailable ||
                        !waitingForScript ||
                        state.episodes.length > 1) && (
                        <button
                          type="button"
                          className={button}
                          disabled={saving}
                          aria-busy={pending === "adopt_script"}
                          onClick={() =>
                            void send({
                              name: "adopt_script",
                              episode: ep.episode,
                            })
                          }
                        >
                          {pending === "adopt_script"
                            ? "正在确认定稿…"
                            : "确认第 " + ep.episode + " 集定稿"}
                        </button>
                      )}
                    {ep.scenes > 0 && (
                      <button
                        type="button"
                        className={button}
                        disabled={saving}
                        aria-busy={
                          pending === "direct" ||
                          !!state.working?.includes("意图")
                        }
                        onClick={() =>
                          void send({ name: "direct", episode: ep.episode })
                        }
                      >
                        {pending === "direct" || state.working?.includes("意图")
                          ? "正在整理场次意图…"
                          : "整理本集意图 · 1 次文字调用"}
                      </button>
                    )}
                  </div>
                  {!ep.ready && (
                    <p>
                      定稿前请核对本版正文和终审。
                      {!ep.scenes && "请先在剧本页核对场次格式。"}
                    </p>
                  )}
                  {ep.scenes > 0 && (
                    <details>
                      <summary className="cursor-pointer py-2 text-sky-200">
                        逐场意图与连戏记录
                      </summary>
                      <select
                        aria-label="选择场次"
                        value={scene}
                        className={field + " my-2 max-w-40"}
                        onChange={(e) => setScene(Number(e.target.value))}
                      >
                        {Array.from({ length: ep.scenes }, (_, i) => (
                          <option key={i} value={i + 1}>
                            第 {i + 1} 场
                          </option>
                        ))}
                      </select>
                      <form
                        key={
                          ep.revisionId +
                          ":" +
                          scene +
                          ":" +
                          saved.write_scene_intent
                        }
                        onSubmit={(e) => submitFields(e, "scene")}
                      >
                        <EditableFields labels={intentFields} values={card} />
                        <button className={button} disabled={saving}>
                          {pending === "write_scene_intent"
                            ? "正在保存意图…"
                            : "另存本场意图"}
                        </button>
                      </form>
                    </details>
                  )}
                  <details>
                    <summary className="cursor-pointer py-2 text-sky-200">
                      按实测留存复盘
                    </summary>
                    <label>
                      每行填写秒数和留存百分比，例如 15,82
                      <textarea
                        className={field}
                        rows={3}
                        value={retention}
                        onChange={(e) => setRetention(e.target.value)}
                      />
                    </label>
                    <button
                      type="button"
                      aria-busy={
                        pending === "retention" ||
                        !!state.working?.includes("留存")
                      }
                      disabled={saving}
                      className={button}
                      onClick={() => {
                        const lines = retention
                          .trim()
                          .split("\n")
                          .map((s) => s.trim().split(/[,，\s]+/u));
                        if (
                          lines.length < 2 ||
                          lines.some(
                            (l) =>
                              l.length !== 2 ||
                              l.some((x) => !x || !Number.isFinite(Number(x)))
                          )
                        ) {
                          setError("请填写至少两行秒数与留存百分比。");
                          return;
                        }
                        void send({
                          name: "retention",
                          episode: ep.episode,
                          points: lines.map(([s, p]) => ({
                            second: Number(s),
                            percent: Number(p),
                          })),
                        });
                      }}
                    >
                      {pending === "retention" ||
                      state.working?.includes("留存")
                        ? "正在复盘留存…"
                        : "复盘本集 · 1 次文字调用"}
                    </button>
                  </details>
                </div>
              )}
              <details>
                <summary className="cursor-pointer py-2 text-sky-200">
                  作品设定
                </summary>
                <form
                  key={saved.draft_bible ?? 0}
                  onSubmit={(e) => submitFields(e, "bible")}
                >
                  <EditableFields labels={bibleFields} values={state.bible} />
                  <button className={button} disabled={saving}>
                    {pending === "draft_bible"
                      ? "正在保存设定…"
                      : "另存作品设定"}
                  </button>
                </form>
              </details>
              <div className="space-y-2 border-t border-zinc-800 pt-3">
                <h3 className="font-semibold text-zinc-100">导演记忆</h3>
                {state.experience && (
                  <div className="space-y-2">
                    <p>审片建议 · {state.experience.source}</p>
                    <p>{state.experience.content}</p>
                    <button
                      type="button"
                      disabled={saving}
                      className={button}
                      onClick={() => void send({ name: "save_experience" })}
                    >
                      {pending === "save_experience"
                        ? "正在记录审片经验…"
                        : "记住这条审片经验"}
                    </button>
                  </div>
                )}
                {state.memories.map((m) => (
                  <div className="flex flex-wrap items-center gap-2" key={m.id}>
                    <p className="min-w-0 flex-1 basis-48 wrap-anywhere">
                      {m.scope === "author"
                        ? "作者偏好"
                        : m.scope === "work"
                          ? "本作品"
                          : "审片经验"}{" "}
                      · {m.content}
                      {m.reference ? "（模型已换，仅供参考）" : ""}
                    </p>
                    {
                      <button
                        type="button"
                        className={button}
                        disabled={saving}
                        onClick={() => {
                          setEditing(m.id);
                          setDraft(m.content);
                          setScope(m.scope === "author" ? "author" : "work");
                        }}
                      >
                        修改
                      </button>
                    }
                    <button
                      type="button"
                      className={button}
                      disabled={saving}
                      onClick={() =>
                        removing === m.id
                          ? void send(
                              { name: "forget", id: m.id },
                              "forget:" + m.id
                            )
                          : setRemoving(m.id)
                      }
                    >
                      {pending === "forget:" + m.id
                        ? "正在删除…"
                        : removing === m.id
                          ? "确认删除这条记忆"
                          : "删除"}
                    </button>
                    {removing === m.id && (
                      <button
                        type="button"
                        className={button}
                        onClick={() => setRemoving("")}
                      >
                        取消删除
                      </button>
                    )}
                  </div>
                ))}
                <textarea
                  disabled={pending === "remember"}
                  className={field}
                  aria-label="记忆内容"
                  rows={2}
                  maxLength={600}
                  placeholder="写下要沿用的画面细节或创作偏好"
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                />
                <div className="flex flex-wrap gap-2">
                  <select
                    aria-label="记忆范围"
                    className={field + " max-w-48"}
                    disabled={!!editing || saving}
                    value={scope}
                    onChange={(e) => setScope(e.target.value as typeof scope)}
                  >
                    <option value="work">仅本作品</option>
                    <option value="author">我的所有作品</option>
                  </select>
                  <button
                    className={button}
                    type="button"
                    disabled={saving || !draft.trim() || (!!editing && !memory)}
                    aria-busy={pending === "remember"}
                    onClick={() =>
                      void send({
                        name: "remember",
                        content: draft,
                        scope: memory?.scope ?? scope,
                        id: memory?.id,
                      })
                    }
                  >
                    {pending === "remember"
                      ? "正在保存记忆…"
                      : editing
                        ? "保存记忆修改"
                        : "记住这条偏好"}
                  </button>
                  {editing && (
                    <button
                      type="button"
                      className={button}
                      onClick={() => {
                        setEditing("");
                        setDraft("");
                      }}
                    >
                      取消修改
                    </button>
                  )}
                </div>
              </div>
              <details className="space-y-2 border-t border-zinc-800 pt-3">
                <summary className="cursor-pointer py-2 text-sky-200">
                  多集承接与线索
                </summary>
                <p className="text-xs text-zinc-400">
                  以下内容来自当前作品的正式设定和各集场次意图。导演在后续集数中沿用这些记录，修改前会保留原版本。
                </p>
                {state.bible && (
                  <div className="space-y-1 text-xs text-zinc-300">
                    <p>
                      <strong className="text-zinc-100">人物</strong> ·{" "}
                      {state.bible.characters}
                    </p>
                    <p>
                      <strong className="text-zinc-100">关系</strong> ·{" "}
                      {state.bible.relationships}
                    </p>
                    <p>
                      <strong className="text-zinc-100">视觉规则</strong> ·{" "}
                      {state.bible.visual}
                    </p>
                  </div>
                )}
                {state.episodes.length > 0 && (
                  <ul className="space-y-1 text-xs text-zinc-300">
                    {state.episodes.map((item) => (
                      <li key={item.episode}>
                        第 {item.episode} 集 · {item.scenes} 场 ·{" "}
                        {item.confirmed
                          ? "已定稿"
                          : item.ready
                            ? "待定稿"
                            : "审核中"}
                      </li>
                    ))}
                  </ul>
                )}
                {state.intents.some((item) => item.continuity.trim()) && (
                  <ul className="space-y-1 text-xs text-zinc-300">
                    {state.intents
                      .filter((item) => item.continuity.trim())
                      .slice(0, 60)
                      .map((item) => (
                        <li key={`${item.episode}:${item.scene}`}>
                          第 {item.episode} 集 · 第 {item.scene} 场 ·{" "}
                          {item.continuity}
                        </li>
                      ))}
                  </ul>
                )}
                {!state.bible &&
                  !state.episodes.length &&
                  !state.intents.length && (
                    <p className="text-xs text-zinc-400">
                      暂无可承接的作品设定或场次线索。
                    </p>
                  )}
              </details>
            </>
          )}
          {error ? (
            <div role="alert" className="text-amber-200">
              {error}{" "}
              <button className={button} type="button" onClick={refresh}>
                刷新作品状态
              </button>
            </div>
          ) : message && !state.working && message !== state.notice ? (
            <p role="status">{message}</p>
          ) : null}
        </div>
      </details>
    </section>
  );
}
