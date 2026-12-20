"use client";

import { useState } from "react";

export function VideoBoardImage({
  src,
  alt,
  className,
  loading,
}: {
  src: string;
  alt: string;
  className: string;
  loading?: "lazy" | "eager";
}) {
  const [failed, setFailed] = useState<string>();
  if (failed === src)
    return (
      <span
        role="img"
        aria-label={alt || "缩略图加载失败"}
        title="缩略图加载失败，请刷新素材或重新选图。"
        className={`bg-muted text-muted-foreground inline-grid place-items-center border border-dashed text-xs ${className}`}
      >
        缺图
      </span>
    );
  return (
    <img
      src={src}
      alt={alt}
      loading={loading}
      className={className}
      onError={() => setFailed(src)}
    />
  );
}
