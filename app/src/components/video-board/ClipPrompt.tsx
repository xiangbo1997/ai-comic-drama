"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { ASSET_INPUT } from "@/components/assets/asset-api";
import { WRITING_BUTTON as button } from "@/components/screenplay/writing-api";
import { ASSET_KIND_NAMES } from "@/lib/assets/library";
import type { AssetSetMember } from "@/lib/assets/sets";
import type { AssetKind } from "@/lib/assets/types";
import {
  clipPieces,
  clipText,
  clipView,
  mentionClipAsset,
  mentionName,
  writeClipText,
} from "@/lib/clip-prompt";
import type { VideoBoardCard, VideoBoardReference } from "@/lib/video-board";
import {
  assetSetMemberCandidates,
  type VideoBoardReferenceCandidate,
} from "@/lib/video-board-references";
import {
  imageLabel,
  restoreDirectorText,
  swapClipAsset,
} from "@/lib/video-clip-assets";
import { VideoBoardImage } from "./VideoBoardImage";
import { boardReferenceImageHref } from "./references";

const PICK: (AssetKind | "voice")[] = [
  "character",
  "location",
  "prop",
  "voice",
];
const CHIP =
  "bg-primary/10 mx-0.5 inline-flex max-w-full cursor-pointer items-center gap-1 rounded-md border px-1 align-middle text-[0.8125rem] leading-6 select-none";

/** 编辑框里的内容还原成文字，小图换回它的 @ 名字。 */
function read(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE)
    return node.textContent!.replace(/\u200b/gu, "");
  if (node instanceof HTMLElement) {
    if (node.dataset.alias) return node.dataset.alias;
    if (node.tagName === "BR") return "\n";
  }
  let text = "";
  for (const child of node.childNodes) {
    if (/^(?:DIV|P)$/u.test(child.nodeName) && text && !text.endsWith("\n"))
      text += "\n";
    text += read(child);
  }
  return text;
}
/** 光标前面有多少个字。 */
function caretIn(root: HTMLElement) {
  const selection = window.getSelection();
  if (!selection?.rangeCount) return;
  const range = selection.getRangeAt(0);
  if (!root.contains(range.startContainer)) return;
  const before = document.createRange();
  before.selectNodeContents(root);
  before.setEnd(range.startContainer, range.startOffset);
  const start = read(before.cloneContents()).length;
  return { start, end: start + read(range.cloneContents()).length, range };
}
function placeCaret(root: HTMLElement, offset: number) {
  let left = offset;
  const range = document.createRange();
  range.selectNodeContents(root);
  range.collapse(false);
  for (const node of root.childNodes) {
    const size = read(node).length;
    if (left <= size && node.nodeType === Node.TEXT_NODE) {
      range.setStart(node, Math.min(left, node.textContent!.length));
      range.collapse(true);
      break;
    }
    if (left < size) {
      range.setStartBefore(node);
      range.collapse(true);
      break;
    }
    left -= size;
  }
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}

const reveal = (node: HTMLElement | null) =>
  node?.scrollIntoView({ block: "nearest" });

type Spot = { top: number; left: number };
type Picking = {
  start: number;
  end: number;
  query: string;
  /** 输入 @ 打开的，接着打字就是在找。 */
  typing: boolean;
  /** 要换掉的那一样。没认出来的 @ 只有文字。 */
  swap?: { reference?: VideoBoardReference; alias: string };
  spot: Spot;
};

/** 这一段拍什么：直接改字，句子里的人物、场景和道具是小图，能当场换。 */
export function ClipPrompt({
  projectId,
  card,
  members,
  disabled,
  usage,
  tools,
  children,
  onChange,
  onError,
}: {
  projectId: string;
  card: VideoBoardCard;
  members: AssetSetMember[];
  disabled: boolean;
  usage?: string;
  /** 标题右边的按钮。 */
  tools?: ReactNode;
  children?: ReactNode;
  onChange: (card: VideoBoardCard) => void;
  onError: (message: string) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const area = useRef<HTMLDivElement>(null);
  const text = useRef("");
  const sent = useRef<string>(undefined);
  const named = useRef<unknown>(undefined);
  const caret = useRef<{ start: number; end: number }>(undefined);
  const composing = useRef(false);
  const [picking, setPicking] = useState<Picking>();
  const [kind, setKind] = useState<AssetKind | "voice">("character");
  const [active, setActive] = useState(0);
  const [chip, setChip] = useState<{
    alias: string;
    reference?: VideoBoardReference;
    start: number;
    spot: Spot;
  }>();
  const shown = clipText(card.prompt);
  // 自己传的图不在素材库里，也要能写进句子。
  const catalog = useMemo(() => {
    const library = assetSetMemberCandidates(members);
    const known = new Set(library.map(({ mediaId }) => mediaId));
    return [
      ...card.references
        .filter(({ mediaId }) => mediaId && !known.has(mediaId))
        .map(({ id: _id, alias: _alias, ...item }) => item),
      ...library,
    ];
  }, [members, card.references]);
  const titles = useMemo(
    () =>
      new Map(
        catalog.flatMap(({ mediaId, title }) =>
          mediaId && title ? [[mediaId, title] as const] : []
        )
      ),
    [catalog]
  );
  const label = useCallback(
    (ref: VideoBoardReference) =>
      (ref.mediaId && titles.get(ref.mediaId)) || mentionName(ref),
    [titles]
  );

  /** 重画编辑框。只在内容从外面变了，或者要把 @ 变成小图时用，免得打断输入。 */
  const draw = useCallback(
    (value: string, { references, direction }: VideoBoardCard) => {
      const root = area.current;
      if (!root) return;
      text.current = value;
      root.replaceChildren(
        ...clipView(value, { references, direction }).map((piece) => {
          if (!piece.mention) return document.createTextNode(piece.text);
          const ref = references.find(({ id }) => id === piece.referenceId);
          const node = document.createElement("span");
          node.contentEditable = "false";
          node.dataset.alias = piece.text;
          if (ref) node.dataset.ref = ref.id;
          node.className = `${CHIP} ${ref ? "border-primary/40" : "border-destructive text-destructive"}`;
          node.role = "button";
          node.tabIndex = 0;
          if (ref?.mediaId) {
            const image = document.createElement("img");
            image.src = boardReferenceImageHref(projectId, ref.mediaId);
            image.alt = "";
            image.className = "size-5 shrink-0 rounded object-cover";
            image.onerror = () => image.remove();
            node.append(image);
          }
          const name = document.createElement("span");
          name.className = "min-w-0 truncate";
          name.textContent = ref
            ? label(ref)
            : `${piece.text.slice(1)}，还没选图`;
          node.append(name);
          return node;
        }),
        // 最后一行是空的时候，也能点进去接着写。
        document.createTextNode("\u200b")
      );
    },
    [label, projectId]
  );
  useLayoutEffect(() => {
    // 正在打字时不重画，只是名字变了也等离开再说。
    if (
      sent.current === card.prompt &&
      (named.current === label ||
        area.current?.contains(document.activeElement))
    )
      return;
    sent.current = card.prompt;
    named.current = label;
    draw(clipText(card.prompt).text, card);
  }, [card, draw, label]);
  useEffect(() => {
    if (!picking && !chip) return;
    const close = (event: PointerEvent) => {
      if (!box.current?.contains(event.target as Node)) {
        setPicking(undefined);
        setChip(undefined);
      }
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [picking, chip]);

  function write(next: VideoBoardCard, value: string) {
    const written = writeClipText(next, { text: value });
    sent.current = written.prompt;
    onChange(written);
    return written;
  }
  /** 从外面改，编辑框跟着重画。 */
  function change(next: () => VideoBoardCard) {
    try {
      const value = next();
      sent.current = undefined;
      onChange(value);
      setChip(undefined);
      setPicking(undefined);
      if (value.prompt === card.prompt)
        draw(clipText(value.prompt).text, value);
    } catch (error) {
      onError((error as Error).message);
    }
  }
  const spotOf = (rect: DOMRect): Spot => {
    const outer = box.current!.getBoundingClientRect();
    return {
      top: rect.bottom - outer.top + 6,
      left: Math.max(
        8,
        Math.min(
          rect.left - outer.left,
          outer.width - Math.min(336, outer.width - 16) - 8
        )
      ),
    };
  };
  function typed() {
    const root = area.current!;
    text.current = read(root);
    write(card, text.current);
    const at = caretIn(root);
    if (!at) return;
    caret.current = at;
    const match = /[@＠]([^\s@＠，。！？、；：,.!?;:（）()]{0,20})$/u.exec(
      text.current.slice(0, at.start)
    );
    setChip(undefined);
    setActive(0);
    if (!match) return setPicking(undefined);
    const rect = at.range.getBoundingClientRect();
    setPicking({
      start: match.index,
      end: at.start,
      query: match[1],
      typing: true,
      spot: spotOf(rect.height ? rect : root.getBoundingClientRect()),
    });
  }
  function insert(value: string) {
    const root = area.current!;
    const at = caretIn(root) ??
      caret.current ?? {
        start: text.current.length,
        end: text.current.length,
      };
    const next =
      text.current.slice(0, at.start) + value + text.current.slice(at.end);
    write(card, next);
    draw(next, card);
    root.focus();
    placeCaret(root, at.start + value.length);
    caret.current = {
      start: at.start + value.length,
      end: at.start + value.length,
    };
  }
  /** 换一张图。这一段已经有的，只换这一处；没有的，整段都换。 */
  function replace(
    reference: VideoBoardReference,
    candidate: VideoBoardReferenceCandidate,
    at: { start: number; alias: string }
  ) {
    const held = card.references.find(
      ({ type, mediaId, voiceId }) =>
        type === candidate.type &&
        mediaId === candidate.mediaId &&
        voiceId === candidate.voiceId
    );
    if (!held)
      return change(() => swapClipAsset(card, reference.id, candidate));
    const value =
      text.current.slice(0, at.start) +
      held.alias +
      text.current.slice(at.start + at.alias.length);
    draw(value, write(card, value));
    setChip(undefined);
    setPicking(undefined);
  }
  function choose(candidate: VideoBoardReferenceCandidate) {
    if (!picking) return;
    const { swap, start, end } = picking;
    if (swap?.reference)
      return replace(swap.reference, candidate, { start, alias: swap.alias });
    try {
      const { card: next, alias } = mentionClipAsset(card, candidate);
      const value = swap
        ? text.current.replaceAll(swap.alias, alias)
        : text.current.slice(0, start) + alias + text.current.slice(end);
      const written = write(next, value);
      draw(value, written);
      setPicking(undefined);
      const root = area.current!;
      root.focus();
      if (!swap) {
        placeCaret(root, start + alias.length);
        caret.current = {
          start: start + alias.length,
          end: start + alias.length,
        };
      }
    } catch (error) {
      onError((error as Error).message);
    }
  }
  function openChip(target: EventTarget) {
    const node = (target as HTMLElement).closest<HTMLElement>("[data-alias]");
    if (!node || disabled) return false;
    const before = document.createRange();
    before.selectNodeContents(area.current!);
    before.setEndBefore(node);
    const start = read(before.cloneContents()).length;
    setPicking(undefined);
    setChip({
      alias: node.dataset.alias!,
      reference: card.references.find(({ id }) => id === node.dataset.ref),
      start,
      spot: spotOf(node.getBoundingClientRect()),
    });
    return true;
  }

  const query = picking?.query.trim().toLowerCase() ?? "";
  const matched = catalog.filter(
    (item) =>
      !query ||
      [item.name, item.title].some((name) =>
        name?.toLowerCase().includes(query)
      )
  );
  const wanted = picking?.swap?.reference;
  // 换的时候只能图换图、声音换声音。打字找的时候不分种类。
  const allowed = matched.filter(
    (item) =>
      (!wanted || item.type === wanted.type) &&
      (!wanted || item.mediaId !== wanted.mediaId || item.type === "voice")
  );
  const options = (
    picking?.typing && query
      ? allowed
      : allowed.filter((item) =>
          kind === "voice"
            ? item.type === "voice"
            : item.type === "image" && item.kind === kind
        )
  ).slice(0, 40);
  const looks = chip?.reference?.assetId
    ? catalog.filter(
        ({ type, assetId }) =>
          type === "image" && assetId === chip.reference!.assetId
      )
    : [];
  const unresolved = clipPieces(shown.text, card.references).filter(
    ({ mention, referenceId }) => mention && !referenceId
  ).length;
  // 手机上从底部弹出来。打字找的时候键盘占着底部，仍跟着光标。
  const panel = (typing = false) =>
    `border-border bg-card z-40 space-y-2 overflow-y-auto rounded-xl border p-3 text-sm shadow-lg ${
      typing
        ? "absolute top-(--top) left-(--left) w-[min(21rem,calc(100%-1rem))]"
        : "fixed inset-x-3 bottom-3 max-h-[75dvh] sm:absolute sm:inset-x-auto sm:top-(--top) sm:bottom-auto sm:left-(--left) sm:max-h-none sm:w-[min(21rem,calc(100%-1rem))]"
    }`;
  const place = ({ top, left }: Spot) =>
    ({ "--top": `${top}px`, "--left": `${left}px` }) as React.CSSProperties;
  return (
    <section
      ref={box}
      aria-label="这一段拍什么"
      className="border-border bg-card relative min-w-0 space-y-3 rounded-xl border p-4"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          setPicking(undefined);
          setChip(undefined);
        }
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">这一段拍什么</h2>
        <div className="flex flex-wrap gap-2">{tools}</div>
      </div>
      <div
        ref={area}
        role="textbox"
        aria-multiline
        aria-label="这一段的文字"
        data-clip-text=""
        aria-disabled={disabled}
        contentEditable={disabled ? "false" : "plaintext-only"}
        suppressContentEditableWarning
        spellCheck={false}
        data-empty={!shown.text || undefined}
        data-placeholder="写清谁在哪里、做什么、说什么。输入 @ 可以放进人物、场景和道具。"
        className="border-border bg-background focus:ring-primary data-empty:before:text-muted-foreground max-h-[55dvh] min-h-64 w-full overflow-y-auto rounded-lg border p-3 text-sm leading-7 break-words whitespace-pre-wrap focus:ring-2 focus:outline-none aria-disabled:opacity-60 data-empty:before:pointer-events-none data-empty:before:float-left data-empty:before:h-0 data-empty:before:content-[attr(data-placeholder)]"
        onInput={() => !composing.current && typed()}
        onCompositionStart={() => {
          composing.current = true;
        }}
        onCompositionEnd={() => {
          composing.current = false;
          typed();
        }}
        onClick={(event) => openChip(event.target)}
        onSelect={() => {
          const at = area.current && caretIn(area.current);
          if (at) caret.current = at;
        }}
        onBlur={(event) => {
          // 手打的“@王秀莲-常态”离开时变成小图。
          if (!box.current?.contains(event.relatedTarget))
            draw(text.current, card);
        }}
        onPaste={(event) => {
          event.preventDefault();
          insert(
            event.clipboardData.getData("text/plain").replace(/\r\n?/gu, "\n")
          );
        }}
        onDrop={(event) => event.preventDefault()}
        onCopy={(event) => copy(event)}
        onCut={(event) => {
          if (copy(event)) insert("");
        }}
        onKeyDown={(event) => {
          if (composing.current || event.nativeEvent.isComposing) return;
          if (picking?.typing) {
            const step =
              event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
            if (step && options.length) {
              event.preventDefault();
              setActive((active + step + options.length) % options.length);
              return;
            }
            if (event.key === "Enter" && options[active]) {
              event.preventDefault();
              choose(options[active]);
              return;
            }
          }
          if (event.key === "Enter" || event.key === " ") {
            if (event.target !== area.current && openChip(event.target))
              return event.preventDefault();
          }
          if (event.key === "Enter") {
            event.preventDefault();
            insert("\n");
          }
        }}
      />
      {chip && (
        <div
          role="dialog"
          aria-label={chip.reference ? label(chip.reference) : chip.alias}
          ref={reveal}
          className={panel()}
          style={place(chip.spot)}
        >
          <div className="flex items-start gap-3">
            {chip.reference?.mediaId && (
              <VideoBoardImage
                src={boardReferenceImageHref(projectId, chip.reference.mediaId)}
                alt=""
                className="bg-muted size-20 shrink-0 rounded object-contain"
              />
            )}
            <p className="min-w-0 flex-1 font-medium break-words">
              {chip.reference
                ? label(chip.reference)
                : `“${chip.alias.slice(1)}”还没选图，选好才能拍。`}
            </p>
          </div>
          {looks.length > 1 && (
            <div>
              <p className="text-muted-foreground mb-1 text-xs">
                换成它的另一个样子，这一段都换
              </p>
              <ul className="grid max-h-52 grid-cols-3 gap-2 overflow-y-auto">
                {looks.map((item) => (
                  <li key={item.mediaId}>
                    <button
                      type="button"
                      aria-pressed={item.mediaId === chip.reference?.mediaId}
                      className="border-border aria-pressed:border-primary aria-pressed:bg-primary/10 w-full rounded-lg border p-1 text-left text-xs"
                      onClick={() =>
                        item.mediaId === chip.reference?.mediaId
                          ? setChip(undefined)
                          : replace(chip.reference!, item, chip)
                      }
                    >
                      <VideoBoardImage
                        src={boardReferenceImageHref(projectId, item.mediaId!)}
                        alt=""
                        className="bg-muted aspect-square w-full rounded object-contain"
                      />
                      <span className="mt-1 block break-words">
                        {imageLabel(item)}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={`${button} min-h-10`}
              onClick={() => {
                setKind(
                  chip.reference?.type === "voice"
                    ? "voice"
                    : (chip.reference?.kind ?? "character")
                );
                setPicking({
                  start: chip.start,
                  end: chip.start,
                  query: "",
                  typing: false,
                  swap: { reference: chip.reference, alias: chip.alias },
                  spot: chip.spot,
                });
                setChip(undefined);
              }}
            >
              {chip.reference ? "换成别的" : "选图"}
            </button>
            <button
              type="button"
              className={`${button} min-h-10`}
              onClick={() => {
                const next =
                  text.current.slice(0, chip.start) +
                  text.current.slice(chip.start + chip.alias.length);
                draw(next, write(card, next));
                setChip(undefined);
              }}
            >
              从句子里去掉
            </button>
          </div>
          {chip.reference && (
            <p className="text-muted-foreground text-xs">
              只从这句话里去掉，图还留在这一段。整段都不用它，在“这一段用到的”里点“这段不用”。
            </p>
          )}
        </div>
      )}
      {picking && (
        <div
          role="dialog"
          aria-label="选一样素材"
          className={panel(picking.typing)}
          style={place(picking.spot)}
        >
          {!(picking.typing && query) && (
            <div role="tablist" aria-label="种类" className="flex gap-1">
              {PICK.filter(
                (value) =>
                  !wanted || (wanted.type === "voice") === (value === "voice")
              ).map((value) => (
                <button
                  key={value}
                  type="button"
                  role="tab"
                  aria-selected={kind === value}
                  className="aria-selected:bg-primary/15 aria-selected:text-primary min-h-10 flex-1 rounded-lg"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => {
                    setKind(value);
                    setActive(0);
                  }}
                >
                  {value === "voice" ? "声音" : ASSET_KIND_NAMES[value]}
                </button>
              ))}
            </div>
          )}
          {!picking.typing && (
            <input
              className={`${ASSET_INPUT} min-h-10`}
              aria-label="按名字找"
              placeholder="按名字找"
              value={picking.query}
              onChange={(event) =>
                setPicking({ ...picking, query: event.target.value })
              }
            />
          )}
          {options.length ? (
            <ul className="max-h-64 space-y-1 overflow-y-auto">
              {options.map((item, index) => (
                <li key={item.mediaId ?? `${item.assetId}-${item.voiceId}`}>
                  <button
                    type="button"
                    className={`flex min-h-12 w-full items-center gap-2 rounded-lg p-1 text-left ${picking.typing && index === active ? "bg-accent" : "hover:bg-accent"}`}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => choose(item)}
                  >
                    {item.mediaId && (
                      <VideoBoardImage
                        loading="lazy"
                        src={boardReferenceImageHref(projectId, item.mediaId)}
                        alt=""
                        className="bg-muted size-10 shrink-0 rounded object-contain"
                      />
                    )}
                    <span className="min-w-0 break-words">
                      {item.type === "voice"
                        ? `${item.name}的声音`
                        : imageLabel(item)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-muted-foreground py-3 text-center">
              {query
                ? `没有叫“${picking.query}”的。`
                : "这一类还没有选好图的素材。"}
            </p>
          )}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className={`${button} min-h-10`}
          disabled={disabled}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            const root = area.current!;
            const found = caretIn(root);
            const at = found ??
              caret.current ?? {
                start: text.current.length,
                end: text.current.length,
              };
            setChip(undefined);
            setPicking({
              start: at.start,
              end: at.end,
              query: "",
              typing: false,
              spot: spotOf(
                found?.range.getBoundingClientRect().height
                  ? found.range.getBoundingClientRect()
                  : root.getBoundingClientRect()
              ),
            });
          }}
        >
          插素材
        </button>
        <span className="text-muted-foreground text-xs">
          直接改字，自动保存。点小图换造型。
          {usage && `${usage}。`}
        </span>
      </div>
      {!!unresolved && (
        <p role="alert" className="text-destructive text-sm">
          有 {unresolved} 处红色的 @ 还没选图，点它选好才能拍。
        </p>
      )}
      {card.promptEdited && (
        <p className="text-muted-foreground text-sm">
          你改过导演写的文字，拍的时候照你的字。站位和镜头以后再调，不会自动写进来。{" "}
          <button
            type="button"
            className="min-h-9 underline disabled:opacity-50"
            disabled={disabled}
            onClick={() => change(() => restoreDirectorText(card))}
          >
            用回导演写的
          </button>
        </p>
      )}
      {shown.rules && (
        <details className="text-sm">
          <summary className="text-muted-foreground cursor-pointer py-1">
            画风和声音的要求，一般不用改
          </summary>
          <textarea
            aria-label="画风和声音的要求"
            className="border-border bg-background mt-2 min-h-28 w-full rounded-lg border p-3 leading-6"
            disabled={disabled}
            key={shown.rules}
            defaultValue={shown.rules}
            onBlur={(event) => {
              const rules = event.target.value;
              if (rules !== shown.rules)
                change(() => writeClipText(card, { rules }));
            }}
          />
        </details>
      )}
      {children}
    </section>
  );

  function copy(event: React.ClipboardEvent) {
    const selection = window.getSelection();
    if (!selection?.rangeCount || selection.isCollapsed) return false;
    event.preventDefault();
    event.clipboardData.setData(
      "text/plain",
      read(selection.getRangeAt(0).cloneContents())
    );
    return true;
  }
}
