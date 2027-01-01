import { EditHome } from "@/components/video-edit/EditHome";

export default async function EditHomePage({
  searchParams,
}: {
  searchParams: Promise<{ work?: string; episode?: string }>;
}) {
  const { work, episode } = await searchParams;
  return (
    <EditHome
      key={`${work}:${episode}`}
      work={work}
      episode={Number(episode) || undefined}
    />
  );
}
