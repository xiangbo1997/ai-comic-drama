type DiffLine = { kind: "same" | "added" | "removed"; text: string };

export function writingHistoryDiff(before: string, after: string): DiffLine[] {
  const previous = before.replace(/\r\n/g, "\n").split("\n");
  const next = after.replace(/\r\n/g, "\n").split("\n");
  let start = 0;
  while (start < previous.length && previous[start] === next[start]) start++;
  let end = 0;
  while (
    end < previous.length - start &&
    end < next.length - start &&
    previous.at(-1 - end) === next.at(-1 - end)
  )
    end++;
  const left = previous.slice(start, previous.length - end);
  const right = next.slice(start, next.length - end);
  const same = (text: string): DiffLine => ({ kind: "same", text });
  const head = previous.slice(0, start).map(same);
  const tail = end ? previous.slice(-end).map(same) : [];
  return [...head, ...diffChangedLines(left, right), ...tail];
}

function diffChangedLines(left: string[], right: string[]): DiffLine[] {
  const width = right.length + 1;
  // 长稿仍展示全部改动，限制中间区域对齐的内存开销。
  if ((left.length + 1) * width > 1_000_000) {
    return [
      ...left.map((text): DiffLine => ({ kind: "removed", text })),
      ...right.map((text): DiffLine => ({ kind: "added", text })),
    ];
  }
  const length = new Uint32Array((left.length + 1) * width);
  for (let i = left.length - 1; i >= 0; i--) {
    for (let j = right.length - 1; j >= 0; j--) {
      const index = i * width + j;
      length[index] =
        left[i] === right[j]
          ? 1 + length[index + width + 1]
          : Math.max(length[index + width], length[index + 1]);
    }
  }
  const changes: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < left.length || j < right.length) {
    const index = i * width + j;
    if (i < left.length && j < right.length && left[i] === right[j]) {
      changes.push({ kind: "same", text: left[i++] });
      j++;
    } else if (
      i < left.length &&
      (j === right.length || length[index + width] >= length[index + 1])
    ) {
      changes.push({ kind: "removed", text: left[i++] });
    } else {
      changes.push({ kind: "added", text: right[j++] });
    }
  }
  return changes;
}
