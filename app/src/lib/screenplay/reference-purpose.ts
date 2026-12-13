export const WRITING_REFERENCE_PURPOSES = {
  source: "原著依据",
  plot: "情节参考",
  character: "人物参考",
  style: "风格参考",
  background: "背景资料",
  other: "其他参考",
} as const;

export type WritingReferencePurpose = keyof typeof WRITING_REFERENCE_PURPOSES;

export function writingReferencePurpose(
  value: string
): WritingReferencePurpose {
  return Object.hasOwn(WRITING_REFERENCE_PURPOSES, value)
    ? (value as WritingReferencePurpose)
    : "other";
}
