import {
  currentWritingStop,
  WRITING_STOP_NEXT,
  writingStopText,
} from "@/lib/screenplay/stop-reason";
import type { WritingSnapshot } from "@/lib/screenplay/types";

/** 自动写作停下后，说明停在哪一步、为什么停、接下来做什么。 */
export function WritingStopNotice({ snapshot }: { snapshot: WritingSnapshot }) {
  const stop = currentWritingStop(snapshot);
  if (!stop) return null;
  return (
    <p className="text-sm break-words" aria-label="停止原因">
      停在{writingStopText(stop)}。
      <span className="text-muted-foreground">
        {WRITING_STOP_NEXT[stop.code]}
      </span>
    </p>
  );
}
