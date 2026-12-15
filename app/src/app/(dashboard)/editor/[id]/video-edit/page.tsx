import { VideoEditWorkspace } from "./workspace";

export default async function VideoEditPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ scene?: string | string[] }>;
}) {
  const [{ id }, { scene }] = await Promise.all([params, searchParams]);
  return (
    <VideoEditWorkspace
      projectId={id}
      initialSceneId={typeof scene === "string" ? scene : undefined}
    />
  );
}
