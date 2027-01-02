import { redirect } from "next/navigation";

/** 项目总览已去掉，打开这个项目现在该去的页面（文档 03）。 */
export default async function ProjectPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  redirect(`/editor/${encodeURIComponent(id)}`);
}
