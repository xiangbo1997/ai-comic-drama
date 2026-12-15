"use client";

import { useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Download, Loader2, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ASSET_FILE_LIMIT, ASSET_FILE_URL } from "@/lib/assets/file";
import type { AssetSnapshot } from "@/lib/assets/types";

async function checkedResponse(response: Response) {
  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    throw new Error(payload?.error ?? "资产文件操作未完成，请重试。");
  }
  return response;
}

export function AssetFileActions({
  asset,
  disabled,
}: {
  asset?: AssetSnapshot;
  disabled: boolean;
}) {
  const client = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<{ file: File; operationId: string }>();
  const [error, setError] = useState("");
  const write = useMutation({
    mutationFn: async (selected: NonNullable<typeof file>) => {
      const params = new URLSearchParams({ operationId: selected.operationId });
      const response = await checkedResponse(
        await fetch(`${ASSET_FILE_URL}?${params}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: selected.file,
        })
      );
      const result: { data: { items: { id: string }[] } } =
        await response.json();
      return result.data.items.length;
    },
    onSuccess: () => {
      setFile(undefined);
      void client.invalidateQueries({ queryKey: ["assets"] });
    },
  });
  const download = useMutation({
    mutationFn: async (selected: typeof asset) => {
      const url = selected
        ? `${ASSET_FILE_URL}?id=${encodeURIComponent(selected.id)}`
        : ASSET_FILE_URL;
      const response = await checkedResponse(await fetch(url));
      const fileUrl = URL.createObjectURL(await response.blob());
      const anchor = document.createElement("a");
      anchor.href = fileUrl;
      anchor.download = selected
        ? `${selected.name}.assets.json`
        : "资产库.assets.json";
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(fileUrl), 1000);
    },
  });
  const busy = write.isPending || download.isPending;
  return (
    <div className="min-w-0 space-y-1">
      <div className="flex flex-wrap items-center gap-2">
        <input
          ref={input}
          type="file"
          accept=".json,application/json"
          aria-label="选择资产文件"
          className="hidden"
          onChange={(event) => {
            const selected = event.target.files?.[0];
            event.target.value = "";
            if (!selected) return;
            write.reset();
            download.reset();
            setError("");
            setFile(undefined);
            if (selected.size > ASSET_FILE_LIMIT) {
              setError("资产文件需小于 32 MB。");
              return;
            }
            setFile({ file: selected, operationId: crypto.randomUUID() });
          }}
        />
        <Button
          size="sm"
          variant="outline"
          disabled={disabled || busy}
          onClick={() => input.current?.click()}
        >
          <Upload size={15} /> 选择资产文件
        </Button>
        {file && (
          <Button
            size="sm"
            variant="outline"
            disabled={disabled || busy}
            aria-busy={write.isPending || undefined}
            onClick={() => write.mutate(file)}
          >
            {write.isPending && <Loader2 size={15} className="animate-spin" />}
            {write.isPending ? "正在导入资产…" : "导入资产"}
          </Button>
        )}
        <Button
          size="sm"
          variant="outline"
          disabled={disabled || busy}
          aria-busy={download.isPending || undefined}
          onClick={() => download.mutate(asset)}
        >
          {download.isPending ? (
            <Loader2 size={15} className="animate-spin" />
          ) : (
            <Download size={15} />
          )}
          {download.isPending
            ? "正在下载资产…"
            : asset
              ? "下载当前资产"
              : "下载资产库"}
        </Button>
      </div>
      {file && (
        <p className="text-muted-foreground text-sm break-all">
          {file.file.name}
        </p>
      )}
      {write.isSuccess && (
        <p role="status" className="text-sm">
          已导入 {write.data} 项资产。
        </p>
      )}
      {(error || write.error || download.error) && (
        <p role="alert" className="text-destructive text-sm">
          {error || write.error?.message || download.error?.message}
        </p>
      )}
    </div>
  );
}
