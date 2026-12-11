export function resolveReviewEvidence(
  evidence: string,
  source: string | readonly string[]
) {
  if (!evidence.trim()) return { matched: [], missing: [] };
  const contains = (quote: string) =>
    typeof source === "string"
      ? source.includes(quote)
      : source.some((fragment) => fragment.includes(quote));
  const excerpts = evidence.matchAll(/“([^”]+)”/g);
  const quoted = Array.from(excerpts, (match) => match[1].trim()).filter(
    Boolean
  );
  const candidates = contains(evidence) || !quoted.length ? [evidence] : quoted;
  return {
    matched: [...new Set(candidates.filter(contains))],
    missing: [...new Set(candidates.filter((quote) => !contains(quote)))],
  };
}
