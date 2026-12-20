import Link from "next/link";
import { auth } from "@/lib/auth";

const modules = [
  {
    name: "剧本撰写",
    href: "/screenplays",
    description: "写作、审核和下载剧本正文。",
  },
  {
    name: "时间分镜",
    href: "/storyboards",
    description: "导入剧本，生成和调整按时间排列的镜头。",
  },
  {
    name: "素材制作",
    href: "/asset-creation",
    description: "制作角色、场景和道具素材。",
  },
  {
    name: "视频生成",
    href: "/video-generation",
    description: "导入分镜和参考图，生成视频片段。",
  },
  {
    name: "视频剪辑",
    href: "/video-edit",
    description: "导入视频片段，编辑时间线并导出成片。",
  },
];

export default async function Home() {
  const session = await auth();
  const isLoggedIn = Boolean(session?.user?.id);

  return (
    <div className="bg-background text-foreground min-h-screen">
      <div className="container mx-auto space-y-12 px-4 py-16 sm:px-6">
        <header className="space-y-4">
          <h1 className="text-4xl font-bold">AI 漫剧工作台</h1>
          <p className="text-muted-foreground max-w-xl">
            选择需要的创作模块，在模块之间通过下载和导入文件交接。
          </p>
          {!isLoggedIn && (
            <div className="flex flex-wrap gap-3">
              <Link
                href="/login?mode=register"
                className="bg-primary text-primary-foreground rounded-lg px-5 py-2.5 font-medium"
              >
                注册
              </Link>
              <Link
                href="/login"
                className="bg-secondary rounded-lg px-5 py-2.5 font-medium"
              >
                登录
              </Link>
            </div>
          )}
        </header>
        <nav
          aria-label="创作模块"
          className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3"
        >
          {modules.map(({ name, href, description }) => (
            <Link
              key={href}
              href={href}
              className="border-border bg-card hover:border-primary/60 block space-y-2 rounded-xl border p-5"
            >
              <h2 className="text-lg font-semibold">{name}</h2>
              <p className="text-muted-foreground text-sm">{description}</p>
            </Link>
          ))}
        </nav>
      </div>
    </div>
  );
}
