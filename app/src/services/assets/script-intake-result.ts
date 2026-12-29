import { imageMethod, type EpisodeItem } from "@/lib/assets/episode-list";
import { stableHash } from "@/lib/stable-hash";
import type {
  ScriptIntakeCandidate,
  ScriptIntakeResult,
} from "@/lib/assets/script-intake";

import type { ScriptSection } from "./script-intake-source";

const identity = ({
  kind,
  name,
}: Pick<ScriptIntakeCandidate, "kind" | "name">) =>
  stableHash([kind, name.normalize("NFKC").toLowerCase()]);

export function buildScriptIntakeResult(
  decisions: EpisodeItem[],
  sections: ScriptSection[]
): ScriptIntakeResult {
  const candidates = new Map<string, ScriptIntakeCandidate>();
  const warnings = new Set<string>();
  for (const item of decisions) {
    if (!imageMethod(item.method)) continue;
    const { kind, name } = item;
    const quote = item.appearances[0]?.quote;
    if (!quote) continue;
    const evidence = sections.flatMap(({ label, revisionId, text }) => {
      const start = text.indexOf(quote);
      return start < 0
        ? []
        : [{ section: label, revisionId, start, end: start + quote.length }];
    });
    if (!evidence.length) {
      warnings.add("「" + name + "」仅在分镜有依据，请从分镜清单核对。");
      continue;
    }
    const id = stableHash([kind, name, quote]);
    candidates.set(item.id, { id, kind, name, quote, evidence });
  }
  return {
    candidates: [...candidates.values()],
    decisions,
    warnings: [...warnings],
  };
}
export function compareScriptIntakeResults(
  result: ScriptIntakeResult,
  prior: { label: string; result: ScriptIntakeResult }
): ScriptIntakeResult {
  const previousNames = new Set(prior.result.candidates.map(identity));
  const previousIds = new Set(prior.result.candidates.map(({ id }) => id));
  const currentNames = new Set(result.candidates.map(identity));
  const removed = new Map(
    prior.result.candidates
      .filter((candidate) => !currentNames.has(identity(candidate)))
      .map(({ kind, name }) => [identity({ kind, name }), { kind, name }])
  );
  return {
    ...result,
    comparedWith: prior.label,
    removed: [...removed.values()],
    candidates: result.candidates.map((candidate) => ({
      ...candidate,
      change: previousIds.has(candidate.id)
        ? "unchanged"
        : previousNames.has(identity(candidate))
          ? "changed"
          : "added",
    })),
  };
}
