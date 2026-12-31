import Link from "next/link";
import { auth } from "@/lib/auth";

const starts = [
  {
    name: "模型配置",
    href: "/settings/ai-models",
    description:
      "第一次使用先到这里，填好文字、图像、视频和配音模型的密钥并测试连接。",
  },
  {
    name: "Agent 创作",
    href: "/creation-agent",
    description: "说出故事想法，由创作 Agent 带着完成剧本、素材、分镜和成片。",
  },
];

// 顺序就是手动制作一集的步骤。
const modules = [
  {
    name: "剧本撰写",
    href: "/screenplays",
    description: "写作和审核剧本，定稿后可直接做分镜。",
  },
  {
    name: "时间分镜",
    href: "/storyboards",
    description: "用写好的或上传的剧本，生成按时间排列的镜头。",
  },
  {
    name: "素材制作",
    href: "/asset-creation",
    description: "从分镜识别角色、场景和道具，生成参考图并选定。",
  },
  {
    name: "视频生成",
    href: "/video-generation",
    description: "从分镜打开本集画板，生成、看片并采用视频片段。",
  },
  {
    name: "视频剪辑",
    href: "/video-edit",
    description: "调整片段、字幕和配乐，导出整集成片。",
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
            可以交给创作 Agent
            一路做完，也可以按下面五步手动制作。每一步的结果都会带到下一步，也能下载文件带走。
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
        <ModuleLinks title="从这里开始" items={starts} />
        <ModuleLinks title="手动制作五步" items={modules} numbered />
      </div>
    </div>
  );
}

function ModuleLinks({
  title,
  items,
  numbered,
}: {
  title: string;
  items: typeof modules;
  numbered?: boolean;
}) {
  return (
    <nav aria-label={title} className="space-y-3">
      <h2 className="text-lg font-semibold">{title}</h2>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {items.map(({ name, href, description }, index) => (
          <Link
            key={href}
            href={href}
            className="border-border bg-card hover:border-primary/60 block space-y-2 rounded-xl border p-5"
          >
            <h3 className="font-semibold">
              {numbered && (
                <span className="text-primary mr-2 tabular-nums">
                  {index + 1}
                </span>
              )}
              {name}
            </h3>
            <p className="text-muted-foreground text-sm">{description}</p>
          </Link>
        ))}
      </div>
    </nav>
  );
}
