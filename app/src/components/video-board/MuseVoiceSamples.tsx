"use client";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import type {
  MuseVoiceSample,
  MuseVoiceSpeaker,
} from "@/lib/muse-voice-samples";

type Quote = {
  voices: Array<{
    assetId: string;
    name: string;
    voiceName?: string;
    cost: number;
    issue?: string;
    media?: MuseVoiceSample["media"];
  }>;
  total: number;
};

async function post<T>(endpoint: string, body: unknown): Promise<T> {
  const response = await fetch(endpoint + "/voice-samples", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(180_000),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "请求失败，请重试。");
  return data as T;
}

/** 给说话的角色配声音样本：先报价，确认后逐个合成，再挂到对应卡片。 */
export function MuseVoiceSamples({
  endpoint,
  speakers,
  disabled,
  onAttach,
}: {
  endpoint: string;
  speakers: MuseVoiceSpeaker[];
  disabled: boolean;
  onAttach: (samples: MuseVoiceSample[]) => {
    attached: number;
    skipped: string[];
  };
}) {
  const [quote, setQuote] = useState<Quote>();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [result, setResult] = useState<{
    attached: number;
    skipped: string[];
  }>();
  if (!speakers.length && !result) return null;
  const cardsOf = (assetId: string) =>
    speakers.find((s) => s.assetId === assetId)?.cards ?? 0;
  const usable = quote?.voices.filter((v) => !v.issue) ?? [];

  async function check() {
    setBusy("正在核对音色和价格…");
    setError("");
    setResult(undefined);
    try {
      setQuote(
        await post<Quote>(endpoint, {
          action: "quote",
          assetIds: speakers.map((s) => s.assetId).slice(0, 50),
        })
      );
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy("");
    }
  }
  async function confirm() {
    setError("");
    const samples: MuseVoiceSample[] = [];
    try {
      for (const voice of usable) {
        if (!voice.media) setBusy("正在合成" + voice.name + "的声音样本…");
        const media =
          voice.media ??
          (
            await post<MuseVoiceSample>(endpoint, {
              action: "create",
              assetId: voice.assetId,
              expectedCost: voice.cost,
            })
          ).media;
        samples.push({ assetId: voice.assetId, media });
      }
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      // 已经合成的先挂上，失败的下次再补，不会重复扣积分。
      if (samples.length) setResult(onAttach(samples));
      setQuote(undefined);
      setBusy("");
    }
  }
  return (
    <section
      aria-label="角色声音样本"
      className="border-border bg-card space-y-3 rounded-xl border p-4 text-sm"
    >
      <h2 className="font-semibold">角色声音样本</h2>
      {speakers.length > 0 && (
        <p className="text-muted-foreground text-xs leading-5">
          {speakers.length} 个说话的角色还没有声音样本：
          {speakers.map((s) => s.name).join("、")}
          。样本随卡片交给 Muse
          参考，但试拍中成片嗓音没有明显靠近样本，建议先给一条试听。声音要统一时用后期配音。
        </p>
      )}
      {!quote && speakers.length > 0 && (
        <Button
          size="sm"
          variant="outline"
          disabled={disabled || !!busy}
          onClick={check}
        >
          给说话的角色配声音样本
        </Button>
      )}
      {quote && (
        <>
          <ul className="space-y-1">
            {quote.voices.map((v) => (
              <li key={v.assetId}>
                {v.name || speakers.find((s) => s.assetId === v.assetId)?.name}
                {v.voiceName && "，" + v.voiceName}，{cardsOf(v.assetId)} 张卡，
                {v.issue ? (
                  <span className="text-destructive">{v.issue}</span>
                ) : v.media ? (
                  "已有样本"
                ) : v.cost ? (
                  v.cost + " 积分"
                ) : (
                  "和前面的角色同音色"
                )}
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              disabled={disabled || !!busy || !usable.length}
              onClick={confirm}
            >
              {quote.total
                ? "合成并挂上，" + quote.total + " 积分"
                : "挂到对应卡片"}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={!!busy}
              onClick={() => setQuote(undefined)}
            >
              取消
            </Button>
          </div>
        </>
      )}
      {busy && <p role="status">{busy}</p>}
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      {result && (
        <div role="status" className="space-y-1">
          <p>已挂上 {result.attached} 处，请保存画板。</p>
          {result.skipped.map((text) => (
            <p key={text} className="text-muted-foreground text-xs">
              {text}
            </p>
          ))}
        </div>
      )}
    </section>
  );
}
