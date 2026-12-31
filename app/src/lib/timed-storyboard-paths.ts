import { parseInteractiveScript } from "./timed-storyboard";

/** 分支多时路径数按乘法增长，超过上限只统计前面这些并在界面说明。 */
export const MAX_INTERACTIVE_PATHS = 200;

export interface InteractivePath {
  nodes: string[];
  /** 途中有节点还没生成分镜时为 null，不用 0 秒代替。 */
  durationMs: number | null;
  pending: string[];
}
export interface InteractiveEnding {
  nodeId: string;
  paths: number;
  minMs: number | null;
  maxMs: number | null;
  /** 通往这个结局的路径里有时长待定的。 */
  pending: boolean;
}
export interface InteractiveTiming {
  paths: InteractivePath[];
  endings: InteractiveEnding[];
  shortest?: InteractivePath;
  longest?: InteractivePath;
  /** 回到已经走过的节点，写成 A→B 的形式。 */
  loops: string[];
  missingTargets: string[];
  unreachable: string[];
  truncated: boolean;
}

export function interactiveTiming(
  source: string,
  durations: ReadonlyMap<string, number>
): InteractiveTiming {
  const { episodes, choices } = parseInteractiveScript(source);
  const start = (JSON.parse(source) as { start: string }).start;
  const known = new Set(episodes.map(({ id }) => id));
  const paths: InteractivePath[] = [];
  const loops = new Set<string>();
  const missing = new Set<string>();
  const reached = new Set<string>();
  let truncated = false;

  // 可达性单独计算，路径数触顶时也不会把后面的节点误报为走不到。
  const queue = known.has(start) ? [start] : [];
  if (!queue.length) missing.add(start);
  while (queue.length) {
    const id = queue.pop()!;
    if (reached.has(id)) continue;
    reached.add(id);
    for (const { target } of choices[id])
      if (known.has(target)) queue.push(target);
      else missing.add(`${id}→${target}`);
  }

  const walk = (nodes: string[]) => {
    const id = nodes[nodes.length - 1];
    const targets = [...new Set(choices[id].map(({ target }) => target))];
    if (!targets.length) {
      if (paths.length >= MAX_INTERACTIVE_PATHS) {
        truncated = true;
        return;
      }
      const pending = nodes.filter((node) => !durations.has(node));
      paths.push({
        nodes,
        pending,
        durationMs: pending.length
          ? null
          : nodes.reduce((sum, node) => sum + durations.get(node)!, 0),
      });
      return;
    }
    for (const target of targets) {
      if (truncated) return;
      if (!known.has(target)) continue;
      if (nodes.includes(target)) loops.add(`${id}→${target}`);
      else walk([...nodes, target]);
    }
  };
  if (known.has(start)) walk([start]);

  const timed = paths
    .filter((path) => path.durationMs !== null)
    .sort((left, right) => left.durationMs! - right.durationMs!);
  const endings = [
    ...new Set(paths.map(({ nodes }) => nodes[nodes.length - 1])),
  ].map((nodeId): InteractiveEnding => {
    const own = paths.filter(({ nodes }) => nodes[nodes.length - 1] === nodeId);
    const values = own.flatMap(({ durationMs }) =>
      durationMs === null ? [] : [durationMs]
    );
    return {
      nodeId,
      paths: own.length,
      minMs: values.length ? Math.min(...values) : null,
      maxMs: values.length ? Math.max(...values) : null,
      pending: values.length < own.length,
    };
  });
  return {
    paths,
    endings,
    shortest: timed[0],
    longest: timed.at(-1),
    loops: [...loops],
    missingTargets: [...missing],
    unreachable: episodes.map(({ id }) => id).filter((id) => !reached.has(id)),
    truncated,
  };
}
