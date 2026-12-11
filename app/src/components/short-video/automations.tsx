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
  SCIENCE_CATEGORIES,
  PLATFORM_LABELS,
  type AutomationConfig,
} from "@/lib/short-video/automation";
import type { SkillItem } from "@/lib/short-video/skills";
type Account = {
  id: string;
  platform: keyof typeof PLATFORM_LABELS;
  displayName: string;
  disabledAt?: string | null;
};
type Model = {
  id: string;
  selectedModel: string | null;
  isDefault?: boolean;
  provider: { category: string; name: string };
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
  name: "生活物理科普定时任务",
  contentType: "LIFE_PHYSICS",
  scienceCategory: "ALL",
  sourcePlatforms: ["XIAOHONGSHU"],
  scienceSkills: [],
  targetPlatform: "XIAOHONGSHU",
  deliveryMode: "PACKAGE",
  timeZone: "Asia/Shanghai",
  runAt: "09:00",
  publishAt: "20:00",
  videosPerDay: 3,
  query:
    "研究小红书近期生活物理科普视频，比较可见互动与受众问题，查证原理后原创动画讲解",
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
  accountId: null,
  publishMode: "PACKAGE",
  allowPaidCalls: false,
};
const states: Record<string, string> = {
  PACKAGE_READY: "发布包已就绪，待下载",
  AWAITING_SCHEDULE: "已审核，待设置发布时间",
  SCHEDULED: "已排期，等待发布",
  AWAITING_MANUAL: "已到发布时间，待人工上传",
  PUBLICATION_CANCELLED: "发布已取消，素材保留",
  SEARCHING: "正在搜索",
  PRODUCING: "正在制作",
  SCRIPTING: "正在创作脚本",
  RENDERING: "正在生成视频",
  PUBLISHING: "等待平台发布结果",
  WAITING_CONNECTION: "目标平台发布通道待接入",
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
export function ShortVideoAutomations({
  legacy = false,
}: {
  legacy?: boolean;
}) {
  const [legacyEditing, setLegacyEditing] = useState(legacy);
  const [legacyVersion, setLegacyVersion] = useState("");
  const [tasks, setTasks] = useState<Task[]>([]);
  const [config, setConfig] = useState(initial);
  const [models, setModels] = useState<Model[]>([]);
  const [templates, setTemplates] = useState<{ id: string; name: string }[]>(
    []
  );
  const [skills, setSkills] = useState<SkillItem[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [pending, setPending] = useState("");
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
      setTasks(data.items || []);
      setEnabled(data.enabled);
    }
  }, []);
  useEffect(() => {
    let mounted = true;
    Promise.all([
      refresh(),
      api<{ items: Model[] }>("models"),
      api<{ items: { id: string; name: string }[] }>("templates"),
      api<Capabilities>("capabilities"),
      api<{ items: SkillItem[] }>("skills"),
      api<{ items: Account[] }>("accounts"),
      legacy
        ? api<{ config: AutomationConfig; version: string }>(
            "science-daily/settings"
          )
        : Promise.resolve(null),
    ])
      .then(([, m, t, c, sk, ac, existing]) => {
        if (!mounted) return;
        const available = (m.items || []).filter((x) => x.selectedModel);
        setModels(available);
        setTemplates(t.items || []);
        setCaps(c);
        setSkills(sk.items || []);
        setAccounts(ac.items || []);
        const model = (category: string) =>
          available.find((x) => x.provider.category === category && x.isDefault)
            ?.id || available.find((x) => x.provider.category === category)?.id;
        if (existing) {
          setLegacyVersion(existing.version);
          setConfig(AutomationConfigZ.parse(existing.config));
          return;
        }
        setConfig((v) => ({
          ...v,
          llmConfigId: model("LLM") || "",
          imageConfigId: model("IMAGE") || "",
          videoConfigId: model("VIDEO") || null,
          ttsConfigId: model("TTS") || null,
          templateId: t.items?.[0]?.id || "",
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
  }, [refresh, legacy]);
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
    setPending("save");
    try {
      if (legacyEditing) {
        const saved = await api<{ version: string }>(
          "science-daily/settings",
          { expectedVersion: legacyVersion, config: parsed.data },
          "PATCH"
        );
        setLegacyVersion(saved.version);
        setNotice(
          "科普定时任务1设置已保存，下次批次生效；今天已有的稿件与审核回执保留。"
        );
        return;
      }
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
      setPending("");
    }
  }
  async function action(task: Task, action: string) {
    setBusy(true);
    setPending(`${task.id}:${action}`);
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
      setPending("");
    }
  }
  const science = config.contentType === "LIFE_PHYSICS";
  const selectedCapability = caps?.platforms.find(
    (p) => p.platform === config.targetPlatform
  );
  const autoAvailable = ["VERIFIED", "EXPERIMENTAL"].includes(
    selectedCapability?.publish || ""
  );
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
          {legacyEditing ? "现有科普日更设置" : "每日任务"}
        </h2>
        <p className="text-muted-foreground text-sm">
          选题研究 → 大模型分析与原创稿件 → 动画、配音和字幕 → 成片复核 →
          发布。每天每个任务至多一个批次。
        </p>
      </div>
      <p className="bg-muted rounded-lg p-3 text-sm">
        生活物理使用专用原理动画，先查科学来源，再审稿、制作和复核实际成片。平台热度仅按实际取得的样本比较；未取得的数据保留待核查。
      </p>
      {!legacyEditing && !loading && (!enabled || !caps?.autoSubmitEnabled) && (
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
          {legacyEditing
            ? "修改：生活物理科普定时任务1"
            : editing
              ? `修改：${editing.name}`
              : "新建每日任务"}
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
          <Field label="要做的视频种类">
            <select
              className={fieldClass}
              value={config.contentType}
              disabled={legacyEditing}
              onChange={(e) => {
                const contentType = e.target
                  .value as AutomationConfig["contentType"];
                requestId.current = null;
                setConfig((v) => ({
                  ...v,
                  contentType,
                  scienceSkills: [],
                  videosPerDay: contentType === "LIFE_PHYSICS" ? 3 : 1,
                  query:
                    contentType === "LIFE_PHYSICS"
                      ? initial.query
                      : "搜索最近适合原创抽象短视频的动物、打工和日常新梗",
                  sourcePlatforms:
                    contentType === "LIFE_PHYSICS"
                      ? ["XIAOHONGSHU"]
                      : ["DOUYIN"],
                }));
              }}
            >
              <option value="LIFE_PHYSICS">生活物理科普</option>
              <option value="ABSTRACT">抽象搞笑短剧</option>
            </select>
          </Field>
          {science && (
            <Field label="生活物理种类">
              <select
                className={fieldClass}
                value={config.scienceCategory}
                onChange={(e) =>
                  change(
                    "scienceCategory",
                    e.target.value as AutomationConfig["scienceCategory"]
                  )
                }
              >
                {Object.entries(SCIENCE_CATEGORIES).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </Field>
          )}
          <Field label="选题来源平台">
            <select
              className={fieldClass}
              value={
                config.sourcePlatforms.length === 3
                  ? "ALL"
                  : config.sourcePlatforms[0]
              }
              onChange={(e) =>
                change(
                  "sourcePlatforms",
                  e.target.value === "ALL"
                    ? ["XIAOHONGSHU", "DOUYIN", "KUAISHOU"]
                    : [
                        e.target
                          .value as AutomationConfig["sourcePlatforms"][number],
                      ]
                )
              }
            >
              {Object.entries(PLATFORM_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
              <option value="ALL">三个平台交叉研究</option>
            </select>
          </Field>
          <Field label="执行时区">
            <input
              className={fieldClass}
              required
              value={config.timeZone}
              disabled={legacyEditing}
              onChange={(e) => change("timeZone", e.target.value)}
            />
          </Field>
          <Field label="每天开始制作时间">
            <input
              className={fieldClass}
              type="time"
              required
              value={config.runAt}
              disabled={legacyEditing}
              onChange={(e) => change("runAt", e.target.value)}
            />
          </Field>
          <Field label="每天最多生成条数">
            <input
              className={fieldClass}
              type="number"
              min={1}
              max={science ? 3 : 5}
              disabled={science}
              required
              value={config.videosPerDay}
              onChange={(e) => change("videosPerDay", Number(e.target.value))}
            />
          </Field>
          {!science && (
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
          )}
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
          {!science && (
            <>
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
            </>
          )}
          {!science &&
            modelSelect(
              "searchConfigId",
              "LLM",
              "联网搜索模型（可选，需已验证）",
              true
            )}
          {modelSelect("llmConfigId", "LLM", "脚本模型")}
          {!science && (
            <>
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
              {config.ttsEnabled &&
                modelSelect("ttsConfigId", "TTS", "语音模型")}
            </>
          )}
          {science && (
            <div className="space-y-2 text-sm sm:col-span-2">
              <p>
                每批审核3个不同问题，质量不足时不凑数。使用专用物理图解与云健普通话配音。
              </p>
              <Field label="动画 Skill（可选）">
                <select
                  className={fieldClass}
                  value={config.scienceSkills[0]?.id || ""}
                  onChange={(e) => {
                    const skill = skills.find((s) => s.id === e.target.value);
                    change(
                      "scienceSkills",
                      skill ? [{ id: skill.id, version: skill.version }] : []
                    );
                  }}
                >
                  <option value="">按科学机制匹配已有图解</option>
                  {skills
                    .filter((s) => s.enabled)
                    .map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  {config.scienceSkills[0] &&
                    !skills.some(
                      (s) => s.enabled && s.id === config.scienceSkills[0].id
                    ) && (
                      <option value={config.scienceSkills[0].id}>
                        原 Skill 已停用，请重新选择
                      </option>
                    )}
                </select>
              </Field>
              <p className="text-muted-foreground text-xs">
                Skill提供表达指导，实际机制仍须图解能力审核。
                <Link href="/short-videos/skills" className="underline">
                  管理和预览动画 Skill
                </Link>
              </p>
            </div>
          )}
          <Field label="发布到哪个平台">
            <select
              className={fieldClass}
              value={config.targetPlatform}
              onChange={(e) => {
                change(
                  "targetPlatform",
                  e.target.value as AutomationConfig["targetPlatform"]
                );
                change("accountId", null);
              }}
            >
              {Object.entries(PLATFORM_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="生成后的发布方式">
            <select
              className={fieldClass}
              value={config.deliveryMode}
              onChange={(e) =>
                change(
                  "deliveryMode",
                  e.target.value as AutomationConfig["deliveryMode"]
                )
              }
            >
              <option value="PACKAGE">下载发布包，自行发布</option>
              <option value="REVIEW">创建发布草稿，审核后人工发布</option>
              <option value="AUTO">审核后定时自动发布</option>
            </select>
          </Field>
          {config.deliveryMode !== "PACKAGE" && (
            <Field label="发布账号">
              <select
                className={fieldClass}
                required
                value={config.accountId || ""}
                onChange={(e) => change("accountId", e.target.value || null)}
              >
                <option value="">请选择目标平台账号</option>
                {accounts
                  .filter(
                    (a) => a.platform === config.targetPlatform && !a.disabledAt
                  )
                  .map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.displayName}
                    </option>
                  ))}
              </select>
            </Field>
          )}
          {config.deliveryMode !== "PACKAGE" && (
            <p className="text-muted-foreground text-sm sm:col-span-2">
              {config.deliveryMode === "AUTO" && !autoAvailable
                ? `${PLATFORM_LABELS[config.targetPlatform]}自动发布通道尚未接入或核验。请先连接账号，或选择下载发布包。`
                : "成片完成后进入发布中心，核对实际声音、连续动画、字幕和封面；审核当前版本后设置发布时间。自动通道使用成片首帧作平台封面。"}
              <Link href="/short-videos/accounts" className="ml-2 underline">
                连接发布账号
              </Link>
            </p>
          )}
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
          {science
            ? "科普任务直接调用所选文本模型，并记录每笔请求；正常批次最多7笔研究/写稿/审稿请求及3笔成片复核，供应方按实际调用收费。"
            : "积分预算约束本任务当天的生成计划，不等于供应方金额上限。"}
          无合适新话题不凑数；当天未完成的任务保留已有素材。
          {legacyEditing
            ? "现有科普日更须等待本批制作结束后保存，新设置用于下一批。"
            : "修改设置前先暂停，新设置用于后续批次。"}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button
            type="submit"
            disabled={busy || loading || (legacyEditing && !legacyVersion)}
          >
            {pending === "save"
              ? "正在保存任务设置…"
              : editing || legacyEditing
                ? "保存修改"
                : "保存每日任务"}
          </Button>
          {legacyEditing && (
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => {
                setLegacyEditing(false);
                setConfig(initial);
                requestId.current = null;
              }}
            >
              新建自定义任务
            </Button>
          )}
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
            onClick={() => {
              if (!legacyEditing) {
                void refresh().catch((e) => setError(e.message));
                return;
              }
              setBusy(true);
              setPending("reload");
              void api<{ config: AutomationConfig; version: string }>(
                "science-daily/settings"
              )
                .then((result) => {
                  setConfig(AutomationConfigZ.parse(result.config));
                  setLegacyVersion(result.version);
                  setError("");
                  setNotice("已读取当前任务设置");
                })
                .catch((e) => setError(e.message))
                .finally(() => {
                  setBusy(false);
                  setPending("");
                });
            }}
          >
            <RefreshCw className="size-4" />
            {pending === "reload"
              ? "正在读取任务设置…"
              : legacyEditing
                ? "重读任务设置"
                : "刷新记录"}
          </Button>
        </div>
      </form>
      {loading && <p role="status">正在加载每日任务…</p>}
      {!legacyEditing && !loading && !tasks.length && (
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
            {task.config.contentType === "LIFE_PHYSICS"
              ? `生活物理科普 · ${SCIENCE_CATEGORIES[task.config.scienceCategory] || SCIENCE_CATEGORIES.ALL}`
              : "抽象搞笑短剧"}{" "}
            · {PLATFORM_LABELS[task.config.targetPlatform] || "抖音"}
            <br />
            每天 {task.config.runAt} 开始制作 · {task.config.timeZone} · 最多{" "}
            {task.config.videosPerDay} 条 ·{" "}
            {task.config.contentType === "LIFE_PHYSICS"
              ? "供应方按实际调用计费"
              : `${task.config.dailyMaxCredits} 积分`}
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
              {pending === `${task.id}:pause`
                ? "正在暂停任务…"
                : pending === `${task.id}:enable`
                  ? "正在启用任务…"
                  : task.enabled
                    ? "暂停"
                    : "启用"}
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={
                busy || !task.enabled || !enabled || !caps?.autoSubmitEnabled
              }
              onClick={() => action(task, "run_now")}
            >
              {pending === `${task.id}:run_now`
                ? "正在提交今日任务…"
                : "立即执行今天的任务"}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={busy || task.enabled}
              onClick={() => {
                setLegacyEditing(false);
                setEditing(task);
                setConfig(AutomationConfigZ.parse(task.config));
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
                  {task.config.contentType !== "LIFE_PHYSICS" && (
                    <p className="text-muted-foreground text-xs">
                      预算已分配 {day.allocatedCredits} 积分
                    </p>
                  )}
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
                      {[
                        "PACKAGE_READY",
                        "AWAITING_REVIEW",
                        "WAITING_CONNECTION",
                        "PUBLISHED",
                        "AWAITING_SCHEDULE",
                        "SCHEDULED",
                        "PUBLISHING",
                        "AWAITING_MANUAL",
                        "PUBLICATION_CANCELLED",
                      ].includes(item.status) && (
                        <a
                          className="text-primary ml-3 text-xs underline"
                          href={`/api/short-videos/automations/${task.id}/items/${item.id}/package`}
                          download
                        >
                          下载完整发布包 {item.slot + 1}
                        </a>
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
