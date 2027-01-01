import { resolveIdentity } from "./episode-identity";
import { eyeline, eyelinePosition } from "./eyeline";
import { JIMENG_VIDEO_MODELS } from "./jimeng-cli-settings";
import {
  labelledPlacement,
  museShotLines,
  museSpeaker,
  speakerVoice,
  postTextForShot,
} from "./muse-task-planner";
import { propPlacement } from "./shot-continuity";
import type { VideoBoardCard, VideoBoardDocument } from "./video-board";
import {
  compileVideoBoardDirection,
  directedSeconds,
  videoBoardDirectionIssue,
  type VideoBoardShot,
} from "./video-board-direction";
import {
  parseVideoBoardMentions,
  type VideoBoardReference,
} from "./video-board-references";

export const JIMENG_CANVAS_MODEL = "seedance2.0_fast_vision";
const MIN_SECONDS = 4;

export interface JimengCanvasLimits {
  maxDuration: number;
  maxImages: number;
  maxPrompt: number;
}
export interface JimengCanvasIssue {
  /** block 会拦下导入；notice 只提示导入时做了什么调整。 */
  level: "block" | "notice";
  message: string;
}
export interface JimengCanvasReference {
  alias: string;
  referenceId: string;
  kind?: VideoBoardReference["kind"];
  name: string;
  mediaId?: string;
  contentHash?: string;
}
export interface JimengCanvasClip {
  cardId: string;
  title: string;
  /** 画布上的片段标识，按本集顺序编号。 */
  key: string;
  duration: number;
  aspectRatio: VideoBoardCard["aspectRatio"];
  prompt: string;
  references: JimengCanvasReference[];
  issues: JimengCanvasIssue[];
}

const kindOrder = { character: 0, location: 1, prop: 2 };
const kindLabel = { character: "人物", location: "场景", prop: "道具" };

// 别名会写进 --ref 别名=… 和 {{别名}}，去掉会破坏这两种写法的字符。
const cleanAlias = (text: string) => text.replace(/[{}=@＠\s]/gu, "");

/** 同一张图只送一次。同名的不同图片用用途区分，仍重复时再加序号。 */
function bindReferences(images: VideoBoardReference[]) {
  const sorted = images
    .map((ref, index) => ({ ref, index }))
    .sort(
      (a, b) =>
        (a.ref.kind ? kindOrder[a.ref.kind] : 3) -
          (b.ref.kind ? kindOrder[b.ref.kind] : 3) || a.index - b.index
    )
    .map((item) => item.ref);
  const references: JimengCanvasReference[] = [];
  const aliases = new Map<string, string>();
  const byImage = new Map<string, string>();
  const used = new Set<string>();
  for (const ref of sorted) {
    const image = ref.mediaId && `${ref.mediaId}/${ref.contentHash ?? ""}`;
    const same = image && byImage.get(image);
    if (same) {
      aliases.set(ref.id, same);
      continue;
    }
    const base = cleanAlias(ref.name) || "参考图";
    const purpose = cleanAlias(ref.purpose ?? "");
    let alias = base;
    if (used.has(alias) && purpose) alias = `${base}·${purpose}`;
    for (let n = 2; used.has(alias); n++) alias = `${base}·${n}`;
    used.add(alias);
    aliases.set(ref.id, alias);
    if (image) byImage.set(image, alias);
    references.push({
      alias,
      referenceId: ref.id,
      kind: ref.kind,
      name: ref.name,
      mediaId: ref.mediaId,
      contentHash: ref.contentHash,
    });
  }
  return { references, aliases };
}

function referenceIntro({ alias, kind, name }: JimengCanvasReference) {
  const tag = `{{${alias}}}`;
  if (kind === "character")
    return `${tag} 是角色${name}的形象参考，长相、发型、服装以此为准。`;
  if (kind === "location")
    return `${tag} 是场景${name}的参考，空间结构、陈设、光线以此为准。`;
  if (kind === "prop") return `${tag} 是道具${name}的外观参考。`;
  return `${tag} 是${name}的参考图，仅参考外观，不继承分栏和版式。`;
}

/** 作者正文里的 @ 引用换成画布别名。正文常写成“林秀兰@林秀兰-1”，合并成一个名字。 */
function authorText(card: VideoBoardCard, aliases: Map<string, string>) {
  const { occurrences } = parseVideoBoardMentions(card.prompt, card.references);
  let text = card.prompt;
  for (const item of [...occurrences].reverse()) {
    if (!item.referenceId) continue;
    let before = text.slice(0, item.start);
    const after = text.slice(item.end);
    const alias = aliases.get(item.referenceId);
    if (alias) {
      const name = card.references.find((r) => r.id === item.referenceId)!.name;
      if (before.endsWith(name)) before = before.slice(0, -name.length);
    }
    text = before + (alias ? `{{${alias}}}` : "") + after;
  }
  const slots = new Map<string, number>();
  const names: string[] = [];
  for (const [id, alias] of aliases) {
    if (!names.includes(alias)) names.push(alias);
    slots.set(id, names.indexOf(alias) + 1);
  }
  const direction = compileVideoBoardDirection(card.direction, slots).replace(
    /\[图(\d+)\]/gu,
    (_, slot) => `{{${names[Number(slot) - 1]}}}`
  );
  return [text.trim(), direction].filter(Boolean).join("\n\n");
}

/**
 * 经过 Muse 编排的卡片，正文是写给 Muse 的。这里从导演记录重新写，
 * 台词逐字取自原稿，画面文字留给后期字卡。
 */
function directedText(
  card: VideoBoardCard,
  seconds: (number | undefined)[],
  aliases: Map<string, string>
) {
  const shots = card.direction!.shots;
  const lines = shots.map((shot, i) => {
    const plan = shot.continuityPlan!;
    const speech = museShotLines(shot, `${card.id}-${i}`);
    const lead = speech.find((line) => line.delivery === "onscreen");
    const names = card.references
      .filter((ref) => ref.type === "image" && aliases.has(ref.id))
      .sort((a, b) => b.name.length - a.name.length);
    // 引用优先取本镜勾选的图片，同名的其他造型不会混进来。
    const nameTag = (name: string) => {
      const who = resolveIdentity(name, plan.cast);
      const match = (ref: VideoBoardReference) =>
        ref.name === name ||
        ref.name === who?.name ||
        (!!who && ref.assetId === who.id);
      const own = names.filter((ref) => shot.referenceIds?.includes(ref.id));
      const ref = own.find(match) ?? names.find(match);
      return ref ? `{{${aliases.get(ref.id)}}}` : name;
    };
    const clean = (text?: string) => {
      let value = text ?? "";
      for (const omit of [
        ...postTextForShot(shot),
        ...speech.map((line) => line.text),
      ])
        if (omit) value = value.replaceAll(omit, "");
      return value
        .replace(/[“「"][\s”」"]*[”」"]/gu, "")
        .replace(/^[，。；：\s]+|[，；：\s]+$/gu, "")
        .trim();
    };
    const state = (value: typeof shot.stateBefore) =>
      [
        ...(value?.characters ?? []).map(
          (actor) => `${nameTag(actor.name)}${clean(labelledPlacement(actor))}`
        ),
        ...(value?.props ?? []).map(
          (prop) => `${nameTag(prop.name)}${clean(propPlacement(prop))}`
        ),
      ].join("；");
    const before = state(shot.stateBefore);
    const after = state(shot.stateAfter);
    const action =
      [...new Set([clean(plan.action), clean(shot.performance)])]
        .filter(Boolean)
        .join("，") || clean(plan.visual);
    const silent = plan.audioMode === "post_dub";
    const voices = speech.map((line) => {
      const who = nameTag(museSpeaker(shot, line));
      if (silent)
        return line.delivery === "onscreen"
          ? `${who}按台词做口型，不发声："${line.text}"`
          : "";
      if (line.delivery === "narration")
        return `画外响起普通话旁白："${line.text}"`;
      const voice = speakerVoice(shot, line);
      const spoken = `用${voice ? `${voice}、` : ""}普通话说`;
      if (line.delivery === "offscreen")
        return `画外传来${who}的声音，${spoken}："${line.text}"`;
      return `${who}嘴唇随字张合，${spoken}："${line.text}"。说完嘴唇合拢`;
    });
    const speakers = new Set(
      speech
        .filter((line) => line.delivery === "onscreen")
        .map((line) => nameTag(museSpeaker(shot, line)))
    );
    const quiet = plan.visible
      .map(nameTag)
      .filter((name) => !speakers.has(name));
    const sound =
      [clean(shot.cues?.audio?.ambient), clean(shot.cues?.audio?.sfx)]
        .filter(Boolean)
        .join("，") || clean(plan.sound);
    return [
      `分镜${i + 1}：${seconds[i] ? `${seconds[i]}秒：` : ""}${[
        shot.size,
        shot.lens,
        eyelinePosition(shot, lead && museSpeaker(shot, lead)),
        shot.composition,
        shot.movement,
        shot.light,
      ]
        .map((value) => clean(value))
        .filter(Boolean)
        .join("，")}`,
      before,
      eyeline(shot).text,
      action,
      ...voices,
      quiet.length && `${quiet.join("、")}嘴唇紧闭不说话`,
      sound && `<${sound}>`,
      after && after !== before && `镜末${after}`,
    ]
      .filter(Boolean)
      .join("。")
      .replace(/。{2,}/gu, "。");
  });
  return `生成一个由以下${shots.length}个分镜组成的视频。\n${lines.join("\n")}`;
}

/** 片段时长取镜头合计并向上取整，多出的零头留给最后一镜收尾。 */
function clipTiming(card: VideoBoardCard) {
  const shots = card.direction?.shots ?? [];
  const seconds = shots.map((shot) => shot.seconds);
  const total = directedSeconds(shots);
  const complete = shots.length > 0 && seconds.every((s) => s !== undefined);
  // 有镜头没写时长时，以卡片时长为准，由模型分配剩余时间。
  const wanted = complete
    ? Math.ceil(total)
    : Math.max(card.duration, Math.ceil(total));
  const duration = Math.max(MIN_SECONDS, wanted);
  if (complete && duration > total)
    seconds[seconds.length - 1] =
      Math.round((seconds.at(-1)! + duration - total) * 1000) / 1000;
  return { seconds, total, complete, duration };
}

function missingImages(
  shots: VideoBoardShot[],
  images: VideoBoardReference[]
): string[] {
  const missing = new Set<string>();
  for (const shot of shots)
    for (const name of shot.continuityPlan?.visible ?? []) {
      const cast = shot.continuityPlan!.cast;
      const who = resolveIdentity(name, cast);
      const bound = images.some(
        (ref) =>
          // 没标类型的图片按名称认；已标成场景或道具的同名图不能当人物图。
          (!ref.kind || ref.kind === "character") &&
          (ref.name === name ||
            (!!who &&
              (ref.assetId === who.id ||
                resolveIdentity(ref.name, cast)?.id === who.id)))
      );
      if (!bound) missing.add(who?.name ?? name);
    }
  return [...missing];
}

// “沿用”后面没有名称，或“场景：”后面是空的。
const emptyScene =
  /(?:^|[\n，。；、])[ \t]*(?:场景|地点)[ \t]*[：:][ \t]*(?=\n|$|[，。；、])|沿用[ \t]*(?:场景)?[ \t]*(?=\n|$|[，。；、：:])/u;

export function planJimengClip(
  card: VideoBoardCard,
  key: string,
  limits: JimengCanvasLimits = JIMENG_VIDEO_MODELS[JIMENG_CANVAS_MODEL]
): JimengCanvasClip {
  const issues: JimengCanvasIssue[] = [];
  const block = (message: string) => issues.push({ level: "block", message });
  const notice = (message: string) => issues.push({ level: "notice", message });
  const shots = card.direction?.shots ?? [];
  const directed =
    !!card.generationPlan &&
    shots.length > 0 &&
    shots.every((shot) => shot.continuityPlan);
  const all = card.references.filter((ref) => ref.type === "image");
  const chosen = new Set(shots.flatMap((shot) => shot.referenceIds ?? []));
  // Muse 卡片可能带着编排用的其他图片，只送镜头里勾选过的。
  const images =
    directed && chosen.size ? all.filter((ref) => chosen.has(ref.id)) : all;
  const { references, aliases } = bindReferences(images);

  const { seconds, total, complete, duration } = clipTiming(card);
  const invalid = videoBoardDirectionIssue(
    card.direction,
    // 合计超过卡片时长正是这里要修正的情况，不当作错误。
    Math.max(card.duration, duration),
    card.references
  );
  if (invalid) block(invalid);
  if (duration > limits.maxDuration)
    block(
      `${complete ? "镜头合计" : "片段"} ${complete ? total : duration} 秒，超过模型上限 ${limits.maxDuration} 秒，请拆成两段。`
    );
  else if (complete && duration !== card.duration)
    notice(
      `镜头合计 ${total} 秒，卡片写的是 ${card.duration} 秒，导入时设为 ${duration} 秒。`
    );
  else if (duration !== card.duration)
    notice(`卡片时长 ${card.duration} 秒，导入时设为 ${duration} 秒。`);

  for (const name of missingImages(shots, images))
    block(`人物“${name}”没有绑定图片，请先选择人物图。`);
  if (!images.some((ref) => ref.kind === "location"))
    block("没有绑定场景图，请先选择场景。");
  for (const ref of references)
    if (!ref.mediaId)
      block(
        `${ref.kind ? kindLabel[ref.kind] : "参考"}“${ref.name}”还没有可用图片，请先生成或重新选择。`
      );
  if (references.length > limits.maxImages)
    block(
      `共 ${references.length} 张参考图，模型最多接收 ${limits.maxImages} 张，请移除 ${references.length - limits.maxImages} 张。`
    );

  let body = "";
  if (directed) body = directedText(card, seconds, aliases);
  else {
    const { unresolved } = parseVideoBoardMentions(
      card.prompt,
      card.references
    );
    for (const alias of new Set(unresolved.map((item) => item.alias)))
      block(`正文里的 ${alias} 没有对应素材，请重新选择。`);
    if (emptyScene.test(card.prompt))
      block("正文里的场景名称是空的，请补上场景。");
    if (!card.prompt.trim()) block("正文是空的，请先写好分镜。");
    body = authorText(card, aliases);
  }
  for (const line of shots.flatMap((shot, i) =>
    museShotLines(shot, `${card.id}-${i}`)
  ))
    if (
      !body.includes(line.text) &&
      shots.every((s) => s.continuityPlan?.audioMode !== "post_dub")
    )
      block(`台词“${line.text}”没有写进正文，请核对后再导入。`);

  if (card.startImageReferenceId || card.muse?.endImageId)
    notice(
      "即梦的首尾帧不能和参考图同时使用，起画图和结束图按普通参考图导入。"
    );
  if (card.predecessorCardId)
    notice("本段不接前一段的尾帧，按参考图重新开场。");

  const prompt = [
    "画面具体需要展示的内容：",
    ...references.map(referenceIntro),
    body,
    "不要生成 BGM，不要生成旁白字幕、台词字幕或对白字幕。",
  ].join("\n");
  if (prompt.length > limits.maxPrompt)
    block(
      `提示词共 ${prompt.length} 字，超过模型上限 ${limits.maxPrompt} 字，请精简或拆段。`
    );
  return {
    cardId: card.id,
    title: card.title,
    key,
    duration,
    aspectRatio: card.aspectRatio,
    prompt,
    references,
    issues,
  };
}

export function planJimengCanvas(
  document: VideoBoardDocument,
  episode = 1,
  limits?: JimengCanvasLimits
) {
  const prefix = `E${String(episode).padStart(2, "0")}`;
  const clips = document.cards.map((card, i) =>
    planJimengClip(card, `${prefix}/S${String(i + 1).padStart(2, "0")}`, limits)
  );
  return {
    clips,
    ready:
      clips.length > 0 &&
      clips.every((clip) => clip.issues.every((i) => i.level !== "block")),
  };
}

/** 即梦登录状态。fault 是网络或服务器故障，重新授权解决不了。 */
export type JimengAuth =
  | { state: "ok" | "needed" | "expired" | "denied" }
  | { state: "waiting"; url?: string; expiresAt?: string }
  | { state: "fault"; message: string };

export type JimengImportStatus =
  | "running"
  | "needs_login"
  | "paused"
  | "failed"
  | "creating_unknown"
  | "done";

export interface JimengImportProgress {
  status: JimengImportStatus;
  message?: string;
  /** 即梦画布的网页地址 */
  url?: string;
  done: number;
  total: number;
  /** 正在做或下一步要做的事 */
  next?: string;
  /** 作者在画布上改过、因此没有覆盖的内容等 */
  notes: string[];
}

/** unchecked 已导入还没查过；idle 没点过生成；outdated 视频是按旧分镜生成的。 */
export type JimengVideoState =
  | "unchecked"
  | "idle"
  | "generating"
  | "failed"
  | "outdated"
  | "done";

/** 页面看到的核对结果和导入进度，不含提示词和图片编号。 */
export type JimengCanvasCheck =
  | { available: false }
  | {
      available: true;
      version: number;
      ready: boolean;
      clips: (Pick<
        JimengCanvasClip,
        "cardId" | "title" | "key" | "duration" | "issues"
      > & { references: number; video?: JimengVideoState })[];
      progress?: JimengImportProgress;
      /** 这次取回没有完成的原因 */
      collectIssue?: { login: boolean; message: string };
    };
