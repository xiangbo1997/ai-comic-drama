"use client";
import { useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import type { WritingAuthorSnapshot } from "@/lib/screenplay/types";
import {
  writingRequest,
  WRITING_BUTTON,
  WRITING_PRIMARY,
  WRITING_INPUT,
} from "./writing-api";

export function WritingAuthors({
  authors,
  onClose,
  onRefresh,
}: {
  authors: WritingAuthorSnapshot[];
  onClose: () => void;
  onRefresh: () => Promise<unknown>;
}) {
  const [selected, setSelected] = useState<WritingAuthorSnapshot | null>(null);
  const [name, setName] = useState("");
  const [profile, setProfile] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const save = async () => {
    setSaving(true);
    setError("");
    try {
      await writingRequest(
        selected
          ? `/api/writing-authors/${selected.id}`
          : "/api/writing-authors",
        {
          name,
          profile,
          ...(selected ? { expectedVersion: selected.version } : {}),
        },
        selected ? "PATCH" : "POST"
      );
      await onRefresh();
      setSelected(null);
      setName("");
      setProfile("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "作者保存失败");
    } finally {
      setSaving(false);
    }
  };
  const remove = async (author: WritingAuthorSnapshot) => {
    setSaving(true);
    setError("");
    try {
      await writingRequest(`/api/writing-authors/${author.id}`, {}, "DELETE");
      await onRefresh();
      if (selected?.id === author.id) {
        setSelected(null);
        setName("");
        setProfile("");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "移除未完成");
    } finally {
      setSaving(false);
    }
  };
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>管理我的作者</DialogTitle>
          <DialogDescription>
            作者是你自己的写作技法设定。任务保留选用时的版本，不凭作者名假称学会某个人的作品。
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          {authors.map((a) => (
            <div
              className="border-border flex items-center justify-between gap-2 rounded-lg border p-3"
              key={a.id}
            >
              <div>
                <p className="text-sm font-medium">{a.name}</p>
                <p className="text-muted-foreground text-xs">
                  版本 {a.version}
                </p>
              </div>
              <div className="flex gap-2">
                <button
                  className={WRITING_BUTTON}
                  disabled={saving}
                  onClick={() => {
                    setSelected(a);
                    setName(a.name);
                    setProfile(a.profile);
                  }}
                >
                  编辑
                </button>
                <button
                  className={WRITING_BUTTON}
                  disabled={saving}
                  onClick={() => {
                    setSelected(null);
                    setName(`${a.name}（副本）`);
                    setProfile(a.profile);
                  }}
                >
                  复制
                </button>
                <button
                  className={WRITING_BUTTON}
                  disabled={saving}
                  onClick={() => void remove(a)}
                >
                  移除
                </button>
              </div>
            </div>
          ))}
        </div>
        <h3 className="text-sm font-medium">
          {selected ? `编辑 ${selected.name}` : "新增作者策略"}
        </h3>
        <label className="text-sm">
          作者名称
          <input
            aria-label="作者名称"
            className={`${WRITING_INPUT} mt-2`}
            value={name}
            maxLength={100}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <label className="text-sm">
          写作技法与偏好
          <textarea
            aria-label="写作技法与偏好"
            className={`${WRITING_INPUT} mt-2 min-h-44 leading-relaxed`}
            placeholder="适合的题材、结构节奏、对白习惯、可见动作和道具偏好、避免的表达，以及你自己的示例片段。"
            value={profile}
            maxLength={12000}
            onChange={(e) => setProfile(e.target.value)}
          />
        </label>
        {error && (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <button className={WRITING_BUTTON} onClick={onClose}>
            完成
          </button>
          <button
            className={WRITING_PRIMARY}
            disabled={saving || !name.trim() || !profile.trim()}
            onClick={() => void save()}
          >
            {saving ? "保存中…" : "保存作者"}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
