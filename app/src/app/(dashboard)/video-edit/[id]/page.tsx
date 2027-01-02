import { EditStudio } from "@/components/video-edit/EditStudio";

type Query = Partial<
  Record<"clip" | "scene" | "tool" | "view", string | string[]>
>;
const one = (value?: string | string[]) =>
  typeof value === "string" ? value : undefined;

export default async function EditPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Query>;
}) {
  const [{ id }, { clip, scene, tool, view }] = await Promise.all([
    params,
    searchParams,
  ]);
  return (
    <EditStudio
      key={`${id}:${one(clip)}:${one(tool)}`}
      projectId={id}
      initialClip={Number(one(clip)) || undefined}
      initialScene={one(scene)}
      initialTool={one(tool)}
      initialView={one(view) === "film" ? "film" : undefined}
    />
  );
}
