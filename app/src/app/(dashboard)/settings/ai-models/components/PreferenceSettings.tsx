"use client";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import type { Preference } from "./types";
import { useToast } from "@/components/ui/toast";

interface PreferenceSettingsProps {
  preference: Preference;
}

export function PreferenceSettings({ preference }: PreferenceSettingsProps) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [mode, setMode] = useState(preference.concurrencyMode);
  const [maxConcurrent, setMaxConcurrent] = useState(preference.maxConcurrent);
  const [saving, setSaving] = useState(false);

  const savePreference = async () => {
    setSaving(true);
    try {
      const response = await fetch("/api/ai-models/preferences", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ concurrencyMode: mode, maxConcurrent }),
      });
      if (!response.ok) throw new Error("保存失败");
      queryClient.invalidateQueries({ queryKey: ["ai-preferences"] });
      toast.success("已保存");
    } catch {
      toast.error("保存失败");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <div>
        <label className="text-muted-foreground mb-2 block text-sm">
          一次生成多张时
        </label>
        <div className="flex flex-wrap gap-4">
          <label className="flex cursor-pointer items-center gap-2">
            <input
              type="radio"
              name="mode"
              checked={mode === "SERIAL"}
              onChange={() => setMode("SERIAL")}
              className="border-border bg-secondary text-primary h-4 w-4"
            />
            <span className="text-foreground">一张接一张</span>
          </label>
          <label className="flex cursor-pointer items-center gap-2">
            <input
              type="radio"
              name="mode"
              checked={mode === "PARALLEL"}
              onChange={() => setMode("PARALLEL")}
              className="border-border bg-secondary text-primary h-4 w-4"
            />
            <span className="text-foreground">同时生成，更快</span>
          </label>
        </div>
      </div>

      {mode === "PARALLEL" && (
        <div>
          <label className="text-muted-foreground mb-2 block text-sm">
            最多同时几张
          </label>
          <select
            value={maxConcurrent}
            onChange={(e) => setMaxConcurrent(Number(e.target.value))}
            className="bg-secondary text-foreground focus:ring-primary rounded-lg px-4 py-2 focus:ring-2 focus:outline-none"
          >
            {[1, 2, 3, 4, 5].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </div>
      )}

      <button
        onClick={savePreference}
        disabled={saving}
        className="bg-primary text-primary-foreground hover:bg-primary/90 flex items-center gap-2 rounded-lg px-4 py-2 transition disabled:opacity-50"
      >
        {saving && <Loader2 size={16} className="animate-spin" />}
        保存设置
      </button>
    </div>
  );
}
