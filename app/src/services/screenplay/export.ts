import { readWritingWorkspace } from "./store";
import { WritingHttpError } from "./errors";
import {
  createWritingDocx,
  selectWritingExport,
  writingExportText,
} from "@/lib/screenplay/document";
import type { WritingArtifactKind } from "@/lib/screenplay/types";
import { writingProductionManifest } from "@/lib/screenplay/production-manifest";
import { screenplayStoryboardBlock } from "@/lib/screenplay/storyboard-source";
const KIND_NAMES: Record<WritingArtifactKind, string> = {
  idea: "故事",
  skeleton: "故事和人物",
  plan: "每集安排",
  outline: "大纲",
  beats: "场面",
  script: "剧本",
};
export async function exportWritingDocument(
  userId: string,
  id: string,
  params: URLSearchParams
) {
  const snapshot = await readWritingWorkspace(userId, id);
  const format = params.get("format") ?? "txt";
  const scope = params.get("unitKey") ?? undefined;
  const rawKind = params.get("kind") ?? "script";
  if (
    !["skeleton", "plan", "outline", "beats", "script"].includes(rawKind) ||
    !["txt", "json", "docx"].includes(format)
  )
    throw new WritingHttpError("导出格式或范围无效");
  const kind = rawKind as WritingArtifactKind;
  const selected = selectWritingExport(snapshot, scope, kind);
  if (!selected.artifacts.length)
    throw new WritingHttpError("所选范围暂无已保存稿件", 409);
  // 快照固定不可变revision，下载过程中出现的新稿不混入本次导出。
  const text = writingExportText(snapshot, scope, kind);
  const safe =
    snapshot.title.replace(/[\r\n/\\<>:"|?*]/g, "_").slice(0, 60) || "剧本";
  const unit = snapshot.units.find(({ key }) => key === scope);
  const filename = `${safe}-${unit ? `第${unit.order}${unit.unitType === "episode" ? "集" : unit.unitType === "scene" ? "场" : "段"}` : selected.artifacts.length >= snapshot.units.length || kind === "skeleton" || kind === "plan" ? "全部" : `已写好的${selected.artifacts.length}份`}${KIND_NAMES[kind]}.${format}`;
  const headers = {
    "Content-Disposition": `attachment; filename="screenplay.${format}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  };
  if (format === "json") {
    const production =
      kind === "script"
        ? selected.artifacts.flatMap((artifact) => {
            const unit = snapshot.units.find(
              ({ key }) => key === artifact.unitKey
            );
            return unit
              ? [writingProductionManifest(artifact, unit, snapshot)]
              : [];
          })
        : [];
    const storyboardSource =
      kind === "script"
        ? selected.artifacts
            .map((artifact) => {
              const unit = snapshot.units.find(
                ({ key }) => key === artifact.unitKey
              );
              return unit
                ? screenplayStoryboardBlock(
                    unit.order,
                    unit.title,
                    artifact.text
                  )
                : "";
            })
            .filter(Boolean)
            .join("\n\n")
        : "";
    const scriptUnits =
      kind === "script"
        ? selected.artifacts.flatMap(({ unitKey, text }) => {
            const unit = snapshot.units.find(({ key }) => key === unitKey);
            return unit ? [{ order: unit.order, title: unit.title, text }] : [];
          })
        : [];
    return new Response(
      JSON.stringify(
        {
          schemaVersion: 1,
          title: snapshot.title,
          medium: snapshot.settings.specification.medium,
          workspaceVersion: snapshot.version,
          manifest: selected.manifest,
          artifacts: selected.artifacts,
          ...(scriptUnits.length
            ? { specification: snapshot.settings.specification, scriptUnits }
            : {}),
          ...(storyboardSource ? { storyboardSource } : {}),
          ...(production.length ? { production } : {}),
        },
        null,
        2
      ),
      {
        headers: {
          ...headers,
          "Content-Type": "application/json; charset=utf-8",
        },
      }
    );
  }
  if (format === "docx")
    return new Response(new Uint8Array(await createWritingDocx(text)), {
      headers: {
        ...headers,
        "Content-Type":
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      },
    });
  return new Response("\uFEFF" + text, {
    headers: { ...headers, "Content-Type": "text/plain; charset=utf-8" },
  });
}
