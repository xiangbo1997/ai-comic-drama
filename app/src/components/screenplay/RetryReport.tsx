"use client";
import { useState } from "react";
import { writingRequest } from "./writing-api";
export function RetryReport({ ticket }: { ticket: string }) {
  const [state, setState] = useState("");
  return (
    <button
      type="button"
      className="rounded border border-sky-400/50 px-3 py-1 text-sky-200"
      disabled={state === "正在提交读稿…" || state === "已提交，等待读稿意见"}
      onClick={async () => {
        setState("正在提交读稿…");
        try {
          await writingRequest(
            "/api/creation-agent/conversation",
            { retryReport: ticket },
            "PATCH"
          );
          setState("已提交，等待读稿意见");
        } catch {
          setState("请核对最新回报，重新读稿");
        }
      }}
    >
      {state || "重新读稿"}
    </button>
  );
}
