import { WritingSettingsZ } from "@/lib/screenplay/contracts";
import type { WritingSettings } from "@/lib/screenplay/types";

type Draft = {
  title: string;
  settings: WritingSettings;
  operationId: string;
  version?: number;
};

export function readWritingDraft(key: string): Draft | null {
  if (typeof window === "undefined") return null;
  try {
    const draft = JSON.parse(sessionStorage.getItem(key) ?? "null");
    if (
      typeof draft?.title !== "string" ||
      typeof draft?.operationId !== "string"
    )
      return null;
    // 尚未写需求的空稿仍应恢复标签、作者和体裁。
    const parsed = WritingSettingsZ.safeParse({
      ...draft.settings,
      requirements: "恢复中的写作需求",
    });
    if (!parsed.success) return null;
    return {
      title: draft.title,
      settings: {
        ...parsed.data,
        requirements:
          typeof draft.settings?.requirements === "string"
            ? draft.settings.requirements
            : "",
      },
      operationId: draft.operationId,
      version: typeof draft.version === "number" ? draft.version : undefined,
    };
  } catch {
    return null;
  }
}

export function storeWritingDraft(key: string, draft: Draft | null) {
  try {
    if (draft) sessionStorage.setItem(key, JSON.stringify(draft));
    else sessionStorage.removeItem(key);
  } catch {
    // 禁用会话存储时，当前页面仍保留编辑内容。
  }
}
