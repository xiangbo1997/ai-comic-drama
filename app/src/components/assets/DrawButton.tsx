"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  WRITING_BUTTON as button,
  WRITING_PRIMARY as primary,
} from "@/components/screenplay/writing-api";
import type { ImageQuote } from "@/services/assets/episode-make";
import { assetRequest } from "./asset-api";

const MAKE = "/api/assets/episode-make";

/** 出一张图：先报价，同意了才花积分。 */
export function DrawButton({
  assetId,
  variantId,
  label,
  disabled,
  onChanged,
  auto = false,
  derived = false,
}: {
  assetId: string;
  variantId?: string;
  label: string;
  disabled: boolean;
  onChanged: () => Promise<unknown>;
  /** 刚加好的，直接给出报价。 */
  auto?: boolean;
  /** 照着主图画，比单画一张贵。 */
  derived?: boolean;
}) {
  const client = useQueryClient();
  const operation = useRef("");
  const ask = useMutation({
    mutationFn: () =>
      assetRequest<ImageQuote>(MAKE, {
        action: "quote-image",
        assetId,
        variantId,
      }),
    onSuccess: () => {
      operation.current = crypto.randomUUID();
    },
  });
  const make = useMutation({
    mutationFn: (token: string) =>
      assetRequest(MAKE, {
        action: "make-image",
        assetId,
        variantId,
        token,
        operationId: operation.current,
      }),
    onSettled: async () => {
      ask.reset();
      void client.invalidateQueries({ queryKey: ["credits"] });
      await onChanged();
    },
  });
  const { mutate: request } = ask;
  const asked = useRef(false);
  useEffect(() => {
    if (!auto || asked.current) return;
    asked.current = true;
    request();
  }, [auto, request]);
  const quote = ask.data;
  const error = ask.error ?? make.error;
  return (
    <>
      {!quote && (
        <button
          type="button"
          className={`${button} min-h-10`}
          disabled={disabled || ask.isPending}
          onClick={() => {
            make.reset();
            ask.mutate();
          }}
        >
          {ask.isPending ? "正在算价钱…" : label}
        </button>
      )}
      {quote && (
        <div className="bg-primary/10 w-full space-y-2 rounded-lg p-3 text-sm">
          <p>
            出 1 张，<strong>花 {quote.total} 积分</strong>。你有{" "}
            {quote.credits} 积分。
            {derived && "要照着主图画，比单画一张贵。"}
            {quote.items.some(({ redraw }) => redraw) && "旧图会留着。"}
            <span className="text-muted-foreground block text-xs">
              用 {quote.model} 出图，
              <Link className="underline" href="/settings/ai-models#image">
                换模型
              </Link>
            </span>
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={`${button} min-h-10`}
              disabled={make.isPending}
              onClick={() => ask.reset()}
            >
              先不出
            </button>
            {quote.credits < quote.total ? (
              <Link
                className={`${primary} inline-flex min-h-10 items-center`}
                href="/credits"
              >
                积分不够，去看积分
              </Link>
            ) : (
              <button
                type="button"
                className={`${primary} min-h-10`}
                disabled={make.isPending}
                onClick={() => make.mutate(quote.token)}
              >
                {make.isPending ? "正在提交…" : "同意，出图"}
              </button>
            )}
          </div>
        </div>
      )}
      {error && (
        <p role="alert" className="text-destructive w-full text-sm">
          {error.message}{" "}
          {/模型/u.test(error.message) && (
            <Link className="underline" href="/settings/ai-models">
              去模型配置
            </Link>
          )}
        </p>
      )}
    </>
  );
}
