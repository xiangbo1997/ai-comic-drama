import type { CreationRun } from "@/lib/creation-agent";
// 计划、素材选择和分镜取用相同的作品资产范围。
export function creationAssetScope(userId: string, run: CreationRun) {
  const projectIds =
    run.result?.episodes.map((episode) => episode.projectId) ?? [];
  const workspaceId = run.writingWorkspaceId ?? run.result?.screenplayId;
  return {
    userId,
    deletedAt: null,
    OR: [
      ...(run.result?.assetIds ? [{ id: { in: run.result.assetIds } }] : []),
      ...(projectIds.length
        ? [{ instances: { some: { projectId: { in: projectIds }, userId } } }]
        : []),
      {
        revisions: {
          some: { source: { path: ["runId"], equals: run.id } },
        },
      },
      // 在素材页给同一部作品建的档案。
      ...(workspaceId
        ? [
            {
              revisions: {
                some: {
                  source: { path: ["workspaceId"], equals: workspaceId },
                },
              },
            },
          ]
        : []),
    ],
  };
}
