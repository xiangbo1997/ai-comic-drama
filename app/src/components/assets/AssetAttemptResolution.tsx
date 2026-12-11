"use client";
import { useState } from "react";
import type { AssetPlanSnapshot } from "@/lib/assets/types";
import { Button } from "@/components/ui/button";
import { ASSET_INPUT, assetRequest } from "./asset-api";

export function AssetAttemptResolution({
  plan,
  onRefresh,
}: {
  plan: AssetPlanSnapshot;
  onRefresh: () => Promise<void>;
}) {
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const attempts = plan.jobs
    .flatMap((j) => j.attempts)
    .filter((a) => a.status.toLowerCase() === "unknown");
  async function resolve(
    id: string,
    outcome: "keep_unknown" | "confirmed_failed"
  ) {
    setBusy(true);
    setError("");
    try {
      await assetRequest(
        `/api/asset-attempts/${encodeURIComponent(id)}/resolve-unknown`,
        { outcome, note: notes[id]?.trim() }
      );
      await onRefresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "核对记录未保存");
    } finally {
      setBusy(false);
    }
  }
  if (!attempts.length) return null;
  return (
    <div className="space-y-3 text-xs" aria-label="分镜未知调用核对">
      {attempts.map((attempt) => (
        <div
          key={attempt.id}
          className="space-y-2 rounded-lg bg-amber-500/10 p-3"
        >
          <p>
            调用结果未知，请先核对供应商任务与账单；记录核对不会自动重发或承诺退款。
          </p>
          <label>
            核对说明
            <textarea
              className={`${ASSET_INPUT} mt-1`}
              value={notes[attempt.id] ?? ""}
              maxLength={1000}
              onChange={(e) =>
                setNotes((old) => ({ ...old, [attempt.id]: e.target.value }))
              }
            />
          </label>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={busy || !notes[attempt.id]?.trim()}
              onClick={() => void resolve(attempt.id, "keep_unknown")}
            >
              保存待核对记录
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={busy || !notes[attempt.id]?.trim()}
              onClick={() => void resolve(attempt.id, "confirmed_failed")}
            >
              确认未生成并记录
            </Button>
          </div>
        </div>
      ))}
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
