import { redirect } from "next/navigation";

/** 剪辑搬到了 /video-edit，旧地址接着能用。 */
export default async function OldEditPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const kept = new URLSearchParams(
    Object.entries(query).flatMap(([key, value]) =>
      typeof value === "string" ? [[key, value]] : []
    )
  ).toString();
  redirect(`/video-edit/${encodeURIComponent(id)}${kept && `?${kept}`}`);
}
