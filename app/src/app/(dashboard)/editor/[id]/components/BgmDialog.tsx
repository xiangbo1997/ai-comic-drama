"use client";

import { useState } from "react";
import {
  DEFAULT_BACKGROUND_MUSIC,
  type BackgroundMusic,
} from "@/types/export-style";
import { BgmPanel } from "./BgmPanel";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";

/**
 * 配乐 / 背景音乐弹窗（全片单条主 BGM）。
 * 本地 draft state 即时响应编辑，点「完成」才一次性保存——
 * 与水印/字幕样式弹窗同模式，避免每次 onChange 都 PATCH。
 */
export function BgmDialog({
  initialValue,
  initialAutoSegments,
  projectId,
  automatic = true,
  onSave,
  onClose,
}: {
  initialValue?: BackgroundMusic;
  /** 分段自动配乐当前值（存 generationParams.autoBgmSegments，缺省即开） */
  initialAutoSegments?: boolean;
  projectId: string;
  /** 能不能跟着剧情自动换曲子 */
  automatic?: boolean;
  onSave: (backgroundMusic: BackgroundMusic, autoBgmSegments: boolean) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<BackgroundMusic>(
    initialValue ?? DEFAULT_BACKGROUND_MUSIC
  );
  // 缺省即开，与导出端 `!== false` 判据同源
  const [autoSegments, setAutoSegments] = useState<boolean>(
    initialAutoSegments !== false
  );

  const silent = draft.enabled && !draft.url && !(automatic && autoSegments);

  // 组件仅在父级为真时挂载，故恒为打开；关闭统一走 onClose。
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="flex max-h-[85vh] max-w-lg flex-col p-0">
        <DialogHeader className="border-border shrink-0 border-b px-5 py-4 text-left">
          <DialogTitle>配乐</DialogTitle>
          <DialogDescription className="sr-only">
            给整集加背景音乐
          </DialogDescription>
        </DialogHeader>
        <div className="overflow-y-auto p-5">
          <BgmPanel
            value={draft}
            onChange={setDraft}
            projectId={projectId}
            autoSegments={autoSegments}
            onAutoSegmentsChange={automatic ? setAutoSegments : undefined}
          />
        </div>
        <DialogFooter className="border-border shrink-0 justify-end gap-2 border-t px-5 py-3 sm:items-center">
          {silent && (
            <p
              role="status"
              className="text-sm text-amber-700 dark:text-amber-300"
            >
              还没选曲子。选一首，或者把配乐关掉。
            </p>
          )}
          <button
            onClick={onClose}
            className="hover:bg-secondary min-h-11 rounded-lg px-4 text-sm"
          >
            取消
          </button>
          <button
            disabled={silent}
            onClick={() => {
              onSave(draft, autoSegments);
              onClose();
            }}
            className="bg-primary text-primary-foreground hover:bg-primary/90 min-h-11 rounded-lg px-4 text-sm disabled:opacity-50"
          >
            完成
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
