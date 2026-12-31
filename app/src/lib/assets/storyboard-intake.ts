import { z } from "zod";
import { ASSET_IMAGE_RATIOS, type AssetImageRatio } from "./image-options";
import { locationIdentity } from "./subject-evidence";
import type { AssetKind } from "./types";
import type { TimedEpisode } from "@/lib/timed-storyboard";
import {
  assignVoices,
  castingFromText,
  voiceDisplayName,
} from "@/lib/voice-casting";
import { voiceFamilyOf } from "@/lib/tts-voice";

export function normalizeStoryboardAssetName(value: string) {
  return value.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ");
}

const handheld =
  /(车钥匙|钥匙扣|车模|模型|玩具|照片|图纸|海报|手机壳|挂件|轮胎|车牌|遥控器)$/u;
const largeProp =
  /跑车|赛车|轿车|汽车|越野车|货车|卡车|客车|公交车|大巴|巴士|警车|救护车|摩托车|自行车|电动车|皮卡|面包车|出租车|SUV|飞机|直升机|飞船|游艇|轮船|帆船|坦克|挖掘机|拖拉机|售货机|大型雕塑/iu;
const portraitRatios = ["9:16", "2:3", "4:7", "3:4"] as const;

export function storyboardAssetRatio(
  kind: AssetKind,
  name: string
): AssetImageRatio {
  if (kind !== "prop") return "9:16";
  const normalized = normalizeStoryboardAssetName(name);
  return !handheld.test(normalized) && largeProp.test(normalized)
    ? "9:16"
    : "1:1";
}

export function requestedAssetRatios(
  kind: AssetKind,
  name: string,
  definition: Record<string, unknown>,
  forProject: boolean
): readonly AssetImageRatio[] {
  const authored = ASSET_IMAGE_RATIOS.find(
    (ratio) => ratio === definition.imageAspectRatio
  );
  if (authored) return [authored];
  if (forProject)
    return storyboardAssetRatio(kind, name) === "9:16"
      ? portraitRatios
      : ["1:1"];
  return kind === "location" ? ["16:9", "3:2", "7:4"] : ["1:1"];
}

const labelZ = z.string().trim().min(1).max(200);
export const StoryboardAssetCandidateZ = z
  .object({
    kind: z.enum(["character", "location", "prop"]),
    name: z.string().trim().min(1).max(120),
    description: z.string().trim().max(4500),
    aspectRatio: z.enum(ASSET_IMAGE_RATIOS),
    occurrences: z.array(labelZ).max(20),
    voiceId: z
      .string()
      .trim()
      .max(160)
      .refine((id) => !id || !!voiceDisplayName(id), "请选择存在的音色")
      .optional(),
    voiceDirection: z.string().trim().max(500).optional(),
    displayText: z.string().trim().max(500).optional(),
  })
  .strict();

export type StoryboardAssetCandidate = z.infer<
  typeof StoryboardAssetCandidateZ
>;
const idZ = z.string().trim().min(1).max(160);
export const SaveStoryboardAssetsZ = z
  .object({
    projectId: idZ.optional(),
    operationId: idZ,
    source: labelZ,
    candidates: z.array(StoryboardAssetCandidateZ).min(1).max(200),
  })
  .strict();

type ShotEvidence = {
  details: string[];
  closeup?: boolean;
  sourceLine?: number;
  props?: string[];
  displayLayers?: Array<{ prop: string; text: string }>;
};
type SceneEvidence = {
  label: string;
  location?: string;
  characters: string[];
  props: string[];
  keyProps?: string[];
  details: string[];
  shots: ShotEvidence[];
  dialogue: { speaker: string; text: string }[];
};

const emptyName =
  /^(?:无|暂无|无道具|无人物|未知|待核对|地点待核对|场景待核对|说话人待核对|人物待核对|[-—/]+)$/u;
const voiceOnly =
  /^(?:旁白|画外音|广播|系统音|环境音|音效|电话铃声|手机提示音|短信提示音|字幕|屏显|画面|动作|屏幕|屏幕内容|屏幕文字|屏幕显示|OS|VO)$/iu;

function cleanName(value: string) {
  return value
    .replace(/[@＠].*$/u, "")
    .replace(/^(?:[-*+•]\s+|\*\*|__)+/u, "")
    .replace(/(?:\*\*|__)$/u, "")
    .replace(/^\s*[*#·•]+\s*/u, "")
    .replace(/[。；;*]+$/u, "")
    .trim()
    .slice(0, 120);
}

// 只有明确的物件名进入纠偏。保留「手机维修员」等带物件词的人物称谓。
const documentProp =
  /(?:预约单|回执|单据|收据|票据|存根|清单|通知单|协议|合同|证明|说明书|签收页|医嘱|记录(?:簿|本|页)?|副本)(?:（[^）]+）)?$/u;
const phoneProp = /手机(?:的?(?:屏幕|界面)|屏显)?$/u;
const recognizableProp =
  /(?:钥匙(?:扣)?|杯子|水杯|纸杯|行李箱|钱包|照片|纸巾|书包|雨伞|充电线|信封|纸张|文件袋|文件夹|录音笔|遥控器|签字笔)$/u;
const closeup = /特写|大近景|镜头(?:聚焦|对准|定格|推近)|局部放大/u;
const propAction =
  /交接|签署|签下|核对|对照|逐页|盖章|撕碎|撕毁|掰断|打碎|关键证据|信物|物证|调包|刻着|编号|可读/u;
const displayCue =
  /(?:显示(?:着|出)?|写(?:着|有|明)|印(?:着|有)|出现|弹(?:出|窗))(?:[：:]|\s|$|[「“『"\u3400-\u9fff])/u;
const hiddenProp = /未入镜|未展示|不展示|不入镜|不出现|不可见|看不清/u;
const phoneContext =
  /手机(?:屏幕|界面|页面|上|里)?(?:.{0,24}(?:亮起|亮屏|点亮|显示|弹出|跳出|出现|通知|短信|消息|页面|可读|放大|特写)|(?:屏幕|界面)\s*[：:])/u;
const otherScreen =
  /(?:电视|电脑|笔记本|平板|投影|监视器|显示器|车载)(?:的)?(?:屏幕|界面|上)?(?:显示|播放|弹出|出现)/u;
const labeledScreen =
  /^(?:.{0,36}手机(?:的)?(?:屏幕|界面)(?:显示|内容|文字)?|屏幕(?:显示|内容|文字)|屏显|手机(?:显示|提示))\s*[：:]\s*(.+)$/u;

function visualClauses(detail: string) {
  // 保留屏幕原文内的标点，同时拆开背景描述与前景动作。
  return (
    detail.match(
      /(?:「[^」]*」|『[^』]*』|“[^”]*”|"[^"]*"|[，,](?!\s*(?:旁边|角落|桌上|背景))|[^。；;!?！？,，])+/gu
    ) ?? [detail]
  );
}

function exactDisplayText(detail: string) {
  const labeled = detail.match(labeledScreen)?.[1];
  const cue = displayCue.exec(detail);
  const afterCue = cue
    ? detail
        .slice(cue.index)
        .replace(
          /^(?:显示(?:着|出)?|写(?:着|有|明)|印(?:着|有)|出现|弹(?:出|窗))\s*/u,
          ""
        )
    : "";
  const rest = (labeled ?? afterCue).replace(/^[：:]\s*/u, "");
  const quoted = rest.match(
    /^(?:「([^」]+)」|『([^』]+)』|“([^”]+)”|"([^"]+)"|《([^》]+)》)/u
  );
  const exact = (
    quoted?.slice(1).find(Boolean) ??
    (labeled || /^[：:]/u.test(afterCue) ? rest : "")
  ).trim();
  return exact && exact.length <= 500 ? exact : undefined;
}

function propName(value: string) {
  return cleanName(value).replace(/手机(?:的)?(?:屏幕|界面|屏显)$/u, "手机");
}

function isPropName(name: string) {
  return (
    documentProp.test(name) ||
    phoneProp.test(name) ||
    recognizableProp.test(name) ||
    largeProp.exec(name)?.some((noun) => name.endsWith(noun)) === true
  );
}

function propScenes(scenes: SceneEvidence[], explicitProps: Set<string>) {
  const props = new Map<
    string,
    { count: number; important: boolean; display: Set<string> }
  >();
  return {
    props,
    evidence: scenes.map((scene) => {
      const objects = new Map<
        string,
        {
          name: string;
          important: boolean;
          shots: Set<string>;
          details: Set<string>;
          display: Set<string>;
        }
      >();
      const addObject = (raw: string, important = false) => {
        const name = propName(raw);
        const key = normalizeStoryboardAssetName(name);
        if (!key || emptyName.test(key) || voiceOnly.test(key)) return;
        const object = objects.get(key) ?? {
          name,
          important: false,
          shots: new Set<string>(),
          details: new Set<string>(),
          display: new Set<string>(),
        };
        object.important ||= important;
        objects.set(key, object);
        return object;
      };
      scene.props.forEach((name) => addObject(name));
      scene.keyProps?.forEach((name) => addObject(name, true));
      for (const raw of scene.characters) {
        const name = propName(raw);
        if (
          isPropName(name) ||
          explicitProps.has(normalizeStoryboardAssetName(name))
        )
          addObject(name, true);
      }
      const screenLines: string[] = [];
      for (const { speaker, text } of scene.dialogue) {
        const name = cleanName(speaker.split(/[（(]/u)[0]);
        if (isPropName(name)) addObject(name, true);
        if (
          /手机(?:的)?(?:屏幕|界面)|^(?:屏幕(?:显示|内容|文字)|屏显)$/u.test(
            name
          )
        ) {
          screenLines.push(`${name}：${text}`);
        }
      }
      const contextualPhones = [...objects.values()].filter(({ name }) =>
        phoneProp.test(name)
      );
      const collect = (shot: ShotEvidence, index: number) => {
        const shotKey = shot.sourceLine
          ? `line:${shot.sourceLine}`
          : `shot:${index}`;
        // 导演列出的道具仍须有连戏或特写价值，明确的文字层始终保留。
        for (const name of shot.props ?? []) {
          const object = addObject(name);
          object?.shots.add(shotKey);
          if (shot.details[0]) object?.details.add(shot.details[0]);
        }
        for (const { prop, text } of shot.displayLayers ?? []) {
          const object = addObject(prop, true);
          object?.shots.add(shotKey);
          object?.display.add(text);
        }
        for (const detail of new Set(shot.details)) {
          for (const clause of visualClauses(detail)) {
            if (hiddenProp.test(clause)) continue;
            if (
              !otherScreen.test(clause) &&
              (phoneContext.test(clause) || labeledScreen.test(clause))
            ) {
              const matching = contextualPhones.find(
                ({ name }) => name !== "手机" && clause.includes(name)
              );
              const phone =
                matching ??
                (contextualPhones.length === 1
                  ? contextualPhones[0]
                  : undefined) ??
                addObject("手机", true);
              if (phone) {
                phone.important = true;
                phone.details.add(clause.trim());
                const content = exactDisplayText(clause.trim());
                if (content) phone.display.add(content);
              }
            }
            for (const obj of objects.values()) {
              if (!clause.includes(obj.name)) continue;
              obj.shots.add(shotKey);
              obj.details.add(clause.trim());
              obj.important ||=
                !!shot.closeup ||
                closeup.test(clause) ||
                propAction.test(clause) ||
                (documentProp.test(obj.name) &&
                  /摊开|展开|签字|递交|翻开|亮出/u.test(clause)) ||
                (displayCue.test(clause) && !!exactDisplayText(clause));
              if (
                documentProp.test(obj.name) ||
                (phoneProp.test(obj.name) && !otherScreen.test(clause))
              ) {
                const content = exactDisplayText(
                  clause.slice(clause.indexOf(obj.name)).trim()
                );
                if (content) obj.display.add(content);
              }
            }
          }
        }
      };
      scene.shots.forEach(collect);
      screenLines.forEach((text, index) =>
        collect({ details: [text] }, scene.shots.length + index)
      );

      for (const [key, object] of objects) {
        const previous = props.get(key) ?? {
          count: 0,
          important: false,
          display: new Set<string>(),
        };
        previous.count += Math.max(1, object.shots.size);
        previous.important ||= object.important;
        object.display.forEach((value) => previous.display.add(value));
        props.set(key, previous);
      }
      return objects;
    }),
  };
}

function candidatesFromEvidence(scenes: SceneEvidence[]) {
  const candidates = new Map<string, StoryboardAssetCandidate>();
  const explicitProps = new Set(
    scenes.flatMap(({ props, keyProps, shots }) =>
      [
        ...props,
        ...(keyProps ?? []),
        ...shots.flatMap(({ props, displayLayers }) => [
          ...(props ?? []),
          ...(displayLayers?.map(({ prop }) => prop) ?? []),
        ]),
      ].map((name) => normalizeStoryboardAssetName(propName(name)))
    )
  );
  const { props, evidence } = propScenes(scenes, explicitProps);
  const directions = new Map<string, Set<string>>();
  const notes = new Map<string, string[]>();
  const characterName = (raw: string) => {
    const name = cleanName(raw.split(/[（(]/u)[0]);
    const key = normalizeStoryboardAssetName(name);
    return key &&
      !emptyName.test(key) &&
      !voiceOnly.test(key) &&
      !isPropName(name) &&
      !explicitProps.has(key)
      ? name
      : "";
  };
  for (const [sceneIndex, scene] of scenes.entries()) {
    const add = (kind: AssetKind, raw: string, details: string[]) => {
      const name = cleanName(raw);
      if (!name || emptyName.test(name)) return;
      const key = `${kind}:${normalizeStoryboardAssetName(name)}`;
      const candidate = candidates.get(key) ?? {
        kind,
        name,
        description: "",
        aspectRatio: storyboardAssetRatio(kind, name),
        occurrences: [],
      };
      const distinct = [
        ...new Set([
          ...(candidate.description ? candidate.description.split("\n") : []),
          ...details.filter(Boolean).map((value) => value.slice(0, 420)),
        ]),
      ];
      candidate.description = distinct.slice(0, 8).join("\n");
      if (
        candidate.occurrences.length < 20 &&
        !candidate.occurrences.includes(scene.label)
      )
        candidate.occurrences.push(scene.label.slice(0, 200));
      candidates.set(key, candidate);
    };
    if (scene.location)
      add(
        "location",
        locationIdentity(scene.location).name,
        scene.details.slice(0, 4)
      );
    for (const raw of scene.characters) {
      const name = characterName(raw);
      if (!name) continue;
      // 「林晚（女，28岁）」括号里的说明用来选同性别、同年龄段的声音
      const key = normalizeStoryboardAssetName(name);
      if (/[（(]/u.test(raw)) notes.set(key, [...(notes.get(key) ?? []), raw]);
      add(
        "character",
        name,
        scene.details.filter((detail) => detail.includes(name))
      );
    }
    for (const [key, object] of evidence[sceneIndex]) {
      const usage = props.get(key)!;
      if (!usage.important && usage.count < 2) continue;
      add("prop", object.name, [...object.details]);
      // 多种不同屏显保留在各镜头证据里，交给作者选定本次参考图内容。
      if (usage.display.size === 1)
        candidates.get(`prop:${key}`)!.displayText = [...usage.display][0];
    }
    for (const { speaker, text } of scene.dialogue) {
      const name = characterName(speaker);
      if (!name || !text.trim()) continue;
      const direction = speaker.split(/[（(]/u)[1];
      const key = normalizeStoryboardAssetName(name);
      add("character", name, []);
      const line = direction?.replace(/[）)]\s*$/u, "").trim();
      const previous = directions.get(key) ?? new Set<string>();
      if (line) previous.add(line);
      if (text) directions.set(key, previous);
    }
  }
  const list = [...candidates.values()];
  const characters = list.filter((candidate) => candidate.kind === "character");
  const voices = assignVoices(
    characters
      .filter((candidate) =>
        directions.has(normalizeStoryboardAssetName(candidate.name))
      )
      .map((candidate) => ({
        id: normalizeStoryboardAssetName(candidate.name),
        ...castingFromText(candidate.name, [
          ...(notes.get(normalizeStoryboardAssetName(candidate.name)) ?? []),
          ...candidate.description.split("\n"),
        ]),
      }))
  );
  for (const candidate of characters) {
    const key = normalizeStoryboardAssetName(candidate.name);
    candidate.voiceId = voices.get(key);
    candidate.voiceDirection =
      [...(directions.get(key) ?? [])].join("、").slice(0, 500) || undefined;
  }
  return list;
}

export function extractStoryboardAssets(boards: TimedEpisode[]) {
  return candidatesFromEvidence(
    boards.flatMap((board) =>
      board.scenes.map((scene) => {
        const shots = scene.segments.flatMap((segment) => segment.shots);
        return {
          label: `${board.title} · ${scene.id}`,
          location: scene.location,
          characters: scene.characters,
          props: scene.props,
          details: [
            scene.anchor,
            scene.opening,
            ...shots.flatMap((shot) => [shot.action, shot.visual]),
          ].filter((text): text is string => !!text),
          shots: shots.map((shot) => ({
            closeup: closeup.test(shot.shotSize),
            sourceLine: shot.sourceLine,
            props: shot.direction?.props,
            displayLayers: shot.evidenceLayers,
            details: [
              shot.visual,
              shot.action,
              ...(shot.actionRefs?.map(({ text }) => text) ?? []),
            ].filter((text): text is string => !!text),
          })),
          dialogue: shots.flatMap((shot) =>
            shot.speaker && shot.dialogue
              ? [{ speaker: shot.speaker, text: shot.dialogue }]
              : []
          ),
        };
      })
    )
  );
}

export function extractTextStoryboardAssets(source: string) {
  const names = (text: string) => text.split(/[、，,；;]+/u).filter(Boolean);
  const scenes: SceneEvidence[] = [];
  let episode = "";
  let scene: SceneEvidence | undefined;
  let shot: ShotEvidence | undefined;
  const open = (label: string, location?: string) => {
    shot = undefined;
    const next = {
      label: [episode, label].filter(Boolean).join(" · "),
      location,
      characters: [],
      props: [],
      keyProps: [],
      details: [],
      shots: [],
      dialogue: [],
    };
    scenes.push(next);
    return next as SceneEvidence;
  };
  for (const raw of source.replace(/^\ufeff/u, "").split(/\r?\n|\r/u)) {
    const line = raw
      .trim()
      .replace(/^(?:#{1,6}|[-*+])\s+/u, "")
      .replace(/^\*\*([^*]+?)[：:]?\*\*\s*([：:]?)/u, "$1：");
    if (!line) continue;
    if (
      /^(?:第\s*[\d零〇一二三四五六七八九十百]+\s*[集章]|EP\s*\d+)/iu.test(line)
    ) {
      episode = line.slice(0, 130);
      scene = undefined;
      continue;
    }
    const timedHeading = line.match(/^(\d+[-–—]\d+)(?:\s+(.*))?$/u);
    if (
      timedHeading ||
      /^(?:分镜\s*\d+|第\s*\d+\s*场)(?:[\s：:]|$)/u.test(line)
    ) {
      scene = open(timedHeading?.[1] ?? line.slice(0, 60), timedHeading?.[2]);
      continue;
    }
    const field = line.match(
      /^(场景|人物|角色|道具|关键道具)\s*(?:[：:]\s*|\s+)(.*)$/u
    );
    if (field) {
      scene ??= open(`片段 ${scenes.length + 1}`);
      if (field[1] === "场景") {
        if (scene.location && cleanName(scene.location) !== cleanName(field[2]))
          scene = open(`片段 ${scenes.length + 1}`);
        scene.location = field[2];
      } else if (field[1] === "关键道具")
        scene.keyProps?.push(...names(field[2]));
      else if (field[1] === "道具") scene.props.push(...names(field[2]));
      else scene.characters.push(...names(field[2]));
      continue;
    }
    if (!scene && (phoneContext.test(line) || labeledScreen.test(line)))
      scene = open(`片段 ${scenes.length + 1}`);
    if (!scene) continue;
    if (/^\d{2}:\d{2}/u.test(line)) {
      const sourceLine = line.match(/原文第\s*(\d+)\s*行/u)?.[1];
      shot = {
        details: [],
        sourceLine: (sourceLine && Number(sourceLine)) || undefined,
      };
      scene.shots.push(shot);
      continue;
    }
    const dialogue = line.match(
      /^(?:台词|对白)\s*[（(]([^）)]+)[）)]\s*[：:]\s*(.*)$/u
    );
    const exportedSpeaker = line.match(/^([^：:]{1,60})[：:]\s*(.+)$/u);
    if (dialogue) {
      const [speaker, direction] = dialogue[1].split(/[：:]/u);
      scene.dialogue.push({
        speaker:
          speaker.replace(/的声音$/u, "") +
          (direction ? `（${direction}）` : ""),
        text: dialogue[2],
      });
    } else if (
      exportedSpeaker &&
      scene.characters.some(
        (name) =>
          normalizeStoryboardAssetName(cleanName(name)) ===
          normalizeStoryboardAssetName(
            cleanName(exportedSpeaker[1].split(/[（(]/u)[0])
          )
      )
    ) {
      scene.dialogue.push({
        speaker: exportedSpeaker[1],
        text: exportedSpeaker[2],
      });
    } else if (!/生成段|原文第/u.test(line)) {
      scene.details.push(line);
      if (
        /^(?:声音|连戏|空间锚点|初始状态|制作注)(?:[：:]|\s|[（(])/u.test(
          line
        ) ||
        / · O /u.test(line)
      )
        continue;
      if (shot) shot.details.push(line);
      else scene.shots.push({ details: [line] });
    }
  }
  return candidatesFromEvidence(scenes);
}

export function storyboardCandidateDefinition(
  candidate: StoryboardAssetCandidate
) {
  const {
    description,
    aspectRatio,
    kind,
    voiceId,
    voiceDirection,
    displayText,
  } = candidate;
  return {
    description,
    imageAspectRatio: aspectRatio,
    ...(kind === "prop" && displayText ? { displayText } : {}),
    ...(kind === "character" && voiceId
      ? {
          voiceId,
          voiceProvider: voiceFamilyOf(voiceId ?? ""),
          voiceName: voiceDisplayName(voiceId) ?? voiceId,
        }
      : {}),
    ...(kind === "character" && voiceDirection ? { voiceDirection } : {}),
  };
}
