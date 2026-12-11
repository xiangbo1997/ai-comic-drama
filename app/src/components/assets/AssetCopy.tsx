"use client";
import { useState } from "react";
import type { AssetSnapshot } from "@/lib/assets/types";
import { Button } from "@/components/ui/button";
import { ASSET_INPUT, assetRequest, assetUrl } from "./asset-api";

export function AssetCopy({
  asset,
  disabled,
}: {
  asset: AssetSnapshot;
  disabled: boolean;
}) {
  const [name, setName] = useState(`${asset.name} 副本`);
  const [operationId, setOperationId] = useState(() => crypto.randomUUID());
  const [created, setCreated] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function copy() {
    setBusy(true);
    setError("");
    try {
      const result = await assetRequest<AssetSnapshot>(
        assetUrl(asset.id) + "/copy",
        { name: name.trim(), operationId }
      );
      setCreated(result.id);
      setOperationId(crypto.randomUUID());
    } catch (e) {
      setError(e instanceof Error ? e.message : "复制设定未完成");
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="border-border space-y-3 border-t pt-3 text-xs">
      <summary className="cursor-pointer">复制设定为独立身份</summary>
      <p>
        新身份只复制已保存设定并保留来源；参考图需重新准备。两只同款剧情实物可直接采用为两个作品实例。
      </p>
      <label className="block">
        新资产名称
        <input
          className={`${ASSET_INPUT} mt-1`}
          value={name}
          maxLength={120}
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      <Button
        size="sm"
        variant="outline"
        disabled={disabled || busy || !name.trim()}
        onClick={() => void copy()}
      >
        复制为独立资产
      </Button>
      {created && (
        <a
          className="text-primary block underline"
          href={`/assets?assetId=${encodeURIComponent(created)}`}
        >
          查看新资产
        </a>
      )}
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
    </details>
  );
}
