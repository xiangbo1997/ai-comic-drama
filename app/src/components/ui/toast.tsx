"use client";

/**
 * 轻量 Toast 系统（P4）
 *
 * 替代项目中 22+ 处 alert()/confirm()（阻塞线程、样式失控、与品牌 UI 割裂）。
 * 零第三方依赖（当前环境无法新增 npm 包），基于 React Context + 设计系统 token 实现。
 *
 * 用法：
 *   const toast = useToast();
 *   toast.success("已保存");
 *   toast.error("生成失败");
 *   const ok = await toast.confirm("确定删除该项目？");
 */

import {
  createContext,
  useCallback,
  useContext,
  useState,
  type ReactNode,
} from "react";
import Link from "next/link";
import { CheckCircle2, XCircle, Info, AlertTriangle, X } from "lucide-react";
import type { ErrorCta } from "@/lib/error-copy";

type ToastKind = "success" | "error" | "info" | "warning";

interface ToastItem {
  id: number;
  kind: ToastKind;
  message: string;
  /** 建议动作（如「去充值」「去配置模型」），渲染为可点击跳转 */
  cta?: ErrorCta;
}

interface ConfirmState {
  id: number;
  message: string;
  danger?: string;
  resolve: (ok: boolean) => void;
}

interface ToastApi {
  success: (message: string) => void;
  /** cta 可选：错误附带出口动作（去充值 / 去配置），带 CTA 的错误停留更久 */
  error: (message: string, cta?: ErrorCta) => void;
  info: (message: string) => void;
  warning: (message: string) => void;
  /** 替代 window.confirm，返回 Promise<boolean>；message 支持 \n 换行 */
  confirm: (
    message: string,
    /** 删除这类做了就回不来的，按钮写清是什么并标红。 */
    danger?: string
  ) => Promise<boolean>;
}

const ToastContext = createContext<ToastApi | null>(null);

const KIND_STYLE: Record<
  ToastKind,
  { icon: typeof CheckCircle2; cls: string }
> = {
  success: { icon: CheckCircle2, cls: "text-primary" },
  error: { icon: XCircle, cls: "text-destructive" },
  info: { icon: Info, cls: "text-muted-foreground" },
  warning: { icon: AlertTriangle, cls: "text-primary" },
};

let counter = 0;
const nextId = () => ++counter;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [confirmState, setConfirmState] = useState<ConfirmState | null>(null);

  const remove = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const push = useCallback(
    (kind: ToastKind, message: string, cta?: ErrorCta) => {
      const id = nextId();
      setToasts((prev) => [...prev, { id, kind, message, cta }]);
      // 带 CTA 的错误需要用户读完并可能点击跳转，停留时间放宽
      setTimeout(() => remove(id), cta ? 8000 : 4000);
    },
    [remove]
  );

  const api: ToastApi = {
    success: (m) => push("success", m),
    error: (m, cta) => push("error", m, cta),
    info: (m) => push("info", m),
    warning: (m) => push("warning", m),
    confirm: (message, danger) =>
      new Promise<boolean>((resolve) => {
        setConfirmState({ id: nextId(), message, danger, resolve });
      }),
  };

  const resolveConfirm = (ok: boolean) => {
    confirmState?.resolve(ok);
    setConfirmState(null);
  };

  return (
    <ToastContext.Provider value={api}>
      {children}

      {/* Toast 堆叠（右上角）。容器 aria-live 让屏幕阅读器播报所有动态反馈
          （成功/失败/生成状态等）——此前全站零 aria-live，SR 用户操作后不知
          结果（a6 审计 P0-1）。错误类逐条用 role=alert（打断播报），其余 status。 */}
      <div
        role="status"
        aria-live="polite"
        aria-atomic="false"
        className="pointer-events-none fixed top-4 right-4 z-[100] flex flex-col gap-2"
      >
        {toasts.map((t) => {
          const { icon: Icon, cls } = KIND_STYLE[t.kind];
          return (
            <div
              key={t.id}
              role={t.kind === "error" ? "alert" : "status"}
              className="pointer-events-auto flex w-80 items-start gap-3 rounded-lg border border-border bg-card p-3 shadow-lg"
            >
              <Icon size={18} className={`mt-0.5 shrink-0 ${cls}`} />
              <div className="min-w-0 flex-1">
                <p className="text-sm text-foreground">{t.message}</p>
                {t.cta && (
                  <Link
                    href={t.cta.href}
                    onClick={() => remove(t.id)}
                    className="text-primary mt-1 inline-block text-sm font-medium hover:underline"
                  >
                    {t.cta.label} →
                  </Link>
                )}
              </div>
              <button
                onClick={() => remove(t.id)}
                className="shrink-0 text-muted-foreground transition hover:text-foreground"
                aria-label="关闭"
              >
                <X size={16} />
              </button>
            </div>
          );
        })}
      </div>

      {/* Confirm 对话框：破坏性操作（删项目等）的确认。role=alertdialog +
          Esc 取消 + 打开自动聚焦「取消」，让键盘/SR 用户可感知并可退出
          （a6 审计 P2-7）。 */}
      {confirmState && (
        <div
          role="alertdialog"
          aria-modal="true"
          aria-describedby="confirm-message"
          onKeyDown={(e) => {
            if (e.key === "Escape") resolveConfirm(false);
          }}
          className="fixed inset-0 z-[110] flex items-center justify-center bg-black/50 p-4"
        >
          <div className="w-full max-w-sm rounded-xl border border-border bg-card p-6 shadow-xl">
            <div className="mb-4 flex items-start gap-3">
              <AlertTriangle size={20} className="mt-0.5 shrink-0 text-primary" />
              <p
                id="confirm-message"
                className="text-sm whitespace-pre-line text-foreground"
              >
                {confirmState.message}
              </p>
            </div>
            <div className="flex justify-end gap-2">
              <button
                autoFocus
                onClick={() => resolveConfirm(false)}
                className="rounded-lg border border-border px-4 py-2 text-sm text-muted-foreground transition hover:text-foreground"
              >
                取消
              </button>
              <button
                onClick={() => resolveConfirm(true)}
                className={`rounded-lg px-4 py-2 text-sm font-medium transition ${confirmState.danger ? "bg-destructive text-white hover:bg-destructive/90" : "bg-primary text-primary-foreground hover:bg-primary/90"}`}
              >
                {confirmState.danger ?? "确定"}
              </button>
            </div>
          </div>
        </div>
      )}
    </ToastContext.Provider>
  );
}

export function useToast(): ToastApi {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error("useToast 必须在 <ToastProvider> 内使用");
  }
  return ctx;
}
