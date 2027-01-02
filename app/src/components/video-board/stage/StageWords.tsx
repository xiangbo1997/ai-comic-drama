"use client";

import { useEffect, useRef, useState } from "react";
import { assetRequest } from "@/components/assets/asset-api";
import { WRITING_PRIMARY as primary } from "@/components/screenplay/writing-api";
import type { DirectorStage } from "@/lib/director-stage";
import type { VideoBoardCard } from "@/lib/video-board";

const EXAMPLES = [
  "客厅，桌子在中间，一个人坐左边，一个人站门口",
  "沙发往左挪一点，镜头拍全景",
];
type Answer = {
  stage: DirectorStage;
  changed: boolean;
  missing: string[];
  guessed: string[];
};

/** 用一句话搭场景，或者在现在的基础上接着改。 */
export function StageWords({
  endpoint,
  card,
  stage,
  index,
  onChange,
}: {
  endpoint: string;
  card: VideoBoardCard;
  stage: DirectorStage;
  index: number;
  onChange: (stage: DirectorStage) => void;
}) {
  const [words, setWords] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string; bad?: boolean }>();
  const latest = useRef(stage);
  useEffect(() => {
    latest.current = stage;
  }, [stage]);
  const closed = useRef(false);
  useEffect(() => {
    closed.current = false;
    return () => {
      closed.current = true;
    };
  }, []);

  async function run() {
    const said = words.trim();
    if (!said || busy) return;
    setBusy(true);
    setNote(undefined);
    try {
      const done = await assetRequest<Answer>(endpoint + "/stage-words", {
        card,
        stage,
        shot: index,
        words: said,
      });
      if (closed.current) return;
      if (latest.current !== stage) {
        setNote({
          text: "等的时候你又动了摆位，这句话没有用上。再点一次就按现在的来。",
          bad: true,
        });
        return;
      }
      if (done.changed) {
        onChange(done.stage);
        setWords("");
      }
      setNote({
        bad: !done.changed,
        text: [
          done.changed
            ? "摆好了。不满意可以撤销，或者接着说怎么改。"
            : "什么都没改。",
          done.guessed.length &&
            `${done.guessed.join("、")}是按这个地方加的，不要可以删掉。`,
          done.missing.length && `没做到的：${done.missing.join("；")}`,
        ]
          .filter(Boolean)
          .join(""),
      });
    } catch (cause) {
      if (!closed.current)
        setNote({
          text:
            cause instanceof Error ? cause.message : "没有成功，请再试一次。",
          bad: true,
        });
    } finally {
      if (!closed.current) setBusy(false);
    }
  }
  return (
    <form
      aria-label="一句话搭场景"
      className="border-border border-b px-3 py-2"
      onSubmit={(event) => {
        event.preventDefault();
        void run();
      }}
    >
      <div className="flex gap-2">
        <input
          aria-label="一句话说怎么摆"
          className="bg-background border-border min-h-10 min-w-0 flex-1 rounded-lg border px-3 text-sm"
          maxLength={500}
          value={words}
          placeholder={`说一句就摆好，比如：${card.stage ? EXAMPLES[1] : EXAMPLES[0]}`}
          onChange={(event) => setWords(event.target.value)}
        />
        <button
          type="submit"
          className={`${primary} shrink-0`}
          disabled={busy || !words.trim()}
        >
          {busy ? "正在摆…" : "照这样摆"}
        </button>
      </div>
      {note && (
        <p
          role={note.bad ? "alert" : "status"}
          className={`mt-1.5 text-sm ${note.bad ? "text-destructive" : "text-primary"}`}
        >
          {note.text}
        </p>
      )}
    </form>
  );
}
