import {
  MemeDirectionEvidenceZ,
  type MemeDirectionEvidence,
} from "./meme-direction";
import { stableHash } from "./hash";
const marker = "本片梗机制资料：";
export const titleOnlyMemeEvidence = (
  topicTitle: string
): MemeDirectionEvidence => ({
  topicTitle,
  mechanismStatus: "TITLE_ONLY",
  mechanism: null,
  evidence: [],
  recognitionAnchors: [],
  adaptationBoundary:
    "只确认话题标题，未核实原梗玩法；可做明确标注的原创联想，不能声称复刻原梗。",
});
export function memeEvidenceFromBrief(
  brief: string
): MemeDirectionEvidence | null {
  const line = brief.split("\n").find((s) => s.startsWith(marker));
  if (!line) return null;
  try {
    const value = MemeDirectionEvidenceZ.safeParse(
      JSON.parse(line.slice(marker.length))
    );
    return value.success ? value.data : null;
  } catch {
    return null;
  }
}
export function trustedMemeEvidenceFromBrief(
  brief: string,
  metadata: unknown[]
): MemeDirectionEvidence | null {
  const evidence = memeEvidenceFromBrief(brief);
  if (!evidence || evidence.mechanismStatus === "TITLE_ONLY") return evidence;
  const trusted = metadata.some((raw) => {
    if (
      !raw ||
      typeof raw !== "object" ||
      !("kind" in raw) ||
      raw.kind !== "MEME_RESEARCH" ||
      !("memeEvidence" in raw)
    )
      return false;
    const parsed = MemeDirectionEvidenceZ.safeParse(raw.memeEvidence);
    return parsed.success && stableHash(parsed.data) === stableHash(evidence);
  });
  return trusted ? evidence : titleOnlyMemeEvidence(evidence.topicTitle);
}
/** 先固定资料，再裁剪非结构化回答，不能截断来源JSON导致机制丢失。 */
export function buildMemeBrief(
  label: string,
  selected: unknown | null,
  evidence: MemeDirectionEvidence,
  answer: string
) {
  const prefix = `${label}\n${selected ? `本片唯一选题（不得改成其他梗）：${JSON.stringify(selected)}\n` : ""}${marker}${JSON.stringify(MemeDirectionEvidenceZ.parse(evidence))}\n`;
  if (prefix.length > 3600)
    throw Error("本片来源资料过长，请精简可核实摘录后保存");
  return prefix + answer.slice(0, 4000 - prefix.length);
}
