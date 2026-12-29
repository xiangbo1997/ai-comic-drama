const DEFAULT_VIDEO_BOARD_CONCURRENCY = 2 as const;

export function readVideoBoardConcurrency(
  value: string | undefined,
  warn: (message: string) => void = () => undefined
): 1 | 2 {
  if (value === undefined) return DEFAULT_VIDEO_BOARD_CONCURRENCY;
  if (value === "1" || value === "2") return Number(value) as 1 | 2;
  warn(
    `VIDEO_BOARD_CONCURRENCY 配置无效，已回退为 ${DEFAULT_VIDEO_BOARD_CONCURRENCY}`
  );
  return DEFAULT_VIDEO_BOARD_CONCURRENCY;
}
