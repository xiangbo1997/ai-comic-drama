import { VideoHome } from "@/components/video-board/VideoHome";

export default async function VideoGenerationPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { work, episode } = await searchParams;
  const order = Number(episode);
  const id = typeof work === "string" && work ? work : undefined;
  return (
    <VideoHome
      key={`${id}:${order}`}
      work={id}
      episode={Number.isInteger(order) && order > 0 ? order : undefined}
    />
  );
}
