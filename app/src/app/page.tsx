import { Suspense } from "react";
import Link from "next/link";
import { auth } from "@/lib/auth";
import { getRuntimeEnv } from "@/lib/env";
import { StartStory } from "@/components/home/StartStory";
import { hasWritingModel, recentWorks } from "@/services/recent-works";
import DashboardShell from "./(dashboard)/dashboard-shell";

// 顺序就是制作一集的步骤。
const steps = [
  { name: "剧本撰写", href: "/screenplays", description: "写作、审核和定稿" },
  { name: "时间分镜", href: "/storyboards", description: "把剧本拆成镜头" },
  {
    name: "素材制作",
    href: "/asset-creation",
    description: "画人物、场景和道具",
  },
  {
    name: "视频生成",
    href: "/video-generation",
    description: "逐段拍摄和挑选",
  },
  { name: "视频剪辑", href: "/video-edit", description: "配乐、字幕和导出" },
];

export default async function Home() {
  const session = await auth();
  const user = session?.user;
  if (user?.id && user.status !== "BANNED")
    return (
      <DashboardShell commit={getRuntimeEnv().commit}>
        <div className="container mx-auto space-y-12 px-4 py-8 sm:px-6 sm:py-10">
          <h1 className="sr-only">AI 漫剧工作台</h1>
          <Suspense
            fallback={
              <p role="status" className="text-muted-foreground">
                正在读取最近的作品…
              </p>
            }
          >
            <Workbench userId={user.id} />
          </Suspense>
          <Steps title="单独做某一步" />
        </div>
      </DashboardShell>
    );
  return (
    <div className="bg-background text-foreground min-h-screen">
      <div className="container mx-auto px-4 sm:px-6">
        <header className="flex items-center justify-between py-4">
          <p className="text-lg font-bold">
            AI 漫剧<span className="text-primary">工作台</span>
          </p>
          <nav aria-label="账号" className="flex items-center gap-1">
            <Link
              href="/login"
              className="hover:bg-secondary inline-flex min-h-11 items-center rounded-lg px-4"
            >
              登录
            </Link>
            <Link
              href="/login?mode=register"
              className="bg-secondary inline-flex min-h-11 items-center rounded-lg px-4"
            >
              注册
            </Link>
          </nav>
        </header>
        <main className="space-y-16 py-8 lg:py-14">
          <StartStory withSamples />
          <Steps title="一集漫剧分五步完成" />
        </main>
        <footer className="text-muted-foreground flex gap-5 py-6 text-sm">
          <Link href="/terms" className="hover:text-foreground">
            服务条款
          </Link>
          <Link href="/privacy" className="hover:text-foreground">
            隐私政策
          </Link>
        </footer>
      </div>
    </div>
  );
}

async function Workbench({ userId }: { userId: string }) {
  const [works, modelReady] = await Promise.all([
    recentWorks(userId),
    hasWritingModel(userId),
  ]);
  const [latest, ...others] = works;
  return (
    <div
      className={
        latest
          ? "grid gap-10 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] lg:gap-14"
          : "max-w-2xl"
      }
    >
      {latest && (
        <section aria-label="最近的作品" className="space-y-4">
          <h2 className="text-xl font-semibold">最近的作品</h2>
          <div className="border-border bg-card flex flex-wrap items-center gap-x-6 gap-y-4 rounded-xl border p-5">
            <div className="min-w-0 flex-1 basis-56 space-y-1">
              <h3 className="text-lg font-semibold break-words">
                {latest.title}
              </h3>
              <p className="text-muted-foreground">{latest.step}</p>
            </div>
            <Link
              href={latest.href}
              className="bg-primary text-primary-foreground hover:bg-primary/90 inline-flex min-h-11 items-center rounded-lg px-6 font-semibold"
            >
              接着做
            </Link>
          </div>
          {others.length > 0 && (
            <ul className="divide-border divide-y">
              {others.map((work) => (
                <li key={work.id}>
                  <Link
                    href={work.href}
                    className="hover:bg-secondary/50 flex min-h-14 flex-wrap items-center gap-x-4 rounded-lg px-5 py-3"
                  >
                    <span className="min-w-0 break-words">{work.title}</span>
                    <span className="text-muted-foreground text-sm">
                      {work.step}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      <section aria-label="新建作品" className="space-y-4">
        <h2 className="text-xl font-semibold">
          {latest ? "新建作品" : "说一个故事，做成一集漫剧"}
        </h2>
        <StartStory userId={userId} modelReady={modelReady} quiet={!!latest} />
      </section>
    </div>
  );
}

function Steps({ title }: { title: string }) {
  return (
    <nav aria-label={title} className="space-y-4">
      <h2 className="text-lg font-semibold">{title}</h2>
      <ol className="border-border grid border-t sm:grid-cols-5">
        {steps.map(({ name, href, description }, index) => (
          <li key={href} className="border-border border-b sm:border-b-0">
            <Link
              href={href}
              className="group flex items-baseline gap-3 py-4 sm:block sm:space-y-1 sm:pr-4"
            >
              <span className="text-primary font-semibold tabular-nums">
                {index + 1}
              </span>
              <span className="font-medium group-hover:underline sm:block">
                {name}
              </span>
              <span className="text-muted-foreground text-sm sm:block">
                {description}
              </span>
            </Link>
          </li>
        ))}
      </ol>
    </nav>
  );
}
