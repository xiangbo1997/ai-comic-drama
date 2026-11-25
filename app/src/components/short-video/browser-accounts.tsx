"use client";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
type Session = {
  id: string;
  status: string;
  version: number;
  frameAvailable: boolean;
  frameUpdatedAt: string | null;
  validatedAt: string | null;
  automationAllowedAt: string | null;
  revokedAt: string | null;
  errorSummary: string | null;
  autoPublishingAvailable: boolean;
  verification?: {
    smsSelectable: boolean;
    canRequestCode: boolean;
    canSubmitCode: boolean;
  } | null;
  account: { displayName: string; id: string };
  jobs: {
    id: string;
    kind: string;
    status: string;
    errorSummary: string | null;
    submissionStartedAt: string | null;
  }[];
};
type Video = { id: string; title: string; currentArtifactId?: string | null };
const names: Record<string, string> = {
  WAITING_WORKER: "等待浏览器启动",
  LOADING_QR: "正在加载抖音扫码登录组件",
  CONFIRM_IN_APP: "等待手机确认及登录结果",
  SCAN_REQUIRED: "请用抖音扫码",
  CONNECTED: "已连接",
  CHALLENGE: "需要本人验证",
  EXPIRED: "登录已过期",
  ACCOUNT_CHANGED: "扫码账号不一致",
  ERROR: "需要核对",
  REVOKED: "已撤销",
  PENDING: "待执行",
  RUNNING: "执行中",
  COMPLETED: "已完成",
  NEEDS_ACTION: "需要处理",
  UNKNOWN: "原结果未知，不会重投",
  SUBMITTED: "等待公开回执",
  PUBLISHED: "已确认发布",
  FAILED: "失败",
  CANCELLED: "已取消",
};
const kinds: Record<string, string> = {
  LOGIN: "扫码绑定",
  CHECK: "检查登录",
  PROBE: "上传并保存草稿",
  PUBLISH: "发布",
  VERIFY: "身份验证",
};
function SmsVerification({
  session,
  busy,
  send,
}: {
  session: Session;
  busy: boolean;
  send: (action: string, code?: string) => Promise<boolean>;
}) {
  const [code, setCode] = useState("");
  const view = session.verification;
  const pending = session.jobs.some(
    (j) =>
      j.kind === "VERIFY" &&
      ["PENDING", "RUNNING", "UNKNOWN"].includes(j.status)
  );
  if (!view) return null;
  return (
    <div className="space-y-3 rounded border p-3">
      <p className="font-medium">抖音身份验证</p>
      <p className="text-muted-foreground text-sm">
        请在此完成抖音的短信验证。验证码只填写在下方，不要发送到聊天里。完成前保持本页打开，无需刷新二维码。
      </p>
      {view.smsSelectable && (
        <Button
          disabled={busy || pending}
          onClick={() => void send("start_sms")}
        >
          接收短信验证码
        </Button>
      )}
      {view.canRequestCode && (
        <Button
          variant="outline"
          disabled={busy || pending}
          onClick={() => void send("request_sms")}
        >
          获取短信验证码
        </Button>
      )}
      {view.canSubmitCode && (
        <div className="space-y-2">
          <label className="block space-y-1 text-sm">
            <span>抖音短信验证码</span>
            <input
              className="bg-background w-full rounded border p-2"
              type="password"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={8}
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
            />
          </label>
          <Button
            disabled={busy || pending || !/^\d{4,8}$/.test(code)}
            onClick={async () => {
              const value = code;
              setCode("");
              await send("submit_sms", value);
            }}
          >
            提交短信验证
          </Button>
        </div>
      )}
      {pending && (
        <p role="status" className="text-sm">
          验证操作处理中；若结果未确认，请先核对上方抖音窗口，不要重复发送。
        </p>
      )}
      {!view.smsSelectable && !view.canRequestCode && !view.canSubmitCode && (
        <p className="text-sm">
          正在读取抖音验证窗口；若当前验证方式不支持短信，请保留页面并联系管理员核对。
        </p>
      )}
    </div>
  );
}
async function api<T>(url: string, body?: unknown): Promise<T> {
  const r = await fetch(
    `/api/short-videos/${url}`,
    body
      ? {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        }
      : { cache: "no-store" }
  );
  const data = await r.json();
  if (!r.ok) throw new Error(data.error?.message || "操作未完成，请刷新核对");
  return data;
}
export function BrowserAccounts({ onChanged }: { onChanged?: () => void }) {
  const [sessions, setSessions] = useState<Session[]>([]);
  const [enabled, setEnabled] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [name, setName] = useState("我的抖音个人号");
  const [consent, setConsent] = useState(false);
  const [videos, setVideos] = useState<Video[]>([]);
  const [videoId, setVideoId] = useState("");
  const [draftConsent, setDraftConsent] = useState(false);
  const [autoConsent, setAutoConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  useEffect(() => {
    let live = true;
    let loading = false;
    async function load() {
      if (loading) return;
      loading = true;
      try {
        const r = await api<{ enabled: boolean; items: Session[] }>(
          "browser-sessions"
        );
        if (live) {
          setEnabled(r.enabled);
          setSessions(r.items);
          setLoaded(true);
        }
      } catch (e) {
        if (live) {
          setError(e instanceof Error ? e.message : "加载失败");
          setLoaded(true);
        }
      } finally {
        loading = false;
      }
    }
    void load();
    api<{ items: Video[] }>("videos?limit=100&status=READY")
      .then((r) => {
        if (live) {
          const items = r.items.filter((v) => v.currentArtifactId);
          setVideos(items);
          setVideoId(items[0]?.id || "");
        }
      })
      .catch(() => {});
    const timer = setInterval(() => {
      void load();
    }, 5000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, []);
  async function perform(path: string, body: object, message: string) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await api(path, { requestId: crypto.randomUUID(), ...body });
      const r = await api<{ enabled: boolean; items: Session[] }>(
        "browser-sessions"
      );
      setSessions(r.items);
      setEnabled(r.enabled);
      setNotice(message);
      onChanged?.();
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "操作未完成");
      return false;
    } finally {
      setBusy(false);
    }
  }
  const action = (s: Session, action: string) =>
    perform(
      `browser-sessions/${s.id}/actions`,
      {
        expectedVersion: s.version,
        action,
        ...(action === "enable_auto"
          ? { acceptBrowserPublishing: autoConsent }
          : {}),
      },
      action === "revoke"
        ? "绑定已撤销，登录资料已清除；已提交的发布仍需核对原结果。"
        : action === "check"
          ? "正在检查登录。扫码后请在手机确认，页面会自动更新；检查不会更换当前二维码。"
          : "操作已保存，请等待状态更新。"
    );
  return (
    <section className="bg-card space-y-4 rounded-xl border p-4">
      <h2 className="text-lg font-semibold">个人号扫码绑定</h2>
      <p className="text-muted-foreground text-sm">
        本人用抖音App扫码，专用浏览器加密保存登录状态。无需提供密码、验证码或Cookie。先验证上传草稿，再单独启用自动发布；登录失效或平台验证时会暂停。
      </p>
      {loaded && !enabled && (
        <p className="bg-muted rounded p-3 text-sm">
          个人号浏览器接入尚未启用，请管理员完成部署。
        </p>
      )}
      {error && (
        <p role="alert" className="text-destructive text-sm break-words">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="bg-muted rounded p-3 text-sm">
          {notice}
        </p>
      )}
      <label className="block space-y-1 text-sm">
        <span>绑定名称</span>
        <input
          className="bg-background w-full rounded border p-2"
          value={name}
          maxLength={100}
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          checked={consent}
          onChange={(e) => setConsent(e.target.checked)}
        />
        <span>我同意扫码连接自己的抖音号，并在服务器加密保存登录状态</span>
      </label>
      <Button
        disabled={busy || !enabled || !consent || !name.trim()}
        onClick={() =>
          perform(
            "browser-sessions",
            { displayName: name, consent },
            "扫码会话已创建，请等待二维码出现。"
          )
        }
      >
        生成绑定二维码
      </Button>
      <label className="block space-y-1 text-sm">
        <span>草稿验证作品</span>
        <select
          className="bg-background w-full rounded border p-2"
          value={videoId}
          onChange={(e) => setVideoId(e.target.value)}
        >
          <option value="">请选择已完成的作品</option>
          {videos.map((v) => (
            <option key={v.id} value={v.id}>
              {v.title}
            </option>
          ))}
        </select>
      </label>
      {!videos.length && (
        <p className="text-muted-foreground text-xs">
          请先在作品页面完成一条视频，再回来验证上传。
        </p>
      )}
      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          checked={draftConsent}
          onChange={(e) => setDraftConsent(e.target.checked)}
        />
        <span>我同意上传所选视频并保存草稿，此步骤不公开发布</span>
      </label>
      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          checked={autoConsent}
          onChange={(e) => setAutoConsent(e.target.checked)}
        />
        <span>
          草稿验证后，我同意按已审核计划通过浏览器公开发布，并在失效时重新扫码
        </span>
      </label>
      {sessions.map((s) => (
        <article key={s.id} className="min-w-0 space-y-3 rounded-lg border p-3">
          <h3 className="font-medium break-words">
            {s.account.displayName} · {names[s.status] || s.status}
          </h3>
          <p className="text-muted-foreground text-xs">
            草稿验证：{s.validatedAt ? "已通过" : "尚未通过"} · 自动发布：
            {s.automationAllowedAt ? "已启用" : "未启用"}
          </p>
          {s.errorSummary && (
            <p className="text-destructive text-sm break-words">
              {s.errorSummary}
            </p>
          )}
          {s.frameAvailable && (
            <div className="space-y-2">
              <p className="text-sm">
                {s.status === "CHALLENGE"
                  ? "抖音身份验证窗口，请按下方控件完成验证。"
                  : "用手机抖音扫描下方二维码，并在手机上确认。确认后会自动更新为已连接，无需刷新二维码。二维码只供本人使用。"}
              </p>
              {/* 私有短期二维码直接请求同源鉴权接口，不经过图片缓存。 */}
              <img
                className="max-h-80 max-w-full rounded border"
                alt={
                  s.status === "CHALLENGE"
                    ? "抖音身份验证窗口"
                    : "抖音本人扫码绑定二维码"
                }
                src={`/api/short-videos/browser-sessions/${s.id}/frame?v=${encodeURIComponent(s.frameUpdatedAt || "")}`}
              />
            </div>
          )}
          {s.status === "CHALLENGE" && (
            <SmsVerification
              session={s}
              busy={busy || !enabled}
              send={(action, code) =>
                perform(
                  `browser-sessions/${s.id}/verification`,
                  {
                    expectedVersion: s.version,
                    action,
                    ...(code ? { code } : {}),
                  },
                  "验证操作已提交给抖音，请等待窗口与连接状态更新。"
                )
              }
            />
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={busy || !enabled}
              onClick={() => action(s, "refresh_login")}
            >
              {s.revokedAt ? "重新连接" : "刷新扫码登录"}
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={busy || !enabled || !!s.revokedAt}
              onClick={() => action(s, "check")}
            >
              检查登录
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={
                busy ||
                !enabled ||
                s.status !== "CONNECTED" ||
                !draftConsent ||
                !videos.find((v) => v.id === videoId)?.currentArtifactId
              }
              onClick={() =>
                perform(
                  `browser-sessions/${s.id}/probe`,
                  {
                    expectedVersion: s.version,
                    artifactId: videos.find((v) => v.id === videoId)
                      ?.currentArtifactId,
                    consentSaveDraft: draftConsent,
                  },
                  "上传草稿验证已排队，不会公开发布。"
                )
              }
            >
              上传并保存草稿验证
            </Button>
            {s.automationAllowedAt ? (
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => action(s, "disable_auto")}
              >
                暂停账号自动发布
              </Button>
            ) : (
              <Button
                size="sm"
                variant="outline"
                disabled={
                  busy ||
                  !s.autoPublishingAvailable ||
                  !s.validatedAt ||
                  s.status !== "CONNECTED" ||
                  !autoConsent
                }
                onClick={() => action(s, "enable_auto")}
              >
                启用账号自动发布
              </Button>
            )}
            <Button
              size="sm"
              variant="ghost"
              disabled={busy || !!s.revokedAt}
              onClick={() => action(s, "revoke")}
            >
              撤销绑定
            </Button>
          </div>
          {s.validatedAt && !s.autoPublishingAvailable && (
            <p className="text-muted-foreground text-xs">
              草稿已验证，管理员尚未开启浏览器公开发布开关。
            </p>
          )}
          {s.jobs.length > 0 && (
            <details>
              <summary className="cursor-pointer text-sm">
                最近浏览器任务
              </summary>
              <ul className="mt-2 space-y-2 text-xs">
                {s.jobs.map((j) => (
                  <li key={j.id} className="break-words">
                    {kinds[j.kind] || j.kind} · {names[j.status] || j.status}
                    {j.errorSummary && <p>{j.errorSummary}</p>}
                    {j.submissionStartedAt && (
                      <p>已记录提交意图，结果未知时不会重复发布。</p>
                    )}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </article>
      ))}
    </section>
  );
}
