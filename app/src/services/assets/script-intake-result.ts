import { stableHash } from "@/lib/short-video/hash";
import type {
  ScriptIntakeCandidate,
  ScriptIntakeResult,
} from "@/lib/assets/script-intake";
import { parseAssetExtraction } from "./extraction";
import type { ScriptSection } from "./script-intake-source";

const identity = ({
  kind,
  name,
}: Pick<ScriptIntakeCandidate, "kind" | "name">) =>
  stableHash([kind, name.normalize("NFKC").toLowerCase()]);

export function buildScriptIntakeResult(
  response: string,
  sections: ScriptSection[]
): ScriptIntakeResult {
  const candidates = new Map<string, ScriptIntakeCandidate>();
  const warnings = new Set<string>();
  for (const { kind, name, evidence: quote } of parseAssetExtraction(
    response
  )) {
    const evidence = sections.flatMap(({ label, revisionId, text }) => {
      const start = text.indexOf(quote);
      return start < 0
        ? []
        : [{ section: label, revisionId, start, end: start + quote.length }];
    });
    if (!evidence.length || !quote.includes(name)) {
      warnings.add(`「${name}」缺少可定位的原文，已从候选中排除。`);
      continue;
    }
    const id = stableHash([kind, name, quote]);
    candidates.set(id, { id, kind, name, quote, evidence });
  }
  return { candidates: [...candidates.values()], warnings: [...warnings] };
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
