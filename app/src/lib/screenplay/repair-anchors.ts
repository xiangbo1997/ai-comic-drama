import type { WritingArtifactSnapshot } from "./types";

export type RepairField = { path: string[]; text: string };

const EDITABLE_FIELDS = new Set([
  "summary",
  "goal",
  "start",
  "turns",
  "change",
  "development",
  "promise",
  "reason",
  "action",
  "evidence",
  "outcome",
  "cause",
  "result",
  "opening",
  "hook",
  "choice",
  "emotion",
  "relationship",
  "detail",
  "propState",
  "dialogueIntent",
  "synopsis",
  "description",
  "flaw",
  "arc",
  "turn",
  "end",
]);

export function repairFields(artifact: WritingArtifactSnapshot): RepairField[] {
  if (artifact.kind === "script" || artifact.kind === "idea")
    return [{ path: ["text"], text: artifact.text }];
  const fields: RepairField[] = [];
  function collect(value: unknown, path: string[], fieldName: string) {
    if (typeof value === "string") {
      if (EDITABLE_FIELDS.has(fieldName) && value.trim())
        fields.push({ path, text: value });
    } else if (Array.isArray(value)) {
      value.forEach((item, index) =>
        collect(item, [...path, String(index)], fieldName)
      );
    } else if (value && typeof value === "object") {
      for (const [key, item] of Object.entries(value)) {
        if (key === "facts") continue;
        collect(item, [...path, key], key);
      }
    }
  }
  collect(artifact.content, [], "");
  return fields;
}

export function uniqueRepairMatch(source: string, original: string) {
  if (original.trim().length < 4) return false;
  const start = source.indexOf(original);
  return start >= 0 && source.indexOf(original, start + 1) === -1;
}
