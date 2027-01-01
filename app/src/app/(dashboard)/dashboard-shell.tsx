"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Film,
  Scissors,
  BookOpen,
  Bot,
  PanelsTopLeft,
  Box,
  Users,
} from "lucide-react";
import { UserMenu } from "@/components/user-menu";
import { CreditsDisplay } from "@/components/credits-display";

const navItems = [
  { href: "/creation-agent", label: "Agent 创作", short: "创作", icon: Bot },
  { href: "/screenplays", label: "剧本撰写", short: "剧本", icon: BookOpen },
  {
    href: "/storyboards",
    label: "时间分镜",
    short: "分镜",
    icon: PanelsTopLeft,
  },
  { href: "/asset-creation", label: "素材制作", short: "素材", icon: Users },
  { href: "/assets", label: "资产库", short: "资产库", icon: Box },
  { href: "/video-generation", label: "视频生成", short: "视频", icon: Film },
  { href: "/video-edit", label: "视频剪辑", short: "剪辑", icon: Scissors },
];

export default function DashboardShell({
  children,
  commit,
}: {
  commit?: string | null;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const [updated, setUpdated] = useState(false);
  useEffect(() => {
    if (!commit) return;
    const controller = new AbortController();
    let reading = false;
    const check = async () => {
      if (document.visibilityState !== "visible" || reading) return;
      reading = true;
      try {
        const response = await fetch("/api/health", {
          cache: "no-store",
          signal: controller.signal,
        });
        if (!response.ok) return;
        const current = await response.json();
        if (current.ok && typeof current.commit === "string" && current.commit)
          setUpdated(commit !== current.commit);
      } catch {
        // 暂时断网不影响当前编辑，恢复可见时重新检查。
      } finally {
        reading = false;
      }
    };
    const timer = window.setInterval(check, 120000);
    document.addEventListener("visibilitychange", check);
    window.addEventListener("online", check);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("online", check);
    };
  }, [commit]);
  const creationWorkspace = pathname === "/creation-agent";
  const isCurrent = (href: string) =>
    pathname === href ||
    pathname.startsWith(`${href}/`) ||
    (href === "/assets" && pathname.startsWith("/characters")) ||
    (href === "/video-edit" &&
      /^\/editor\/[^/]+\/video-edit$/.test(pathname)) ||
    (href === "/video-generation" && /^\/editor\/[^/]+$/.test(pathname));

  return (
    <div
      className={`bg-background text-foreground min-h-screen ${creationWorkspace ? "md:flex md:h-dvh md:min-h-0 md:flex-col" : ""}`}
    >
      {/* Header */}
      <header className="border-border border-b px-4 py-3 sm:px-6">
        <div className="container mx-auto flex items-center justify-between">
          <div className="flex items-center gap-4">
            <Link
              href="/"
              className="flex items-center gap-1 text-base font-bold whitespace-nowrap sm:text-xl"
            >
              <span className="text-2xl">🎬</span>
              AI 漫剧<span className="text-primary">工作台</span>
            </Link>
            <nav
              aria-label="制作工作台"
              className="hidden items-center gap-1 xl:flex"
            >
              {navItems.map((item) => {
                const Icon = item.icon;
                const isActive = isCurrent(item.href);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    aria-current={isActive ? "page" : undefined}
                    className={`flex items-center gap-1.5 rounded-lg px-2.5 py-2 whitespace-nowrap transition ${
                      isActive
                        ? "bg-secondary text-foreground"
                        : "text-muted-foreground hover:bg-secondary/50 hover:text-foreground"
                    }`}
                  >
                    <Icon size={18} />
                    {item.label}
                  </Link>
                );
              })}
            </nav>
          </div>
          <div className="flex items-center gap-1 sm:gap-4">
            <CreditsDisplay />
            <UserMenu />
          </div>
        </div>
      </header>

      {/* Mobile Nav */}
      <nav
        aria-label="制作工作台"
        className="border-border grid grid-cols-7 border-b px-1 py-1 xl:hidden"
      >
        {navItems.map((item) => {
          const Icon = item.icon;
          const isActive = isCurrent(item.href);
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={isActive ? "page" : undefined}
              className={`flex min-h-11 flex-col items-center justify-center gap-1 rounded-lg py-1.5 transition ${
                isActive
                  ? "bg-secondary text-foreground"
                  : "text-muted-foreground"
              }`}
            >
              <Icon size={20} />
              <span className="text-[11px] whitespace-nowrap">
                {item.short}
              </span>
            </Link>
          );
        })}
      </nav>

      {updated && (
        <div
          role="status"
          className="bg-secondary flex flex-wrap items-center justify-center gap-3 px-4 py-2 text-sm"
        >
          工作台已更新。请先保存当前编辑，再刷新页面。
          <button
            className="underline"
            type="button"
            onClick={() => window.location.reload()}
          >
            刷新页面
          </button>
        </div>
      )}
      {/* Main Content */}
      <main
        className={
          creationWorkspace
            ? "md:min-h-0 md:flex-1 md:overflow-auto"
            : undefined
        }
      >
        {children}
      </main>
      {commit && pathname.startsWith("/settings/") && (
        <footer className="text-muted-foreground mx-auto max-w-6xl px-4 py-6 text-xs break-all">
          当前版本 <code>{commit}</code>
        </footer>
      )}
    </div>
  );
}
