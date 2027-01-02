"use client";

import { useEffect, useRef, useState } from "react";
import {
  inspectVideoBoardContinuity,
  type ContinuityReview,
} from "@/lib/video-board-continuity";
import { VideoBoardContinuity } from "./VideoBoardContinuity";
import { ChevronLeft, ChevronRight, Users, Video } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { VideoBoardCard } from "@/lib/video-board";
import {
  VIDEO_BOARD_MAX_SHOTS,
  axisLabels,
  directedSeconds,
  directionFields,
  videoBoardDirectionIssue,
  videoBoardShotSections,
  type VideoBoardDirection,
  type VideoBoardShot,
} from "@/lib/video-board-direction";

const cameraOptions = {
  size: ["大远景", "远景", "全景", "中景", "中近景", "近景", "特写", "大特写"],
  position: [
    "平视",
    "低机位仰拍",
    "高机位俯拍",
    "过肩",
    "主观视角",
    "正顶俯拍",
  ],
  movement: [
    "固定",
    "缓推",
    "缓拉",
    "横移跟拍",
    "摇镜",
    "环绕",
    "升降",
    "手持跟拍",
  ],
  lens: [
    "18mm 广角",
    "24mm 广角",
    "35mm",
    "50mm 标准",
    "85mm 人像",
    "135mm 长焦",
    "微距",
  ],
  composition: [
    "三分构图",
    "中心构图",
    "对称构图",
    "前景遮挡",
    "框中框",
    "纵深构图",
  ],
  focus: ["前景清晰，背景虚化", "前景转焦至背景", "深焦"],
  light: ["自然侧光", "柔和逆光", "硬光", "低调光", "高调光", "轮廓光"],
};
const inputClass =
  "bg-background mt-1 min-h-10 w-full min-w-0 rounded-md border px-2 py-1.5 text-sm";

export function VideoBoardDirector({
  card,
  previousCard,
  checks,
  desk,
  onChange,
}: {
  card: VideoBoardCard;
  previousCard?: VideoBoardCard;
  checks: ContinuityReview[];
  /** 从“站位导演台”“拍摄导演台”按钮打开。 */
  desk?: { name: "blocking" | "camera"; at: number };
  onChange: (direction?: VideoBoardDirection) => void;
}) {
  const [selected, setSelected] = useState(0);
  const panel = useRef<HTMLDetailsElement>(null);
  const pro = useRef<HTMLDetailsElement>(null);
  const blockingField = useRef<HTMLTextAreaElement>(null);
  const cameraField = useRef<HTMLInputElement>(null);
  const source = videoBoardShotSections(card.prompt);
  const shots = card.direction?.shots ?? [];
  const count = Math.min(
    VIDEO_BOARD_MAX_SHOTS,
    Math.max(1, shots.length, source.length, card.shotSources?.length ?? 0)
  );
  const index = Math.min(selected, count - 1);
  const shot: VideoBoardShot = shots[index] ?? {};
  const origin = card.shotSources?.[index];
  const review = checks[index];
  const continuity = inspectVideoBoardContinuity(
    previousCard ? [previousCard, card] : [card]
  ).filter((note) => note.cardId === card.id && note.shotIndex === index);
  const conflict = review?.status === "FAIL" || continuity.length > 0;
  // 前后对不上时直接展开，作者才找得到为什么不能拍。改好了也不收起，免得正填着就没了。
  useEffect(() => {
    if (conflict && pro.current) pro.current.open = true;
  }, [conflict, index]);
  const total = directedSeconds(shots);
  const issue = videoBoardDirectionIssue(
    card.direction,
    card.duration,
    card.references
  );
  const pictures = card.references.filter((ref) => ref.type === "image");
  const ids = shot.referenceIds ?? [];
  const available = ids.filter((id) =>
    pictures.some((picture) => picture.id === id)
  );
  function jumpTo(field: HTMLTextAreaElement | HTMLInputElement | null) {
    if (!panel.current || !field) return;
    panel.current.open = true;
    field.focus({ preventScroll: true });
    field.scrollIntoView({ block: "center" });
  }

  const jump = useRef(jumpTo);
  useEffect(() => {
    jump.current = jumpTo;
  });
  useEffect(() => {
    if (desk)
      jump.current(
        desk.name === "blocking" ? blockingField.current : cameraField.current
      );
  }, [desk]);

  function padded(length: number) {
    return Array.from({ length }, (_, i) => shots[i] ?? {});
  }

  function patch(fields: Partial<VideoBoardShot>) {
    const next = padded(Math.max(shots.length, index + 1));
    next[index] = { ...shot, ...fields };
    onChange({ shots: next });
  }

  function remove() {
    const next = [...shots];
    // 清除中间镜头时保留对应正文的序号，防止后续镜头错配。
    if (shot.continuityPlan)
      next[index] = { continuityPlan: shot.continuityPlan };
    else if (
      (source.length || card.shotSources?.length) &&
      index < next.length - 1
    )
      next[index] = {};
    else next.splice(index, 1);
    onChange(next.length ? { shots: next } : undefined);
    if (!source.length) setSelected(Math.max(0, index - 1));
  }

  function notes(
    name: "intent" | "blocking" | "props" | "performance" | "cut",
    placeholder: string
  ) {
    return (
      <label className="block min-w-0 text-xs">
        {directionFields[name]}
        <textarea
          ref={name === "blocking" ? blockingField : undefined}
          rows={2}
          aria-label={directionFields[name]}
          value={shot[name] ?? ""}
          maxLength={
            name === "blocking" ? 12000 : name === "props" ? 6000 : 1200
          }
          className={inputClass}
          placeholder={placeholder}
          onChange={(event) => patch({ [name]: event.target.value })}
        />
      </label>
    );
  }

  return (
    <div className="relative">
      <details
        ref={panel}
        className="border-border min-w-0 rounded-lg border p-2.5"
      >
        <summary className="mr-32 min-h-9 cursor-pointer text-sm font-medium">
          站位和镜头
          <span className="text-muted-foreground block pl-3 text-xs font-normal">
            {shots.length
              ? `镜头 ${index + 1}/${count} · 已排 ${total}/${card.duration} 秒`
              : `${count} 个镜头，可以一个个调`}
          </span>
        </summary>
        <div className="mt-3 min-w-0 space-y-3 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              aria-label="上一镜头"
              disabled={!index}
              className="hover:bg-secondary grid size-9 place-items-center rounded-md disabled:opacity-30"
              onClick={() => setSelected(index - 1)}
            >
              <ChevronLeft size={16} />
            </button>
            <select
              aria-label="选择导演镜头"
              className="bg-background min-h-9 max-w-full rounded-md border px-2"
              value={index}
              onChange={(event) => setSelected(Number(event.target.value))}
            >
              {Array.from({ length: count }, (_, i) => (
                <option key={i} value={i}>
                  镜头 {i + 1}
                  {shots[i]?.seconds ? ` · ${shots[i].seconds} 秒` : ""}
                </option>
              ))}
            </select>
            <button
              type="button"
              aria-label="下一镜头"
              disabled={index + 1 >= count}
              className="hover:bg-secondary grid size-9 place-items-center rounded-md disabled:opacity-30"
              onClick={() => setSelected(index + 1)}
            >
              <ChevronRight size={16} />
            </button>
            <Button
              size="sm"
              variant="outline"
              disabled={count >= VIDEO_BOARD_MAX_SHOTS}
              onClick={() => {
                onChange({ shots: padded(count + 1) });
                setSelected(count);
              }}
            >
              添加镜头
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={!shots[index]}
              onClick={remove}
            >
              去掉这个镜头的设置
            </Button>
          </div>
          {source[index] && (
            <p className="bg-muted line-clamp-3 rounded p-2 text-xs leading-5 break-words whitespace-pre-wrap">
              {source[index]}
            </p>
          )}
          <p className="text-muted-foreground text-xs leading-5">
            不写就由模型自己安排。写了会一起发给模型。
          </p>
          {issue && (
            <p role="alert" className="text-destructive text-sm">
              {issue}
            </p>
          )}
          {notes("blocking", "例如阿宁站在画面左侧靠门，面向右，视线落在桌面")}
          <div className="grid min-w-0 grid-cols-2 gap-2">
            {(["size", "movement"] as const).map((name) => {
              const listId = `board-${card.id}-${name}`;
              return (
                <label className="min-w-0 text-xs" key={name}>
                  {directionFields[name]}
                  <input
                    ref={name === "size" ? cameraField : undefined}
                    className={inputClass}
                    aria-label={directionFields[name]}
                    value={shot[name] ?? ""}
                    maxLength={200}
                    list={listId}
                    placeholder="选择或输入"
                    onChange={(event) => patch({ [name]: event.target.value })}
                  />
                  <datalist id={listId}>
                    {cameraOptions[name].map((value) => (
                      <option key={value} value={value} />
                    ))}
                  </datalist>
                </label>
              );
            })}
          </div>
          {notes("performance", "例如停半拍，攥紧手心，再抬眼回答")}
          <fieldset className="min-w-0 space-y-1">
            <legend className="text-xs">这个镜头照哪几张图拍</legend>
            {pictures.length ? (
              <div className="flex flex-wrap gap-2">
                {pictures.map((ref) => (
                  <label
                    key={ref.id}
                    className="flex min-h-9 max-w-full items-center gap-2 rounded border px-2 text-xs"
                  >
                    <input
                      type="checkbox"
                      checked={ids.includes(ref.id)}
                      onChange={(event) =>
                        patch({
                          referenceIds: event.target.checked
                            ? [...ids, ref.id]
                            : ids.filter((id) => id !== ref.id),
                        })
                      }
                    />
                    <span className="min-w-0 break-all">
                      {ref.alias}
                      {ref.purpose ? ` · ${ref.purpose}` : ""}
                    </span>
                  </label>
                ))}
              </div>
            ) : (
              <p className="text-muted-foreground text-xs">
                先在“这一段用到的”里放图，再来选。
              </p>
            )}
            {available.length !== ids.length && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => patch({ referenceIds: available })}
              >
                去掉已经没有的图（{ids.length - available.length}）
              </Button>
            )}
          </fieldset>
          <details
            className="border-border space-y-3 rounded-md border p-2.5"
            ref={pro}
          >
            <summary className="cursor-pointer text-sm">
              专业设置
              <span className="text-muted-foreground ml-2 text-xs">
                都可以不填
              </span>
            </summary>
            <div className="mt-3 space-y-3">
              <div className="grid min-w-0 grid-cols-2 gap-2">
                <label className="min-w-0 text-xs">
                  镜头时长（秒）
                  <input
                    type="number"
                    min={0.001}
                    step={0.001}
                    max={60}
                    aria-label="镜头时长（秒）"
                    value={shot.seconds ?? ""}
                    placeholder="自动"
                    className={inputClass}
                    onChange={(event) =>
                      patch({
                        seconds: event.target.value
                          ? Number(event.target.value)
                          : undefined,
                      })
                    }
                  />
                </label>
                <label className="min-w-0 text-xs">
                  镜头在哪一侧
                  <select
                    aria-label="镜头在哪一侧"
                    value={shot.axis ?? ""}
                    className={inputClass}
                    onChange={(event) =>
                      patch({
                        axis: (event.target.value ||
                          undefined) as VideoBoardShot["axis"],
                      })
                    }
                  >
                    <option value="">不指定</option>
                    {Object.entries(axisLabels).map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="grid min-w-0 grid-cols-2 gap-2">
                {(
                  ["position", "lens", "composition", "focus", "light"] as const
                ).map((name) => {
                  const listId = `board-${card.id}-${name}`;
                  return (
                    <label className="min-w-0 text-xs" key={name}>
                      {directionFields[name]}
                      <input
                        className={inputClass}
                        aria-label={directionFields[name]}
                        value={shot[name] ?? ""}
                        maxLength={200}
                        list={listId}
                        placeholder="选择或输入"
                        onChange={(event) =>
                          patch({ [name]: event.target.value })
                        }
                      />
                      <datalist id={listId}>
                        {cameraOptions[name].map((value) => (
                          <option key={value} value={value} />
                        ))}
                      </datalist>
                    </label>
                  );
                })}
              </div>
              {notes("intent", "例如先交代两人距离，再让观众看到藏起的钥匙")}
              {notes("props", "例如钥匙藏在右手掌心，镜末放到桌角")}
              {notes("cut", "例如钥匙碰到桌面时切至对方反应，保持视线方向")}
              {review && (origin || shot.continuityPlan) && (
                <section
                  aria-label="前后连不连得上"
                  className="space-y-1 rounded-md border p-2 text-xs leading-5 break-words"
                >
                  <p className="font-medium">
                    {review.status === "FAIL"
                      ? "前后对不上"
                      : review.status === "PENDING"
                        ? "还没核对"
                        : "前后对得上"}{" "}
                    （只看写的，没看成片）
                  </p>
                  {review.issues.map((item, n) => (
                    <p key={n}>{item.message}</p>
                  ))}
                  {review.status !== "PASS" && (
                    <p>
                      请补上这一镜开头和结尾人在哪、手里拿什么。人物写错了就去分镜改。
                    </p>
                  )}
                </section>
              )}
              {continuity.length > 0 && (
                <div
                  role="status"
                  className="space-y-1 rounded-md border border-amber-500/50 p-2 text-xs leading-5 break-words"
                >
                  <p className="font-medium">
                    这个镜头有 {continuity.length} 处要看看前后连不连得上
                  </p>
                  {continuity.map((item, i) => (
                    <p key={i}>{item.message}</p>
                  ))}
                </div>
              )}
              <VideoBoardContinuity
                key={card.id + ":" + index}
                shot={shot}
                patch={patch}
              />
            </div>
          </details>
        </div>
      </details>
      <div className="absolute top-2 right-2 flex gap-1">
        <button
          type="button"
          aria-label="编辑角色站位"
          className="bg-secondary hover:bg-secondary/70 flex min-h-10 items-center gap-1 rounded-md px-2 text-xs"
          onClick={() => jumpTo(blockingField.current)}
        >
          <Users size={14} />
          站位
        </button>
        <button
          type="button"
          aria-label="编辑摄影镜头"
          className="bg-secondary hover:bg-secondary/70 flex min-h-10 items-center gap-1 rounded-md px-2 text-xs"
          onClick={() => jumpTo(cameraField.current)}
        >
          <Video size={14} />
          摄影
        </button>
      </div>
    </div>
  );
}
