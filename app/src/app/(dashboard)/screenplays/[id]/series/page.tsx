import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { videoPageHref } from "@/lib/video-page";
import { openInAgent } from "@/services/director/script-thread";

/** 全剧制作已并入 Agent 创作（文档 F0.12）。旧地址和剧本列表的“做成视频”都从这里过去。 */
export default async function ScreenplaySeriesPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const [{ id }, session] = await Promise.all([params, auth()]);
  if (!session?.user?.id || session.user.status === "BANNED")
    redirect("/login");
  const target = await openInAgent(session.user.id, id).catch(() => undefined);
  redirect(target?.href ?? videoPageHref({ work: id }));
}
