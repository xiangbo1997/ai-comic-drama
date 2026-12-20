import type { AssetDecision } from "@/lib/assets/importance";
import { ASSET_LABEL } from "./asset-api";

function readableShot(shot: string) {
  // 旧分镜回执可能包含编码后的场次名，原文中的百分号也要保留。
  try {
    return decodeURIComponent(shot);
  } catch {
    return shot;
  }
}

export function AssetDecisions({ decisions }: { decisions?: AssetDecision[] }) {
  if (!decisions) return null;
  const kept = decisions.filter((item) => item.selected).length;
  return (
    <details className="border-border min-w-0 rounded-lg border px-3 text-sm">
      <summary className="min-h-11 cursor-pointer py-3 font-medium break-words">
        提取依据 · 保留 {kept} 项 · 略过 {decisions.length - kept} 项
      </summary>
      {decisions.length ? (
        <ul
          aria-label="资产提取依据"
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
                <span className="min-w-0 font-medium">{name}</span>
              </div>
              <p>{reason}</p>
              {shots.length > 0 && (
                <p className="text-muted-foreground text-xs leading-5">
                  来源 · {[...new Set(shots.map(readableShot))].join("、")}
                </p>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-muted-foreground pb-3">本次没有可核对的资产记录。</p>
      )}
    </details>
  );
}
