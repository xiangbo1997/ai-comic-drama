type CoverageStatus = "current" | "stale" | "unknown" | "invalid";
export interface StoryboardCoverage {
  status: CoverageStatus;
  representedSceneIndices: number[];
  unrepresentedSceneIndices: number[];
  ambiguousSceneIndices: number[];
  issues: Array<{ code: string; message: string; cellIndex?: number }>;
}
const record = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  const object = record(value);
  if (!object) return JSON.stringify(value) ?? "null";
  return `{${Object.keys(object)
    .sort()
    .filter((k) => object[k] !== undefined)
    .map((k) => `${JSON.stringify(k)}:${canonical(object[k])}`)
    .join(",")}}`;
}

/** 浏览器与服务端按同一内容比较来源；这是版本依据，不是签名或授权凭证。 */
export function buildStoryboardSourceBasis(script: unknown): string {
  const doc = record(script) ?? {};
  return canonical(
    Object.fromEntries(
      [
        "filmTitle",
        "genre",
        "durationSec",
        "aspectRatio",
        "style",
        "protagonist",
        "worldview",
        "logline",
        "scenes",
      ].map((key) => [key, doc[key]])
    )
  );
}

export function inspectStoryboardCoverage(
  script: unknown,
  table: unknown
): StoryboardCoverage {
  const result: StoryboardCoverage = {
    status: "unknown",
    representedSceneIndices: [],
    unrepresentedSceneIndices: [],
    ambiguousSceneIndices: [],
    issues: [],
  };
  const doc = record(script),
    board = record(table);
  const scenes = Array.isArray(doc?.scenes) ? doc.scenes : [];
  const cells = Array.isArray(board?.cells) ? board.cells : [];
  const sceneMap = new Map<number, Record<string, unknown>>();
  const issue = (code: string, message: string, cellIndex?: number) =>
    result.issues.push({
      code,
      message,
      ...(cellIndex === undefined ? {} : { cellIndex }),
    });
  if (!scenes.length) issue("SOURCE_MISSING", "原稿镜头缺失，无法核对来源");
  if (board?.sourceBasis !== undefined && !cells.length)
    issue("CELLS_MISSING", "概览没有可核对的镜头");
  for (const raw of scenes) {
    const scene = record(raw),
      index = scene?.index;
    if (
      !Number.isSafeInteger(index) ||
      Number(index) <= 0 ||
      sceneMap.has(Number(index))
    ) {
      issue("SOURCE_INDEX_INVALID", "原稿镜号缺失或重复，请先核对剧本");
      continue;
    }
    sceneMap.set(Number(index), scene!);
  }
  const counts = new Map<number, number>(),
    indices = new Set<number>();
  const sourcePositions = new Map(
    [...sceneMap.keys()].map((index, position) => [index, position])
  );
  const referencedOrder: Array<{ index: number; position: number }> = [];
  for (const raw of cells) {
    const cell = record(raw),
      index = cell?.index;
    if (
      !cell ||
      !Number.isSafeInteger(index) ||
      Number(index) < 1 ||
      Number(index) > 9 ||
      indices.has(Number(index))
    ) {
      issue("CELL_INDEX_INVALID", "概览格号必须为不重复的1—9整数");
      continue;
    }
    indices.add(Number(index));
    const source = cell.sourceSceneIndex ?? cell.index;
    const scene = sceneMap.get(Number(source));
    if (
      !Number.isSafeInteger(source) ||
      !scene ||
      (cell.sourceSceneIndex === undefined && cell.sceneTitle !== scene.title)
    ) {
      issue(
        "SOURCE_NOT_FOUND",
        `第${index}格无法定位到唯一原稿镜头`,
        Number(index)
      );
      continue;
    }
    if (
      typeof cell.dialogue === "string" &&
      cell.dialogue.trim() &&
      (typeof scene.dialogue !== "string" ||
        !scene.dialogue.includes(cell.dialogue.trim()))
    )
      issue(
        "DIALOGUE_NOT_IN_SOURCE",
        `第${index}格对白不在所引用的原镜中`,
        Number(index)
      );
    counts.set(Number(source), (counts.get(Number(source)) ?? 0) + 1);
    referencedOrder.push({
      index: Number(index),
      position: sourcePositions.get(Number(source))!,
    });
  }
  referencedOrder.sort((a, b) => a.index - b.index);
  for (let i = 1; i < referencedOrder.length; i++) {
    if (referencedOrder[i].position < referencedOrder[i - 1].position)
      issue(
        "SOURCE_ORDER_CHANGED",
        `第${referencedOrder[i].index}格打乱原稿顺序，请核对揭晓时机`,
        referencedOrder[i].index
      );
  }
  result.representedSceneIndices = [...counts.keys()];
  result.unrepresentedSceneIndices = [...sceneMap.keys()].filter(
    (i) => !counts.has(i)
  );
  result.ambiguousSceneIndices = [...counts]
    .filter(([, count]) => count > 1)
    .map(([i]) => i);
  result.status = result.issues.length
    ? "invalid"
    : typeof board?.sourceBasis !== "string"
      ? "unknown"
      : board.sourceBasis === buildStoryboardSourceBasis(script)
        ? "current"
        : "stale";
  return result;
}
