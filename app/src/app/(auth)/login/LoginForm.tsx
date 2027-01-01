"use client";

import { signIn } from "next-auth/react";
import Link from "next/link";
import { useState, useEffect } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import { Gift, Loader2, Mail, Lock, ShieldAlert, User } from "lucide-react";

/**
 * 首次打开网站时，读取登录状态的请求可能晚于登录校验码返回，把校验码换掉，
 * 账号密码正确也会登录失败。这种失败和密码无关，换新校验码再登录一次。
 */
async function signInWithPassword(email: string, password: string) {
  const attempt = () =>
    signIn("credentials", { email, password, redirect: false });
  const result = await attempt();
  return result?.error === "MissingCSRF" ? attempt() : result;
}

export function LoginForm({ initialCredits }: { initialCredits: number }) {
  const searchParams = useSearchParams();
  const router = useRouter();
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // /login?mode=register 和邀请链接都直接打开注册
  const [mode, setMode] = useState<"login" | "register">(() =>
    searchParams.get("mode") === "register" || searchParams.get("invite")
      ? "register"
      : "login"
  );

  // 表单数据
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");

  const [inviteInfo, setInviteInfo] = useState<{
    valid: boolean;
    inviter?: { name: string };
    reward?: number;
  } | null>(null);

  const inviteCode = searchParams.get("invite");

  // 被封禁用户从 (dashboard) 布局踢回来时带 ?banned=1，给出明确说明，
  // 否则用户只会看到自己「莫名其妙被登出」
  const isBanned = searchParams.get("banned") === "1";

  // 中间件把未登录用户踢来登录页时带上了 callbackUrl，此前登录成功
  // 一律硬跳默认工作区，深链（分享的编辑器链接等）与会话续期全部丢现场。
  // 仅接受站内相对路径（排除 "//evil.com" 协议相对形式），防开放重定向。
  const callbackUrl = searchParams.get("callbackUrl");
  const redirectTarget =
    callbackUrl && callbackUrl.startsWith("/") && !callbackUrl.startsWith("//")
      ? callbackUrl
      : "/";

  // 验证邀请码
  useEffect(() => {
    if (inviteCode) {
      document.cookie = `invite_code=${inviteCode}; path=/; max-age=86400`;

      fetch("/api/user/invite", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ inviteCode }),
      })
        .then((res) => res.json())
        .then((data) => {
          if (data.valid) {
            setInviteInfo(data);
          }
        })
        .catch(() => {
          // 邀请码校验失败仅不展示奖励横幅，不阻塞注册流程
        });
    }
  }, [inviteCode]);

  // 验证邮箱格式
  const validateEmail = (email: string) => {
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    return emailRegex.test(email);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    // 前端验证
    if (!email.trim()) {
      setError("请输入邮箱地址");
      return;
    }

    if (!validateEmail(email)) {
      setError("邮箱格式不正确");
      return;
    }

    if (!password) {
      setError("请输入密码");
      return;
    }

    if (password.length < 6) {
      setError("密码至少需要6个字符");
      return;
    }

    setIsLoading(true);

    try {
      if (mode === "register") {
        // 注册
        const res = await fetch("/api/auth/register", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email, password, name }),
        });

        const data = await res.json();

        if (!res.ok) {
          setError(data.error || "注册失败");
          setIsLoading(false);
          return;
        }

        // 注册成功后自动登录
        const result = await signInWithPassword(email, password);

        if (result?.error) {
          setError("登录失败，请重试");
          setIsLoading(false);
          return;
        }

        router.push(redirectTarget);
      } else {
        // 登录
        const result = await signInWithPassword(email, password);

        if (result?.error) {
          setError("邮箱或密码错误");
          setIsLoading(false);
          return;
        }

        router.push(redirectTarget);
      }
    } catch {
      setError("操作失败，请稍后重试");
      setIsLoading(false);
    }
  };

  return (
    <div className="w-full max-w-md">
      {/* Logo */}
      <div className="mb-8 text-center">
        <Link href="/" className="text-foreground text-3xl font-bold">
          AI 漫剧<span className="text-primary">工作台</span>
        </Link>
        <p className="text-muted-foreground mt-2">说一个故事，做成一集漫剧</p>
      </div>

      {/* Banned Banner */}
      {isBanned && (
        <div className="border-destructive/30 bg-destructive/10 mb-6 flex items-center gap-3 rounded-xl border p-4">
          <ShieldAlert size={24} className="text-destructive shrink-0" />
          <div>
            <p className="text-foreground font-medium">账号已停用</p>
            <p className="text-muted-foreground text-sm">
              这个账号暂时不能使用。有疑问请联系客服 support@aicomic.com。
            </p>
          </div>
        </div>
      )}

      {/* Invite Banner */}
      {inviteInfo?.valid && (
        <div className="border-primary/30 bg-primary/10 mb-6 flex items-center gap-3 rounded-xl border p-4">
          <Gift size={24} className="text-primary shrink-0" />
          <div>
            <p className="text-foreground font-medium">
              {inviteInfo.inviter?.name} 邀请你加入
            </p>
            <p className="text-muted-foreground text-sm">
              注册后多送 {inviteInfo.reward} 积分。
            </p>
          </div>
        </div>
      )}

      {/* Login/Register Card */}
      <div className="border-border bg-card rounded-2xl border p-5 shadow-xl sm:p-8">
        {/* Tab Switcher（分段控件） */}
        <div className="bg-secondary mb-6 flex rounded-lg p-1">
          <button
            type="button"
            aria-pressed={mode === "login"}
            onClick={() => {
              setMode("login");
              setError(null);
            }}
            className={`min-h-11 flex-1 rounded-md text-sm font-medium transition ${
              mode === "login"
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            登录
          </button>
          <button
            type="button"
            aria-pressed={mode === "register"}
            onClick={() => {
              setMode("register");
              setError(null);
            }}
            className={`min-h-11 flex-1 rounded-md text-sm font-medium transition ${
              mode === "register"
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            注册
          </button>
        </div>

        {/* Form */}
        <form onSubmit={handleSubmit} className="space-y-4">
          {mode === "register" && (
            <div>
              <label
                htmlFor="login-name"
                className="text-muted-foreground mb-1 block text-sm"
              >
                昵称（可选）
              </label>
              <div className="relative">
                <User
                  size={18}
                  className="text-muted-foreground absolute top-1/2 left-3 -translate-y-1/2"
                />
                <input
                  id="login-name"
                  autoComplete="nickname"
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="输入昵称"
                  className="border-border bg-input text-foreground placeholder-muted-foreground focus:border-primary focus:ring-primary/40 w-full rounded-lg border py-3 pr-4 pl-10 transition focus:ring-2 focus:outline-none"
                />
              </div>
            </div>
          )}

          <div>
            <label
              htmlFor="login-email"
              className="text-muted-foreground mb-1 block text-sm"
            >
              邮箱
            </label>
            <div className="relative">
              <Mail
                size={18}
                className="text-muted-foreground absolute top-1/2 left-3 -translate-y-1/2"
              />
              <input
                id="login-email"
                autoComplete="email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="example@studio.com"
                required
                className="border-border bg-input text-foreground placeholder-muted-foreground focus:border-primary focus:ring-primary/40 w-full rounded-lg border py-3 pr-4 pl-10 transition focus:ring-2 focus:outline-none"
              />
            </div>
          </div>

          <div>
            <div className="mb-1">
              <label
                htmlFor="login-password"
                className="text-muted-foreground text-sm"
              >
                密码
              </label>
            </div>
            <div className="relative">
              <Lock
                size={18}
                className="text-muted-foreground absolute top-1/2 left-3 -translate-y-1/2"
              />
              <input
                id="login-password"
                autoComplete={
                  mode === "register" ? "new-password" : "current-password"
                }
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={
                  mode === "register" ? "设置密码（至少6位）" : "请输入密码"
                }
                required
                minLength={6}
                className="border-border bg-input text-foreground placeholder-muted-foreground focus:border-primary focus:ring-primary/40 w-full rounded-lg border py-3 pr-4 pl-10 transition focus:ring-2 focus:outline-none"
              />
            </div>
          </div>

          {error && (
            <div
              role="alert"
              className="bg-destructive/10 text-destructive rounded-lg px-3 py-2 text-center text-sm"
            >
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={isLoading}
            className="bg-primary text-primary-foreground hover:bg-primary/90 flex w-full items-center justify-center gap-2 rounded-lg px-4 py-3 font-medium transition disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isLoading ? (
              <>
                <Loader2 size={20} className="animate-spin" />
                {mode === "register" ? "注册中..." : "登录中..."}
              </>
            ) : mode === "register" ? (
              "注册"
            ) : (
              "登录"
            )}
          </button>
        </form>

        <p className="text-muted-foreground mt-5 text-center text-sm">
          {mode === "register"
            ? `注册送 ${initialCredits} 积分${
                inviteInfo?.valid ? `，受邀再送 ${inviteInfo.reward} 积分` : ""
              }。`
            : // 还没有自助找回，写明真实的办法
              "忘记密码请联系客服 support@aicomic.com"}
        </p>
      </div>

      {/* Footer */}
      <p className="text-muted-foreground mt-6 text-center text-sm">
        {mode === "login" ? "登录" : "注册"}即表示同意{" "}
        <Link href="/terms" className="text-primary hover:underline">
          服务条款
        </Link>{" "}
        和{" "}
        <Link href="/privacy" className="text-primary hover:underline">
          隐私政策
        </Link>
      </p>
    </div>
  );
}
