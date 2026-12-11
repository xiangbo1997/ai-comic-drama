"use client";
import { useEffect, useState } from "react";
import {
  MarketGuidanceZ,
  type MarketGuidance as Report,
} from "@/lib/market-guidance";
export function MarketGuidance() {
  const [report, setReport] = useState<Report | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function load() {
    const response = await fetch("/api/market-guidance");
    if (!response.ok) throw new Error("市场参考读取失败");
    const data = await response.json();
    const parsed = MarketGuidanceZ.safeParse(data.report);
    setReport(parsed.success ? parsed.data : null);
  }
  useEffect(() => {
    let active = true;
    fetch("/api/market-guidance")
      .then(async (response) => {
        if (!response.ok) throw new Error("市场参考读取失败");
        const data = await response.json();
        const parsed = MarketGuidanceZ.safeParse(data.report);
        if (active) setReport(parsed.success ? parsed.data : null);
      })
      .catch(() => {
        if (active) setError("市场参考暂不可读");
      });
    return () => {
      active = false;
    };
  }, []);
  async function refresh() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/market-guidance", { method: "POST" });
      const data = await response.json();
      if (!response.ok || data.status === "FAILED")
        throw new Error(data.error || "市场参考刷新失败");
      await load();
      if (data.status === "PROCESSING")
        setError("已有刷新正在执行，稍后可再次查看");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "刷新失败");
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="border-border rounded-lg border p-2 text-xs">
      <summary>市场参考 · 按日更新，保留你的选择</summary>
      <div className="mt-2 space-y-2">
        <p>
          定期更新的是公开研究资料与创作参考，不是自动训练模型；题材档位来自历史资料，不能当作实时热度。
        </p>
        <button
          type="button"
          disabled={busy}
          onClick={refresh}
          className="bg-secondary rounded px-3 py-2"
        >
          {busy ? "正在核对公开来源…" : "获取/查看今日参考"}
        </button>
        {error && <p role="status">{error}</p>}
        {report ? (
          <>
            <p>
              {report.status === "STALE"
                ? "参考已过期，请刷新"
                : report.summary}{" "}
              · 采集 {report.observedAt}
            </p>
            {report.observations.map((item) => (
              <div key={item.label}>
                <strong>{item.label}</strong>
                <p>原文：{item.quote}</p>
                <p>
                  来源日期：{item.publishedAt || "未知"} ·{" "}
                  <a
                    href={item.sourceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="underline"
                  >
                    {item.sourceTitle}
                  </a>
                </p>
              </div>
            ))}
            {report.limitations.map((line) => (
              <p key={line} className="text-muted-foreground">
                {line}
              </p>
            ))}
          </>
        ) : (
          <p>
            尚无市场参考。首次获取后，每日更新公开资料；不自动替换风格和题材。
          </p>
        )}
      </div>
    </details>
  );
}
