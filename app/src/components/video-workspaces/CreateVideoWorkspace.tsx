"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import {
  videoWorkspaceModules,
  type VideoWorkspaceKind,
} from "@/lib/video-workspaces";

export function CreateVideoWorkspace({ kind }: { kind: VideoWorkspaceKind }) {
  const router = useRouter();
  const [title, setTitle] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const { item } = videoWorkspaceModules[kind];

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || !title.trim()) return;
    setPending(true);
    setError("");
    try {
      const response = await fetch(`/api/video-workspaces/${kind}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title }),
      });
      const data = await response.json();
      if (!response.ok || typeof data.id !== "string")
        throw new Error(data.error || "创建失败，请重试。");
      router.push(`/${kind}/${encodeURIComponent(data.id)}`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "创建失败，请重试。");
      setPending(false);
    }
  }

  return (
    <form className="space-y-2" onSubmit={(event) => void submit(event)}>
      <p className="flex flex-wrap items-end gap-3">
        <label className="grid w-full max-w-sm gap-1 text-sm">
          {item}名称
          <input
            required
            maxLength={120}
            disabled={pending}
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            className="border-input bg-background h-10 rounded-md border px-3"
          />
        </label>
        <Button
          type="submit"
          disabled={!title.trim() || pending}
          aria-busy={pending}
        >
          {pending ? `正在创建${item}…` : `创建${item}`}
        </Button>
      </p>
      {error && (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
    </form>
  );
}
