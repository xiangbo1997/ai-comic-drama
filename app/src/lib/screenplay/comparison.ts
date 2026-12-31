import { z } from "zod";
import { parseLooseJSON } from "@/lib/json-repair";
import { parseTraditionalScript } from "@/lib/timed-storyboard";
import { isScriptSpeech, scriptPerformanceText } from "./repair-regression";

export function comparisonRisks(
  kind: string,
  before: string,
  after: string,
  edits: string[],
  strengths: string[]
) {
  const lost = (quote: string) =>
    quote.length >= 3 &&
    before.includes(quote) &&
    !after.includes(quote) &&
    !edits.some((e) => e && (e.includes(quote) || quote.includes(e)));
  const evidence = strengths.filter(lost);
  const lines =
    kind === "script"
      ? parseTraditionalScript(scriptPerformanceText(before))
          .episodes.flatMap((e) =>
            e.scenes.flatMap((s) =>
              s.lines.filter(isScriptSpeech).map((l) => l.text)
            )
          )
          .filter(lost)
      : [];
  const unique = [...new Set(lines)];
  return Array.from(
    new Set([...evidence, ...(unique.length > 1 ? unique : [])])
  ).slice(0, 8);
}
export function blindPair(before: string, after: string, reverse: boolean) {
  return reverse ? { A: after, B: before } : { A: before, B: after };
}
const VoteZ = z.object({
  winner: z.enum(["A", "B", "tie"]),
  quoteA: z.string().trim().min(2).max(600),
  quoteB: z.string().trim().min(2).max(600),
  reason: z.string().trim().min(1).max(600),
});
export type RevisionVote = z.infer<typeof VoteZ>;
export function compareVote(
  pair: ReturnType<typeof blindPair>,
  response: string
) {
  try {
    const vote = VoteZ.parse(parseLooseJSON(response));
    if (pair.A.includes(vote.quoteA) && pair.B.includes(vote.quoteB))
      return vote;
  } catch {
    return null;
  }
  return null;
}
export function preferRevision(votes: (RevisionVote | null)[]) {
  return (
    votes.length === 2 && votes[0]?.winner === "B" && votes[1]?.winner === "A"
  );
}
