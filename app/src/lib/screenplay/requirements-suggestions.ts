import { z } from "zod";
import {
  STORY_BRIEF_FIELDS,
  STORY_CONSTRAINT_FIELDS,
} from "./story-requirements";

export const WritingRequirementsSuggestionFieldZ = z.enum([
  "requirements",
  ...(Object.keys(
    STORY_CONSTRAINT_FIELDS
  ) as (keyof typeof STORY_CONSTRAINT_FIELDS)[]),
  ...(Object.keys(STORY_BRIEF_FIELDS) as [
    keyof typeof STORY_BRIEF_FIELDS,
    ...(keyof typeof STORY_BRIEF_FIELDS)[],
  ]),
]);
export type WritingRequirementsSuggestionField = z.infer<
  typeof WritingRequirementsSuggestionFieldZ
>;

export const WritingRequirementsAnalysisZ = z.object({
  analysis: z.string().trim().min(1).max(4000),
  tags: z
    .array(
      z.object({
        category: z.enum(["genre", "storyType", "style", "experience"]),
        label: z.string().trim().min(1).max(60),
      })
    )
    .max(16),
});

export type WritingRequirementsAnalysis = z.infer<
  typeof WritingRequirementsAnalysisZ
>;

export function readWritingRequirementsAnalysis(
  content: Record<string, unknown> | undefined
) {
  return WritingRequirementsAnalysisZ.safeParse(content?.requirementsAnalysis)
    .data;
}

export const WritingRequirementsSuggestionsZ = z
  .object({
    analysis: z.string().trim().min(1).max(4000),
    suggestions: z
      .array(
        z.object({
          id: z.string().trim().min(1).max(120),
          field: WritingRequirementsSuggestionFieldZ,
          value: z.string().trim().min(1).max(18000),
          reason: z.string().trim().min(1).max(1000),
          evidence: z.string().trim().min(1).max(2000).optional(),
        })
      )
      .max(18),
  })
  .refine(
    ({ suggestions }) =>
      new Set(suggestions.map(({ id }) => id)).size === suggestions.length
  );

export function readWritingRequirementsSuggestions(
  content: Record<string, unknown> | undefined
) {
  return WritingRequirementsSuggestionsZ.safeParse(
    content?.requirementsSuggestions
  ).data;
}

export function writingRequirementFieldValue(
  settings: import("./types").WritingSettings,
  field: WritingRequirementsSuggestionField
) {
  if (field === "requirements") return settings.requirements;
  if (field in STORY_CONSTRAINT_FIELDS)
    return settings[field as keyof typeof STORY_CONSTRAINT_FIELDS];
  return settings.storyBrief?.[field as keyof typeof STORY_BRIEF_FIELDS];
}

/** 建议里标的“待确认”是写给作者看的。作者采用就是确认，不能把标记一起存进故事。 */
export function confirmedSuggestion(value: string) {
  return (
    value
      .replace(
        /^\s*(?:[^\s：:。，（(]{0,12}\s*[（(]待(?:作者)?确认[）)]|待(?:作者)?确认)\s*[：:]?\s*/,
        ""
      )
      .trim() || value
  );
}
