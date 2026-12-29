"use client";

import { lazy, Suspense, useRef, useState } from "react";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import type { CreationReceipt } from "@/lib/creation-conversation";

const Board = lazy(async () => ({
  default: (await import("@/components/video-board/VideoBoardWorkspace"))
    .VideoBoardWorkspace,
}));
const Timeline = lazy(async () => ({
  default: (await import("@/app/(dashboard)/editor/[id]/video-edit/workspace"))
    .VideoEditWorkspace,
}));

export function DirectorScreening({
  board,
  refresh,
}: {
  board: NonNullable<CreationReceipt["episodeBoard"]>;
  refresh: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const area = useRef<HTMLDivElement>(null);
  function switchView(next: boolean) {
    // 留住未提交的逐镜核对意见，切换时停止上一个视图里的播放。
    area.current
      ?.querySelectorAll("video, audio")
      .forEach((el) => (el as HTMLMediaElement).pause());
    setEditing(next);
  }
  return (
    <Dialog
      onOpenChange={(open) => {
        if (open) setEditing(false);
        else refresh();
      }}
    >
      <DialogTrigger asChild>
        <button
          type="button"
          className="my-2 mr-2 min-h-11 rounded-md border border-sky-800 px-3 text-sky-200"
        >
          审看第 {board.episode} 集并剪辑
        </button>
      </DialogTrigger>
      <DialogContent
        className="flex h-dvh max-w-none flex-col gap-0 rounded-none border-0 p-0 sm:max-w-none"
        showCloseButton={false}
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-1">
          <DialogTitle className="text-base">
            第 {board.episode} 集 · {editing ? "剪辑与导出" : "审片"}
          </DialogTitle>
          <DialogDescription className="sr-only">
            读取本集当前画板和已采用的片段。关闭前请保存修改。
          </DialogDescription>
          <div className="flex gap-3 text-sm">
            {editing && (
              <button
                type="button"
                className="text-primary min-h-11"
                onClick={() => switchView(false)}
              >
                返回审片
              </button>
            )}
            <DialogClose className="min-h-11 underline underline-offset-4">
              返回对话
            </DialogClose>
          </div>
        </div>
        <div ref={area} className="flex min-h-0 flex-1 flex-col">
          <div
            hidden={editing}
            className="min-h-0 flex-1 overflow-auto overscroll-contain"
          >
            <Suspense
              fallback={
                <p className="p-4" role="status">
                  正在打开本集审片工具…
                </p>
              }
            >
              <Board
                projectId={board.projectId}
                onEdit={() => switchView(true)}
                editing={editing}
              />
            </Suspense>
          </div>
          {editing && (
            <div className="min-h-0 flex-1 overflow-auto overscroll-contain">
              <Suspense
                fallback={
                  <p className="p-4" role="status">
                    正在打开剪辑台…
                  </p>
                }
              >
                <Timeline projectId={board.projectId} director />
              </Suspense>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
