import type { AssetDecision } from "@/lib/assets/importance";
import { ASSET_LABEL } from "./asset-api";

/** 把镜头来源写成“第 1 集第 1、2 场”。认不出集和场的旧记录保留原文。 */
export function shotPlaces(shots: string[]) {
  const scenes = new Map<string, Set<number>>();
  const others = new Set<string>();
  for (const shot of shots) {
    let text = shot;
    try {
      // 旧分镜回执可能包含编码后的场次名，原文中的百分号也要保留。
      text = decodeURIComponent(shot);
    } catch {}
    const place = /^\d+\/(\d+)-(\d+)(?:\/|$)/u.exec(text);
    if (!place) {
      others.add(text);
      continue;
    }
    const list = scenes.get(place[1]) ?? new Set();
    scenes.set(place[1], list.add(Number(place[2])));
  }
  return [
    ...[...scenes].map(
      ([episode, list]) =>
        `第 ${episode} 集第 ${[...list].sort((a, b) => a - b).join("、")} 场`
    ),
    ...others,
  ].join("，");
}

export function AssetDecisions({ decisions }: { decisions?: AssetDecision[] }) {
  if (!decisions) return null;
  const kept = decisions.filter((item) => item.selected).length;
  return (
    <details className="border-border min-w-0 rounded-lg border px-3 text-sm">
      <summary className="min-h-11 cursor-pointer py-3 font-medium break-words">
        为什么画这些 · 保留 {kept} 项 · 略过 {decisions.length - kept} 项
      </summary>
      {decisions.length ? (
        <ul
          aria-label="素材提取依据"
          className="divide-border max-h-72 divide-y overflow-y-auto overscroll-contain pb-2"
        >
          {decisions.map(({ kind, name, selected, reason, shots }, index) => (
            <li
              key={kind + ":" + name + ":" + index}
              className="space-y-1 py-2 break-words"
            >
              <div className="flex flex-wrap items-baseline gap-x-2">
                <span
                  className={
                    selected
                      ? "text-primary font-medium"
                      : "text-muted-foreground"
                  }
                >
                  {selected ? "保留" : "略过"}
                </span>
                <span className="text-muted-foreground text-xs">
                  {ASSET_LABEL[kind]}
                </span>
                <span className="min-w-0 font-medium">
                  {name.replace(/[CSP]\d{2,}$/u, "")}
                </span>
              </div>
              <p>{reason}</p>
              {shots.length > 0 && (
                <p className="text-muted-foreground text-xs leading-5">
                  出现在 {shotPlaces(shots)}
                </p>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-muted-foreground pb-3">本次没有可核对的素材记录。</p>
      )}
    </details>
  );
}
