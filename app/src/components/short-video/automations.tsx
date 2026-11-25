"use client";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import Link from "next/link";
import { CalendarClock, Pause, Play, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  AutomationConfigZ,
  type AutomationConfig,
} from "@/lib/short-video/automation";
type Model = {
  id: string;
  selectedModel: string | null;
  isDefault?: boolean;
  provider: { category: string; name: string };
};
type Account = {
  id: string;
  platform: string;
  displayName: string;
  disabledAt?: string | null;
};
type Item = {
  id: string;
  slot: number;
  status: string;
  videoId: string | null;
  publicationId?: string | null;
  errorSummary: string | null;
};
type Day = {
  id: string;
  localDate: string;
  status: string;
  allocatedCredits: number;
  errorSummary: string | null;
  items: Item[];
};
type Task = {
  id: string;
  name: string;
  version: number;
  enabled: boolean;
  config: AutomationConfig;
  nextRunAt: string;
  days: Day[];
};
type Capabilities = {
  autoSubmitEnabled: boolean;
  platforms: { platform: string; publish: string }[];
};
const initial: AutomationConfig = {
  name: "每日抽象小剧场",
  timeZone: "Asia/Shanghai",
  runAt: "09:00",
  publishAt: "20:00",
  videosPerDay: 1,
  query: "搜索最近适合原创抽象短视频的动物、打工和日常新梗",
  excludeKeywords: [],
  style: "ANIMALS",
  windowDays: 3,
  dailyMaxCredits: 100,
  llmConfigId: "",
  imageConfigId: "",
  videoConfigId: null,
  ttsConfigId: null,
  searchConfigId: null,
  templateId: "",
  renderMode: "motion",
  ttsEnabled: false,
  accountId: "",
  publishMode: "REVIEW",
  allowPaidCalls: false,
};
const states: Record<string, string> = {
  SEARCHING: "正在搜索",
  PRODUCING: "正在制作",
  SCRIPTING: "正在创作脚本",
  RENDERING: "正在生成视频",
  PUBLISHING: "等待平台发布结果",
  WAITING_CONNECTION: "待接入抖音发布",
  AWAITING_REVIEW: "待人工审核与发布",
  NEEDS_ATTENTION: "需要核对",
  COMPLETED: "已完成",
  PUBLISHED: "已发布",
};
const fieldClass =
  "border-input bg-background w-full min-w-0 rounded-md border px-3 py-2 text-sm";
async function api<T>(
  path: string,
  body?: unknown,
  method = "POST"
): Promise<T> {
  const response = await fetch(
    `/api/short-videos/${path}`,
    body
      ? {
          method,
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        }
      : { cache: "no-store" }
  );
  const result = await response.json();
  if (!response.ok)
    throw new Error(result.error?.message || "请求未完成，请刷新核对任务状态");
  return result;
}
function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex min-w-0 flex-col gap-1.5 text-sm">
      <span className="font-medium">{label}</span>
      {children}
    </label>
  );
}
export function ShortVideoAutomations() {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [config, setConfig] = useState(initial);
  const [models, setModels] = useState<Model[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [templates, setTemplates] = useState<{ id: string; name: string }[]>(
    []
  );
  const [caps, setCaps] = useState<Capabilities | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [editing, setEditing] = useState<Task | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const requestId = useRef<string | null>(null);
  const sequence = useRef(0);
  const refresh = useCallback(async () => {
    const seq = ++sequence.current;
    const data = await api<{ items: Task[]; enabled: boolean }>("automations");
    if (sequence.current === seq) {
      setTasks(data.items);
      setEnabled(data.enabled);
    }
  }, []);
  useEffect(() => {
    let mounted = true;
    Promise.all([
      refresh(),
      api<{ items: Model[] }>("models"),
      api<{ items: Account[] }>("accounts?limit=100"),
      api<{ items: { id: string; name: string }[] }>("templates"),
      api<Capabilities>("capabilities"),
    ])
      .then(([, m, a, t, c]) => {
        if (!mounted) return;
        const available = m.items.filter((x) => x.selectedModel);
        const accounts = a.items.filter(
          (x) => x.platform === "DOUYIN" && !x.disabledAt
        );
        setModels(available);
        setAccounts(accounts);
        setTemplates(t.items);
        setCaps(c);
        const model = (category: string) =>
          available.find((x) => x.provider.category === category && x.isDefault)
            ?.id || available.find((x) => x.provider.category === category)?.id;
        setConfig((v) => ({
          ...v,
          llmConfigId: model("LLM") || "",
          imageConfigId: model("IMAGE") || "",
          videoConfigId: model("VIDEO") || null,
          ttsConfigId: model("TTS") || null,
          templateId: t.items[0]?.id || "",
          accountId: accounts[0]?.id || "",
        }));
      })
      .catch((e) => {
        if (mounted) setError(e.message);
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });
    const timer = setInterval(() => {
      refresh().catch((e) => {
        if (mounted) setError(e.message);
      });
    }, 10000);
    return () => {
      mounted = false;
      clearInterval(timer);
    };
  }, [refresh]);
  const change = <K extends keyof AutomationConfig>(
    key: K,
    value: AutomationConfig[K]
  ) => {
    requestId.current = null;
    setConfig((v) => ({ ...v, [key]: value }));
  };
  async function save(event: FormEvent) {
    event.preventDefault();
    setError("");
    setNotice("");
    const parsed = AutomationConfigZ.safeParse({
      ...config,
      excludeKeywords: config.excludeKeywords.filter(Boolean),
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0].message);
      return;
    }
    setBusy(true);
    try {
      requestId.current ||= crypto.randomUUID();
      await api(
        editing ? `automations/${editing.id}` : "automations",
        {
          requestId: requestId.current,
          ...(editing ? { expectedVersion: editing.version } : {}),
          config: parsed.data,
        },
        editing ? "PATCH" : "POST"
      );
      requestId.current = null;
      setEditing(null);
      await refresh();
      setNotice(
        "任务已保存并暂停。启用后会按计划运行；今天已有批次时不会重复创建。"
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "保存失败，请刷新核对");
    } finally {
      setBusy(false);
    }
  }
  async function action(task: Task, action: string) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await api(`automations/${task.id}/actions`, {
        requestId: crypto.randomUUID(),
        expectedVersion: task.version,
        action,
      });
      await refresh();
      setNotice(
        action === "run_now"
          ? "今天的任务已就绪，worker会继续处理；重复执行会读取同一批次。"
          : action === "pause"
            ? "已暂停后续步骤；已提交的请求仍会核对原结果。"
            : "已启用，每天按所设时区运行。"
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "操作未完成，请刷新核对");
      await refresh().catch(() => {});
    } finally {
      setBusy(false);
    }
  }
  const modelSelect = (
    key:
      | "llmConfigId"
      | "imageConfigId"
      | "videoConfigId"
      | "ttsConfigId"
      | "searchConfigId",
    category: string,
    label: string,
    optional = false
  ) => (
    <Field label={label}>
      <select
        className={fieldClass}
        value={config[key] || ""}
        onChange={(e) =>
          change(
            key,
            e.target.value ||
              (key === "llmConfigId" || key === "imageConfigId" ? "" : null)
          )
        }
        required={!optional}
      >
        <option value="">
          {optional ? "不使用（读取公开热点）" : "请选择"}
        </option>
        {models
          .filter((m) => m.provider.category === category)
          .map((m) => (
            <option key={m.id} value={m.id}>
              {m.provider.name} · {m.selectedModel}
            </option>
          ))}
      </select>
    </Field>
  );
  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <h2 className="flex items-center gap-2 text-xl font-semibold">
          <CalendarClock className="size-5" />
          每日任务
        </h2>
        <p className="text-muted-foreground text-sm">
          定时搜索 → 原创脚本 → 视频、配音与字幕 →
          审核或发布。每天每个任务至多一个批次。
        </p>
      </div>
      {caps &&
        !["VERIFIED", "EXPERIMENTAL"].includes(
          caps.platforms.find((p) => p.platform === "DOUYIN")?.publish || ""
        ) && (
          <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
            <strong>抖音自动发布尚未接通</strong>
            <p className="mt-1">
              可以自动制作并保留成片。选择自动发布时会停在“待接入”，完成接口接入和账号授权后才能自动提交。
            </p>
          </div>
        )}
      {caps?.platforms.some(
        (p) => p.platform === "DOUYIN" && p.publish === "EXPERIMENTAL"
      ) && (
        <p className="bg-muted rounded-lg p-3 text-sm">
          个人号浏览器通道已部署；请到发布账号扫码绑定、通过草稿验证并开启账号自动发布。平台公开投稿接口尚未接通。
        </p>
      )}
      {!loading && (!enabled || !caps?.autoSubmitEnabled) && (
        <p className="bg-muted rounded-lg p-3 text-sm">
          每日任务运行开关尚未开启，或模型自动提交已关闭。可以保存设置；启用需管理员完成迁移和运行配置。
        </p>
      )}
      {error && (
        <p
          role="alert"
          className="text-destructive rounded-lg border p-3 text-sm break-words"
        >
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="bg-muted rounded-lg p-3 text-sm">
          {notice}
        </p>
      )}
      <form
        onSubmit={save}
        className="bg-card space-y-4 rounded-xl border p-4 sm:p-6"
      >
        <h3 className="font-semibold">
          {editing ? `修改：${editing.name}` : "新建每日任务"}
        </h3>
        <fieldset
          disabled={busy || loading}
          className="grid min-w-0 gap-4 sm:grid-cols-2"
        >
          <Field label="任务名称">
            <input
              className={fieldClass}
              maxLength={80}
              required
              value={config.name}
              onChange={(e) => change("name", e.target.value)}
            />
          </Field>
          <Field label="执行时区">
            <input
              className={fieldClass}
              required
              value={config.timeZone}
              onChange={(e) => change("timeZone", e.target.value)}
            />
          </Field>
          <Field label="每天开始制作时间">
            <input
              className={fieldClass}
              type="time"
              required
              value={config.runAt}
              onChange={(e) => change("runAt", e.target.value)}
            />
          </Field>
          <Field label="每天发布时间">
            <input
              className={fieldClass}
              type="time"
              required
              value={config.publishAt}
              onChange={(e) => change("publishAt", e.target.value)}
            />
          </Field>
          <Field label="每天最多生成条数">
            <input
              className={fieldClass}
              type="number"
              min={1}
              max={5}
              required
              value={config.videosPerDay}
              onChange={(e) => change("videosPerDay", Number(e.target.value))}
            />
          </Field>
          <Field label="每天积分预算">
            <input
              className={fieldClass}
              type="number"
              min={1}
              max={100000}
              required
              value={config.dailyMaxCredits}
              onChange={(e) =>
                change("dailyMaxCredits", Number(e.target.value))
              }
            />
          </Field>
          <div className="sm:col-span-2">
            <Field label="搜索与创作方向">
              <textarea
                className={fieldClass}
                rows={3}
                maxLength={500}
                required
                value={config.query}
                onChange={(e) => change("query", e.target.value)}
              />
            </Field>
          </div>
          <Field label="排除关键词（逗号分隔）">
            <input
              className={fieldClass}
              value={config.excludeKeywords.join("，")}
              onChange={(e) =>
                change(
                  "excludeKeywords",
                  e.target.value.split(/[,，]/).map((s) => s.trim())
                )
              }
              onBlur={() =>
                change(
                  "excludeKeywords",
                  config.excludeKeywords.filter(Boolean)
                )
              }
            />
          </Field>
          <Field label="来源更新窗口（天）">
            <input
              className={fieldClass}
              type="number"
              min={1}
              max={7}
              required
              value={config.windowDays}
              onChange={(e) => change("windowDays", Number(e.target.value))}
            />
          </Field>
          <Field label="创作风格">
            <select
              className={fieldClass}
              value={config.style}
              onChange={(e) =>
                change("style", e.target.value as AutomationConfig["style"])
              }
            >
              <option value="ANIMALS">动物反差</option>
              <option value="XIANXIA">仙侠抽象</option>
              <option value="DAILY">日常打工</option>
            </select>
          </Field>
          <Field label="创作模板">
            <select
              className={fieldClass}
              required
              value={config.templateId}
              onChange={(e) => change("templateId", e.target.value)}
            >
              <option value="">请选择</option>
              {templates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </Field>
          {modelSelect(
            "searchConfigId",
            "LLM",
            "联网搜索模型（可选，需已验证）",
            true
          )}
          {modelSelect("llmConfigId", "LLM", "脚本模型")}
          <Field label="视频制作方式">
            <select
              className={fieldClass}
              value={config.renderMode}
              onChange={(e) =>
                change("renderMode", e.target.value as "motion" | "video")
              }
            >
              <option value="motion">图片动态漫</option>
              <option value="video">视频模型生成</option>
            </select>
          </Field>
          {modelSelect("imageConfigId", "IMAGE", "图片模型")}
          {config.renderMode === "video" &&
            modelSelect("videoConfigId", "VIDEO", "视频模型")}
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={config.ttsEnabled}
              onChange={(e) => change("ttsEnabled", e.target.checked)}
            />
            自动配音
          </label>
          {config.ttsEnabled && modelSelect("ttsConfigId", "TTS", "语音模型")}
          <Field label="抖音发布账号">
            <select
              className={fieldClass}
              required
              value={config.accountId}
              onChange={(e) => change("accountId", e.target.value)}
            >
              <option value="">请选择</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.displayName}
                </option>
              ))}
            </select>
          </Field>
          <Field label="发布方式">
            <select
              className={fieldClass}
              value={config.publishMode}
              onChange={(e) =>
                change("publishMode", e.target.value as "REVIEW" | "AUTO")
              }
            >
              <option value="REVIEW">生成后待我审核与发布</option>
              <option value="AUTO">自动发布（需真实授权接入）</option>
            </select>
          </Field>
          <label className="flex items-start gap-2 text-sm sm:col-span-2">
            <input
              className="mt-1"
              type="checkbox"
              checked={config.allowPaidCalls}
              onChange={(e) => change("allowPaidCalls", e.target.checked)}
            />
            <span>我同意启用后每天自动调用所选模型，供应方可能另行收费</span>
          </label>
        </fieldset>
        <p className="text-muted-foreground text-xs">
          积分预算约束本任务当天的生成计划，不等于供应方金额上限。无合适新话题不凑数；错过当天发布时刻不补发。修改设置前先暂停，新设置用于后续批次。
        </p>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={busy || loading}>
            {editing ? "保存修改" : "保存每日任务"}
          </Button>
          {editing && (
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => {
                setEditing(null);
                setConfig(initial);
                requestId.current = null;
              }}
            >
              取消修改
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            disabled={busy}
            onClick={() => refresh().catch((e) => setError(e.message))}
          >
            <RefreshCw className="size-4" />
            刷新记录
          </Button>
        </div>
        {!accounts.length && !loading && (
          <p className="text-sm">
            请先到
            <Link
              className="text-primary underline"
              href="/short-videos/accounts"
            >
              发布账号
            </Link>
            添加抖音账号，再保存任务。
          </p>
        )}
      </form>
      {loading && <p role="status">正在加载每日任务…</p>}
      {!loading && !tasks.length && (
        <p className="text-muted-foreground text-sm">
          还没有每日任务。保存后点击启用，或立即执行今天的任务。
        </p>
      )}
      {tasks.map((task) => (
        <article
          key={task.id}
          className="bg-card min-w-0 space-y-4 rounded-xl border p-4 sm:p-6"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-semibold break-words">{task.name}</h3>
            <span className="bg-muted rounded px-2 py-1 text-xs">
              {task.enabled ? "已启用" : "已暂停"}
            </span>
          </div>
          <p className="text-muted-foreground text-sm break-words">
            每天 {task.config.runAt} 制作 / {task.config.publishAt} 发布 ·{" "}
            {task.config.timeZone} · 最多 {task.config.videosPerDay} 条 ·{" "}
            {task.config.dailyMaxCredits} 积分
            <br />
            下一次：
            {new Date(task.nextRunAt).toLocaleString("zh-CN", {
              timeZone: task.config.timeZone,
            })}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={
                busy ||
                (!task.enabled &&
                  (!enabled ||
                    !caps?.autoSubmitEnabled ||
                    !task.config.allowPaidCalls))
              }
              onClick={() => action(task, task.enabled ? "pause" : "enable")}
            >
              {task.enabled ? (
                <Pause className="size-4" />
              ) : (
                <Play className="size-4" />
              )}
              {task.enabled ? "暂停" : "启用"}
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={
                busy || !task.enabled || !enabled || !caps?.autoSubmitEnabled
              }
              onClick={() => action(task, "run_now")}
            >
              立即执行今天的任务
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={busy || task.enabled}
              onClick={() => {
                setEditing(task);
                setConfig(task.config);
                requestId.current = null;
                setError("");
                window.scrollTo({ top: 0, behavior: "smooth" });
              }}
            >
              修改设置
            </Button>
          </div>
          {!task.config.allowPaidCalls && (
            <p className="text-muted-foreground text-xs">
              启用前请修改设置并确认模型费用授权。
            </p>
          )}
          <details open={task.days.length > 0}>
            <summary className="cursor-pointer text-sm font-medium">
              最近运行记录（最多14天）
            </summary>
            <div className="mt-3 space-y-3">
              {task.days.map((day) => (
                <div
                  key={day.id}
                  className="bg-muted/40 space-y-2 rounded-lg p-3 text-sm"
                >
                  <p>
                    {day.localDate} · {states[day.status] || day.status}
                  </p>
                  <p className="text-muted-foreground text-xs">
                    预算已分配 {day.allocatedCredits} 积分
                  </p>
                  {day.errorSummary && (
                    <p className="text-destructive break-words">
                      {day.errorSummary}
                    </p>
                  )}
                  {day.items.map((item) => (
                    <div key={item.id} className="space-y-1 border-t pt-2">
                      <p>
                        第 {item.slot + 1} 条 ·{" "}
                        {states[item.status] || item.status}
                      </p>
                      {item.errorSummary && (
                        <p className="text-xs break-words">
                          {item.errorSummary}
                        </p>
                      )}
                      {item.videoId && (
                        <Link
                          className="text-primary text-xs underline"
                          href={`/short-videos/${item.videoId}`}
                        >
                          打开作品 {item.slot + 1}
                        </Link>
                      )}
                      {item.publicationId && (
                        <Link
                          className="text-primary ml-3 text-xs underline"
                          href="/short-videos/publications"
                        >
                          打开发布中心
                        </Link>
                      )}
                    </div>
                  ))}
                </div>
              ))}
              {!task.days.length && (
                <p className="text-muted-foreground text-xs">尚未运行。</p>
              )}
            </div>
          </details>
        </article>
      ))}
    </div>
  );
}
