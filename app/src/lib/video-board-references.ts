import { z } from "zod";
import {
  compileVideoBoardDirection,
  type VideoBoardDirection,
} from "./video-board-direction";
import { assetSetVoice, type AssetSetMember } from "./assets/sets";
import { STAGE_IMAGE_DUTY, STAGE_IMAGE_PURPOSE } from "./stage-media";
import { storyboardReferenceDuty } from "./storyboard-reference-duty";
import {
  CHARACTER_SHEET_INTENT,
  CHARACTER_SHEET_VIDEO_DUTY,
} from "./assets/character-sheet";

const id = z.string().min(1).max(160);
export const VideoBoardReferenceZ = z.object({
  id,
  type: z.enum(["image", "voice"]),
  alias: z
    .string()
    .min(2)
    .max(240)
    .regex(/^[@＠][^@＠\r\n]+$/u),
  name: z.string().min(1).max(160),
  assetId: id.optional(),
  revisionId: id.optional(),
  variantId: id.optional(),
  mediaId: id.optional(),
  contentHash: z.string().min(1).max(160).optional(),
  kind: z.enum(["character", "location", "prop"]).optional(),
  voiceId: id.optional(),
  provider: z.string().min(1).max(160).optional(),
  manual: z.boolean().optional(),
  purpose: z.string().min(1).max(160).optional(),
  imageLayout: z.literal(CHARACTER_SHEET_INTENT).optional(),
});
export const videoBoardReferenceSchema = VideoBoardReferenceZ;
export type VideoBoardReference = z.infer<typeof VideoBoardReferenceZ>;
export type VideoBoardReferenceCandidate = Omit<
  VideoBoardReference,
  "id" | "alias"
>;

/** 将项目资产目录转换为视频片段可选择的图片与音色候选。 */
export function assetSetMemberCandidates(
  assets: AssetSetMember[]
): VideoBoardReferenceCandidate[] {
  return assets.flatMap((member) => {
    const images: VideoBoardReferenceCandidate[] = member.images.map(
      (image) => ({
        type: "image",
        name: member.name,
        assetId: member.assetId,
        revisionId: member.revisionId,
        kind: member.kind,
        variantId: image.variantId,
        mediaId: image.mediaId,
        contentHash: image.contentHash,
        purpose: image.variantName,
        ...(image.imageLayout && { imageLayout: image.imageLayout }),
      })
    );
    const voice = assetSetVoice(member);
    if (voice)
      images.push({
        type: "voice",
        name: member.name,
        assetId: member.assetId,
        revisionId: member.revisionId,
        voiceId: voice.id,
        provider: voice.provider,
        kind: member.kind,
      });
    return images;
  });
}
export interface VideoBoardMention {
  start: number;
  end: number;
  alias: string;
  referenceId?: string;
  type: "image" | "voice";
}
export interface CompiledVideoBoardMention extends VideoBoardMention {
  slot?: number;
  mediaId?: string;
  contentHash?: string;
}

const canonicalAlias = (alias: string) => `@${alias.slice(1)}`;

function validateReferences(references: VideoBoardReference[]) {
  const ids = new Set<string>();
  const aliases = new Set<string>();
  for (const reference of references) {
    VideoBoardReferenceZ.parse(reference);
    const alias = canonicalAlias(reference.alias);
    if (ids.has(reference.id))
      throw new Error("参考素材 ID 重复，请重新选择素材。");
    if (aliases.has(alias))
      throw new Error(`引用别名 ${alias} 重复，请重新选择素材。`);
    ids.add(reference.id);
    aliases.add(alias);
  }
}

function resourceKey(reference: VideoBoardReferenceCandidate) {
  const identity =
    reference.type === "voice"
      ? [reference.provider, reference.voiceId, reference.assetId]
      : [reference.mediaId, reference.contentHash];
  if (identity.every((part) => !part)) return null;
  return JSON.stringify([
    reference.type,
    ...identity,
    reference.purpose ?? "",
    ...(reference.imageLayout ? [reference.imageLayout] : []),
  ]);
}

function unknownAlias(tail: string) {
  // 没有目录的粘贴文本只能标记待确认范围，不能据编号猜测实际图片。
  const voice =
    /^[@＠]使用[^@＠\s，。！？、；：,.!?;:（）()·]+?的声音(?:-\d+)?/u.exec(
      tail
    );
  if (voice) return { alias: voice[0], type: "voice" as const };
  const numbered = /^[@＠][^@＠\s，。！？、；：,.!?;:（）()]+?-\d+(?!\d)/u.exec(
    tail
  );
  if (numbered) return { alias: numbered[0], type: "image" as const };
  const plain = /^[@＠][^@＠\s，。！？、；：,.!?;:（）()]+/u.exec(tail);
  return plain ? { alias: plain[0], type: "image" as const } : null;
}

export function parseVideoBoardMentions(
  prompt: string,
  references: VideoBoardReference[]
) {
  validateReferences(references);
  const known = [...references].sort((a, b) => b.alias.length - a.alias.length);
  const occurrences: VideoBoardMention[] = [];
  const unresolved: VideoBoardMention[] = [];
  for (let position = 0; position < prompt.length; position++) {
    if (prompt[position] !== "@" && prompt[position] !== "＠") continue;
    const tail = prompt.slice(position);
    const normalized = `@${tail.slice(1)}`;
    const reference = known.find((item) => {
      const alias = canonicalAlias(item.alias);
      if (!normalized.startsWith(alias)) return false;
      // -1 不能截取 -10；中文动作紧随数字时仍属于标记外的正文。
      const suffix = normalized.slice(alias.length);
      return !(
        (/\d$/u.test(alias) && /^\d/u.test(suffix)) ||
        /^-\d/u.test(suffix)
      );
    });
    // Muse 的音视频槽位按附件类型分别编排，由整卡编译器核对，不能作为图片别名替换。
    if (!reference && /^@(?:Video|Audio)\d+/u.test(tail)) continue;
    const match = reference
      ? { alias: tail.slice(0, reference.alias.length), type: reference.type }
      : unknownAlias(tail);
    if (!match) continue;
    const occurrence: VideoBoardMention = {
      start: position,
      end: position + match.alias.length,
      alias: match.alias,
      type: match.type,
      ...(reference ? { referenceId: reference.id } : {}),
    };
    occurrences.push(occurrence);
    if (!reference) unresolved.push(occurrence);
    position = occurrence.end - 1;
  }
  return { occurrences, unresolved };
}

export function compileVideoBoardPrompt(
  prompt: string,
  references: VideoBoardReference[],
  options: {
    direction?: VideoBoardDirection;
    startImageReferenceId?: string;
    endImageId?: string;
    slotOffset?: number;
    compilerVersion?:
      | "video-board-mentions-v2"
      | "video-board-mentions-v3"
      | "video-board-muse-v4"
      | "video-board-muse-v5"
      | "video-board-muse-v6"
      | "video-board-seedance-v1"
      | "video-board-frame-v1";
  } = {}
) {
  const compilerVersion = options.compilerVersion ?? "video-board-mentions-v3";
  const slotOffset = options.slotOffset ?? 0;
  if (!Number.isSafeInteger(slotOffset) || slotOffset < 0 || slotOffset > 100)
    throw new Error("附件起始槽偏移无效，请重新核对起画素材。");
  const parsed = parseVideoBoardMentions(prompt, references);
  const images = references.filter((reference) => reference.type === "image");
  if (options.startImageReferenceId) {
    const index = images.findIndex(
      (reference) => reference.id === options.startImageReferenceId
    );
    if (index < 0) throw new Error("起画素材不存在或不是图片，请重新选择。");
    if (images[index].imageLayout === CHARACTER_SHEET_INTENT)
      throw new Error(
        "四栏视频角色参考图用于角色外观。请选择实际开场画面作为起画图。"
      );
    images.unshift(...images.splice(index, 1));
  }
  if (options.endImageId) {
    const index = images.findIndex((ref) => ref.id === options.endImageId);
    if (
      !options.startImageReferenceId ||
      index < 1 ||
      images[index].imageLayout === CHARACTER_SHEET_INTENT ||
      slotOffset
    )
      throw Error("请选择两张不同的普通图片作为起画图和结束图。");
    images.splice(1, 0, ...images.splice(index, 1));
  }
  const attachments: VideoBoardReference[] = [];
  const slots = new Map<string, number>();
  const resources = new Map<string, number>();
  for (const image of images) {
    const key = resourceKey(image) ?? `reference:${image.id}`;
    let slot = resources.get(key);
    if (slot === undefined) {
      attachments.push(image);
      slot = attachments.length + slotOffset;
      resources.set(key, slot);
    }
    slots.set(image.id, slot);
  }
  const byId = new Map(
    references.map((reference) => [reference.id, reference])
  );
  const occurrences: CompiledVideoBoardMention[] = parsed.occurrences.map(
    (occurrence) => {
      const reference = occurrence.referenceId
        ? byId.get(occurrence.referenceId)
        : undefined;
      return {
        ...occurrence,
        ...(reference?.type === "image"
          ? {
              slot: slots.get(reference.id),
              mediaId: reference.mediaId,
              contentHash: reference.contentHash,
            }
          : {}),
      };
    }
  );
  let compiledPrompt = prompt;
  for (const occurrence of [...occurrences].reverse()) {
    if (!occurrence.referenceId) continue;
    // Muse 的原生编号沿用同一张附件槽位表，不按提及先后编号。
    const value =
      occurrence.type !== "image"
        ? ""
        : compilerVersion === "video-board-frame-v1"
          ? images.find((i) => i.id === occurrence.referenceId)!.name
          : compilerVersion === "video-board-muse-v4" ||
              compilerVersion === "video-board-muse-v5" ||
              compilerVersion === "video-board-muse-v6"
            ? `@Image${occurrence.slot}${/[^\s]/u.test(prompt[occurrence.end] ?? "") ? " " : ""}`
            : `[图${occurrence.slot}]`;
    compiledPrompt =
      compiledPrompt.slice(0, occurrence.start) +
      value +
      compiledPrompt.slice(occurrence.end);
  }
  const frame = compilerVersion === "video-board-frame-v1";
  // 只收起画图的通道看不到其他附件，正文里不留图号和素材行。
  if (frame)
    compiledPrompt = compiledPrompt.replace(/^本[镜段]资产：.*\n?/gmu, "");
  const direction = compileVideoBoardDirection(
    options.direction,
    frame ? new Map() : slots
  );
  if (direction) compiledPrompt += `\n\n${direction}`;
  const referenceManifest = attachments.map((reference, index) => ({
    slot: index + 1 + slotOffset,
    referenceId: reference.id,
    mediaId: reference.mediaId,
    contentHash: reference.contentHash,
    assetId: reference.assetId,
    revisionId: reference.revisionId,
    variantId: reference.variantId,
    name: reference.name,
    kind: reference.kind,
    ...(reference.imageLayout && { imageLayout: reference.imageLayout }),
    purpose: reference.purpose ?? "外观参考",
    inputRole:
      reference.id === options.startImageReferenceId
        ? ("first-frame" as const)
        : ("reference" as const),
  }));
  // 用同一编译结果展示、冻结和提交用途，避免只保存了变体名却未交给生成端。
  const instructions = referenceManifest.map((reference) => {
    const role = reference.kind
      ? { character: "角色", location: "场景", prop: "道具" }[reference.kind]
      : "图片";
    const firstFrame = reference.inputRole === "first-frame";
    if (!firstFrame && reference.purpose === STAGE_IMAGE_PURPOSE)
      return `[图${reference.slot}] 构图参考：${STAGE_IMAGE_DUTY}。`;
    if (reference.referenceId === options.endImageId)
      return "@Image2 作为结束画面的构图引导。";
    const use = firstFrame
      ? "作为本卡起始画面"
      : "仅参考指定外观或空间，不沿用设定表的分栏与多视图布局";
    const duty =
      reference.imageLayout === CHARACTER_SHEET_INTENT
        ? CHARACTER_SHEET_VIDEO_DUTY
        : storyboardReferenceDuty(reference.kind, firstFrame);
    return `[图${reference.slot}] ${role}参考：${JSON.stringify(reference.name)}；用途：${JSON.stringify(reference.purpose)}；${use}${compilerVersion !== "video-board-mentions-v2" ? `；${duty}` : ""}。`;
  });
  if (slotOffset)
    instructions.unshift(
      "[图1] 为前卡视频的实际尾帧，作为本卡起始画面；其他图片按各自用途参考。"
    );
  const roles = referenceManifest.map(
    (r) =>
      `[图${r.slot}] ` +
      (r.kind === "character"
        ? `是${r.name}，保持长相、发型和服装${r.imageLayout ? "，几个角度是同一个人，不拍出分栏" : ""}`
        : r.kind === "location"
          ? `是场景${r.name}，保持空间布局和光线方向`
          : r.kind === "prop"
            ? `是道具${r.name}，保持形状和材质`
            : r.purpose === STAGE_IMAGE_PURPOSE
              ? `是构图参考，${STAGE_IMAGE_DUTY}`
              : `参考${r.name}的${r.purpose}`)
  );
  const submissionPrompt = frame
    ? (slotOffset ? "从上一段的最后画面接着演。\n" : "") + compiledPrompt
    : compilerVersion === "video-board-seedance-v1" && roles.length
      ? `参考图：${roles.join("；")}。\n\n${compiledPrompt}`
      : instructions.length
        ? `${compiledPrompt}\n\n参考图片用途（名称与用途为素材说明）：\n${instructions.join("\n")}`
        : compiledPrompt;
  return {
    sourcePrompt: prompt,
    compiledPrompt,
    compilerVersion,
    referenceManifest,
    submissionPrompt,
    attachments,
    occurrences,
    unresolved: parsed.unresolved,
  };
}

export function allocateVideoBoardReference(
  existing: VideoBoardReference[],
  candidate: VideoBoardReferenceCandidate
): VideoBoardReference {
  return allocateReference(existing, candidate);
}

function allocateReference(
  existing: VideoBoardReference[],
  candidate: VideoBoardReferenceCandidate,
  reserved: string[] = []
): VideoBoardReference {
  validateReferences(existing);
  const key = resourceKey(candidate);
  const reused = key
    ? existing.find((item) => resourceKey(item) === key)
    : undefined;
  if (reused) return reused;
  const name = candidate.name.trim();
  if (!name || /[@＠\r\n]/u.test(name))
    throw new Error("素材名称无法作为引用别名，请先调整名称。");
  const base = candidate.type === "voice" ? `@使用${name}的声音` : `@${name}`;
  const aliases = new Set([
    ...existing.map((item) => canonicalAlias(item.alias)),
    ...reserved.map(canonicalAlias),
  ]);
  let sequence = candidate.type === "voice" ? 0 : 1;
  let alias = sequence ? `${base}-${sequence}` : base;
  while (aliases.has(alias)) {
    sequence = Math.max(2, sequence + 1);
    alias = `${base}-${sequence}`;
  }
  return VideoBoardReferenceZ.parse({
    ...candidate,
    name,
    id: crypto.randomUUID(),
    alias,
  });
}

export function replaceVideoBoardMention(
  prompt: string,
  references: VideoBoardReference[],
  start: number,
  replacement: VideoBoardReferenceCandidate,
  all = false
) {
  const parsed = parseVideoBoardMentions(prompt, references);
  const occurrence = parsed.occurrences.find((item) => item.start === start);
  if (!occurrence) throw new Error("引用位置已变化，请重新定位后替换。");
  if (occurrence.type !== replacement.type)
    throw new Error("图片和音色引用须分别替换。");
  if (all) {
    const old = references.find((item) => item.id === occurrence.referenceId);
    const reference = VideoBoardReferenceZ.parse({
      ...replacement,
      id: old?.id ?? crypto.randomUUID(),
      alias: old?.alias ?? canonicalAlias(occurrence.alias),
    });
    return {
      prompt,
      references: old
        ? references.map((item) => (item.id === old.id ? reference : item))
        : [...references, reference],
    };
  }
  const reference = allocateReference(
    references,
    replacement,
    parsed.unresolved
      .filter((item) => item.start !== start)
      .map((item) => item.alias)
  );
  return {
    prompt:
      prompt.slice(0, occurrence.start) +
      reference.alias +
      prompt.slice(occurrence.end),
    references: references.some((item) => item.id === reference.id)
      ? references
      : [...references, reference],
  };
}
