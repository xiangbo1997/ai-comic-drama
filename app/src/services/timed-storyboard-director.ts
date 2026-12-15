import type { AssetSet } from "@/lib/assets/sets";
import { estimateSpeechSeconds } from "@/lib/shot-timing";
import { stableHash, stableStringify } from "@/lib/stable-hash";
import {
  buildTimedEpisode,
  isTimedDurationWarning,
  timedDurationWarning,
  type SourceEpisode,
  type TimedDirectorOptions,
  type TimedEpisode,
  type TimedShot,
} from "@/lib/timed-storyboard";
import {
  directionStateSchema,
  storyboardReplanSchema,
  timedDirectionSchema,
  type StoryboardReplan,
  type TimedDirectionState,
} from "@/lib/timed-storyboard-direction";
import { z } from "zod";

const generic = /按动作设机位|固定或小幅跟随|按动作取景|视情况(?:调整|处理)/u;
const evidencePattern =
  /(房本|房产证|协议|合同|手机|聊天记录|收据|名单|账本|欠条|文件|屏幕)[^。！？]{0,35}?(?:写着|写有|显示|标注|印着|内容为|内容是)\s*[：:]?\s*[「『“"]([^」』”"]+)[」』”"]/gu;
const offscreen = /电话|画外|旁白|OS|VO/iu;
const person = (speaker: string) => speaker.replace(/[（(].*$/u, "").trim();

export function directorSpeechMs(shot: TimedShot, speed?: number) {
  if (!shot.dialogue) return 0;
  const text = shot.dialogue;
  const punctuation = (text.match(/[，、,：:；;。？！?!…]/gu) ?? []).length;
  const pacing = speed
    ? (estimateSpeechSeconds(text) * 2.5) / speed
    : estimateSpeechSeconds(text);
  return shot.measuredSpeechMs ?? Math.ceil(pacing * 1000 + punctuation * 130);
}

export function storyboardDirectorInput(
  board: TimedEpisode,
  source: SourceEpisode,
  settings: TimedDirectorOptions
) {
  const sd15 = settings.skill === "seedance_15";
  const seed = buildTimedEpisode(
    source,
    { ...board.options, clipSec: sd15 ? 15 : board.options.clipSec },
    undefined,
    { fitDuration: false, directorCuts: true }
  );
  const scenes = seed.scenes.map((scene, index) => {
    const saved = board.scenes[index];
    const savedSpeech = saved.segments
      .flatMap(({ shots }) => shots)
      .filter((shot) => shot.dialogue);
    const units = scene.segments
      .flatMap(({ shots }) => shots)
      .flatMap((shot, _, siblings) => {
        if (
          !shot.dialogue ||
          !savedSpeech.some(
            (unit) =>
              unit.sourceLine === shot.sourceLine && unit.measuredSpeechMs
          )
        )
          return [shot];
        if (
          siblings.find((unit) => unit.sourceLine === shot.sourceLine) !== shot
        )
          return [];
        return savedSpeech
          .filter((unit) => unit.sourceLine === shot.sourceLine)
          .map((unit, index) => ({
            ...unit,
            id: `${shot.id}:D${index + 1}`,
            action: undefined,
          }));
      });
    const lines = source.scenes.find(({ id }) => id === scene.id)!.lines;
    const requiredEvidence = lines.flatMap((line) =>
      Array.from(line.text.matchAll(evidencePattern), ([, prop, text]) => ({
        prop,
        text,
        sourceLine: line.line,
      }))
    );
    const preferredMs = units.reduce(
      (sum, shot) => sum + shot.endMs - shot.startMs,
      0
    );
    return { scene, units, lines, requiredEvidence, preferredMs };
  });
  const minMs = board.options.minSec * 1000;
  const maxMs = board.options.maxSec * 1000;
  const preferredMs = scenes.reduce((sum, scene) => sum + scene.preferredMs, 0);
  const mandatorySpeechMs = scenes.reduce(
    (total, { units }) =>
      total +
      units.reduce(
        (sum, shot) => sum + directorSpeechMs(shot, sd15 ? 7 : undefined),
        0
      ),
    0
  );
  const sceneMinimumMs = sd15
    ? scenes.reduce((sum, { units }) => {
        const speechMs = units.reduce(
          (total, unit) => total + directorSpeechMs(unit, 7),
          0
        );
        return sum + Math.max(1, Math.ceil(speechMs / 15000)) * 15000;
      }, 0)
    : 0;
  const step = sd15 ? 15000 : 1000;
  const effectiveMax = sd15 ? Math.floor(maxMs / step) * step : maxMs;
  const lower = sd15
    ? Math.ceil(Math.max(minMs, sceneMinimumMs, mandatorySpeechMs) / step) *
      step
    : mandatorySpeechMs;
  if (lower > effectiveMax)
    throw new Error(
      sd15
        ? "即梦 15 秒预设的场次和对白无法放进本集时长范围，请调整时长目标或分段。"
        : `原文对白至少需 ${(mandatorySpeechMs / 1000).toFixed(1)} 秒，超过本集上限，请调整时长目标或修订原稿。`
    );
  return {
    scenes,
    minMs,
    maxMs: effectiveMax,
    sd15,
    targetMs: Math.min(
      effectiveMax,
      Math.max(minMs, lower, Math.round(preferredMs / step) * step)
    ),
  };
}

type DirectorInput = ReturnType<typeof storyboardDirectorInput>;

const replanShot =
  storyboardReplanSchema.shape.scenes.element.shape.segments.element.shape.shots
    .element;
const comicShot = replanShot
  .pick({
    size: true,
    visual: true,
    sound: true,
    camera: true,
    changes: true,
  })
  .extend({
    id: z.string(),
    direction: timedDirectionSchema
      .omit({ performanceMs: true, pauseMs: true })
      .extend({
        props: z
          .array(
            z.union([
              timedDirectionSchema.shape.props.element,
              directionStateSchema.shape.props.element
                .pick({ name: true })
                .transform(({ name }) => name),
            ])
          )
          .max(30)
          .default([]),
      }),
    lettering: z
      .array(
        z.object({
          prop: z.string().min(1).max(100),
          top: z.number().min(0).max(0.8),
        })
      )
      .max(8)
      .optional(),
  });
const comicResult = z.object({
  scenes: storyboardReplanSchema.shape.scenes.element
    .pick({
      id: true,
      anchor: true,
      opening: true,
      axis: true,
    })
    .extend({
      initial: directionStateSchema,
      shots: z.array(comicShot).min(1).max(150),
    })
    .array()
    .min(1)
    .max(80),
});

export const motionComicDirectorPrompt = `为已排好时序的漫剧逐镜做导演设计。只输出 JSON，每个文本字段用一句短句。
{"scenes":[{"id":"场ID","anchor":"空间关系","opening":"首镜画面","axis":"视线轴","initial":{"characters":[{"name":"","position":"","facing":"","gaze":"","pose":""}],"props":[{"name":"","holder":null,"position":"","state":""}],"light":"","background":""},"shots":[{"id":"镜ID","size":"近景","visual":"只写画面里的内容","camera":"固定","sound":"有依据的声音","direction":{"intent":"信息意图","focus":"视觉焦点","framingReason":"景别理由","cameraPosition":"相对机位","axisSide":"A","performance":"表演节拍","cut":"接下一镜的时机","role":"action","characters":[{"name":"","framing":"画内位置"}],"props":[]}}]}]}
场和镜的 ID 及顺序与输入一致。不得复述台词、输出时码、并镜或拆镜。首镜优先给出原文可见的异常或动作，通过站位、视线、手部动作与反应组织冲突，结尾留下原文的结果与余韵。size 用大远景、远景、全景、中景、中近景、近景、特写或大特写。role 用 space、speaker、reaction、detail、pause、action 或 pov。axisSide 是摄影机位于同一条视线轴的哪一侧。正拍、反拍、不同人物和不同景别可一直沿用这一侧。只有已用轴线上或正俯视的机位标记 neutral 后，才能从 A 切 B 或从 B 切 A。场末逐对检查。画外对白不添加出镜人物。
按原文全名把出镜人物及原文提及的关键道具登记在 initial，后续复用。镜头的画内人物用 direction.characters，画内道具用 direction.props 的字符串数组，例如 ["手机"]。visual 中出现的每个人名都须在本镜 direction.characters 中。角色看向画外时，在 visual 写视线方向（如「看向画外门边」），在 direction.performance 写画外对象的名字。changes 可省略，只有原文出现状态变化时才用，格式与 initial 相同，只提交变化项；连续场继承终态。相同人物和物件保持画面识别特征。
镜头给了 lettering 时，按输入的顺序为每段字返回 lettering:[{"prop":"该文字所在的已登记道具全名","top":0.4}]，top 为画面中承托文字区域的归一化上沿。文字载体须在本镜出画，画面和表演描述只写载体及清晰无字区域，证据原字不出现在任何输出文本字段。`;

function shotLettering(
  shot: TimedShot,
  sourceAction: string,
  required: DirectorInput["scenes"][number]["requiredEvidence"]
) {
  const action = shot.action ?? "";
  const explicitlyVisible = Array.from(
    sourceAction.matchAll(
      /(?:贴着|写着|写有|印着|显示|亮起|顶出[^“「『"]{0,12}|点下|标注|内容为)\s*[：:]?\s*[“「『"]([^”」』"]+)[”」』"]/gu
    ),
    ([, text]) => text
  ).filter((text) => action.includes(text));
  return [
    ...new Set([
      ...explicitlyVisible,
      ...required
        .filter(
          ({ sourceLine, text }) =>
            sourceLine === shot.sourceLine && action.includes(text)
        )
        .map(({ text }) => text),
      ...(shot.evidenceLayers ?? []).map(({ text }) => text),
    ]),
  ].sort((left, right) => action.indexOf(left) - action.indexOf(right));
}

export function motionComicDirectorInput(
  board: TimedEpisode,
  input: DirectorInput
) {
  if (timedDurationWarning(board.durationMs, board.options)) return;
  const scenes = board.scenes.map((scene, index) => {
    const { lines, requiredEvidence } = input.scenes[index];
    const shots = scene.segments.flatMap(({ shots }) => shots);
    return {
      scene,
      lines,
      requiredEvidence,
      shots,
      lettering: shots.map((shot) =>
        shotLettering(
          shot,
          lines.find(
            ({ line, kind }) => line === shot.sourceLine && kind === "action"
          )?.text ?? "",
          requiredEvidence
        )
      ),
    };
  });
  if (
    scenes.some(({ shots, lettering, lines }) =>
      shots.some(
        (shot, index) =>
          shot.endMs - shot.startMs < Math.max(800, directorSpeechMs(shot)) ||
          shot.actionRefs?.some(({ line }) => line !== shot.sourceLine) ||
          lettering[index].some(
            (text) =>
              !shot.sourceLine ||
              !lines.some(
                ({ line, text: original }) =>
                  line === shot.sourceLine && original.includes(text)
              ) ||
              Math.max(900, Array.from(text).length * 130) >
                shot.endMs - shot.startMs
          )
      )
    )
  )
    return;
  return scenes.map(({ scene, shots, lettering }) => ({
    id: scene.id,
    location: scene.location,
    characters: scene.characters,
    props: scene.props,
    shots: shots.map((shot, index) => ({
      id: shot.id,
      durationMs: shot.endMs - shot.startMs,
      action: shot.action,
      dialogue: shot.dialogue,
      speaker: shot.speaker,
      ...(lettering[index].length && { lettering: lettering[index] }),
    })),
  }));
}

export function applyMotionComicDirection(
  board: TimedEpisode,
  input: DirectorInput,
  scenes: NonNullable<ReturnType<typeof motionComicDirectorInput>>,
  value: unknown,
  settings: TimedDirectorOptions,
  set?: AssetSet
) {
  const result = comicResult.parse(value);
  check(result.scenes.length === scenes.length, "导演稿漏场或重复场次。");
  const replan = result.scenes.map((candidate, sceneIndex) => {
    const scene = board.scenes[sceneIndex];
    const overview = scenes[sceneIndex];
    check(
      candidate.id === scene.id &&
        overview.shots.length === candidate.shots.length,
      `${scene.id} 的场次或镜头数量与已保存时序不符。`
    );
    let cursor = 0;
    return {
      ...candidate,
      rationale: "沿用已保存时序，按原动作与对白安排构图和接镜。",
      segments: scene.segments.map(({ shots }) => ({
        shots: shots.map((shot) => {
          const draft = candidate.shots[cursor];
          const { lettering = [], durationMs } = overview.shots[cursor++];
          check(draft.id === shot.id, `${shot.id} 镜头漏项、重复或顺序错误。`);
          check(
            (draft.lettering?.length ?? 0) === lettering.length,
            `${shot.id} 的证据文字载体数量不符。`
          );
          return {
            ...draft,
            units: [shot.id],
            durationMs,
            direction: {
              ...draft.direction,
              performanceMs: shot.action ? 1000 : 0,
              pauseMs: 0,
            },
            layers: lettering.map((text, index) => ({
              prop: draft.lettering![index].prop,
              sourceLine: shot.sourceLine!,
              text,
              x: 0.16,
              y: draft.lettering![index].top,
              width: 0.68,
              height: 0.14,
              startMs: 0,
              endMs: durationMs,
            })),
          };
        }),
      })),
    };
  });
  const fixedInput = {
    ...input,
    scenes: input.scenes.map((scene, index) => ({
      ...scene,
      units: board.scenes[index].segments.flatMap(({ shots }) => shots),
    })),
  };
  return applyStoryboardDirection(
    board,
    fixedInput,
    { scenes: replan },
    settings,
    set,
    true
  );
}

export function storyboardDirectorPrompt(input: DirectorInput) {
  return `在写镜头前先按本集目标、场次偏好时长和原文必需动作，分配场、生成段、镜预算。整体规划后才输出完整 JSON，逐场逐段给出镜头。每场 rationale 说明时长取舍。超限时重新组织镜头，例如让反应镜承接原对白、把可同时发生的动作放在同一镜，保留因果及所有原文单位，禁止只改 durationMs。输出结构 ${JSON.stringify(z.toJSONSchema(storyboardReplanSchema))}。
每镜用 direction 分别写信息意图、注意焦点、景别理由、相对可定位的机位、轴线侧、主体动作和通向下一镜的切点。先用空间镜确立必要地理关系，中景表现互动，中近景呈现关系变化，近景看表情，特写看手、眼睛、道具或文字。对峙可用同轴正反过肩，发现可用主观镜头。按叙事功能切镜。重要对白尽量跨说话者与听者反应或手部细节，留出有价值的停顿，冲突通过距离、焦点、构图或动作强化。对白可以留在画外并落在反应镜上。
units 必须按输入顺序覆盖全部原文单位且恰好一次。每镜至多一个连续对白块，同一句的相邻片段可合并。动作相容时可与同镜对白并行。空 units 仅供已知空间、无新增事件的反应、细节、主观和停顿镜。给 performanceMs 预留可真实完成的动作时间，pauseMs 是动作和对白之外的停顿。角色和物品名称沿用原文。initial 为演员与物品的场内初始位置、持有人、状态和光源，characters 写本镜实际出画的角色及屏幕位置，props 写本镜可见的道具。changes 只记录本镜发生的状态变化，未列出的角色、道具、光源、陈设及破坏延续上一镜终态。跨生成段同样继承；同地连续场也要承接。跨轴先安排中性建立镜。
输出前逐镜检查资产名。direction.characters、direction.props、changes 和 layers 引用的名称必须逐字来自本场 initial，人物尚未入画或道具尚在画外时也需在 initial 登记其初始位置。同一资产只用一个名称。例如 initial 若写「白黑小票机」，direction.props 也写「白黑小票机」。玻璃、门框、窗帘等环境陈设只写 visual 或 background，除非原文明确登记为需要操作的道具。
所有原文明确需要读到的证据逐字放进 layers。requiredEvidence 是已识别的强制项，也要检查其他原文行。layers 的坐标是归一化矩形，时间是镜内毫秒，给拍摄区域正视角度、无反光无遮挡和阅读时间。visual 只描述无字底板。没有原文字样时禁止编造，画面只展现物件。
${input.sd15 ? "即梦 15 秒预设：每段恰好 15000ms，3–5 镜，每镜 2500–5000ms。以戏剧转折、情绪落点和场景切换分段。台词逐字保留，每镜最多25字，按情绪采用每秒2–7字，标记 speechRate。每段给 hook、function、blocking（ASCII）和关键承接。每镜给 motion 和 reference，每场 cast 记录首次出现角色的固定 look 和 voice，使用已确认的资产标签或从原文稳定补全脸型、发型、服装、配饰、色系，音色描述含年龄感、质感、基准语速。visual 自包含，复用已有档案。为短于3秒的镜头标注生成3秒后按时间码裁切。只有实际能承接的同轴同构图镜头使用上镜尾帧，真正换机位时仍继承动作状态。按剧情写动态与分层音效，已知原声逐字保留，不添加解说、BGM 或字幕。画面风格以用户指定和剧本为准。" : ""}`;
}

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function uniqueNames(items: string[]) {
  return new Set(items).size === items.length;
}

function resolveShotAssetName(name: string, registered: string[]) {
  if (registered.includes(name) || name.length < 2) return name;
  const matches = registered.filter((entry) => entry.includes(name));
  return matches.length === 1 ? matches[0] : name;
}

function assertMentions(
  text: string,
  known: string[],
  actual: string[],
  label: string
) {
  const omitted = known.find(
    (name) =>
      name.length >= 2 &&
      text.includes(name) &&
      !actual.includes(name) &&
      !actual.some((item) => item.includes(name) && text.includes(item))
  );
  check(!omitted, `${label} 提到「${omitted}」，但出镜清单未登记。`);
}

function applyChanges(
  state: TimedDirectionState,
  changes: StoryboardReplan["scenes"][number]["segments"][number]["shots"][number]["changes"],
  hasAction: boolean,
  id: string
): TimedDirectionState {
  function merge<T extends { name: string }>(prior: T[], patches: T[] = []) {
    const names = patches.map(({ name }) => name);
    check(
      uniqueNames(names) &&
        patches.every(({ name }) => prior.some((item) => item.name === name)),
      `${id} 状态变化引用了重复或未登记的资产。`
    );
    const byName = new Map(patches.map((item) => [item.name, item]));
    return prior.map((item) => byName.get(item.name) ?? item);
  }
  const props = merge(state.props, changes?.props);
  const light = changes?.light ?? state.light;
  const background = changes?.background ?? state.background;
  check(
    hasAction ||
      (light === state.light &&
        background === state.background &&
        stableStringify(props) === stableStringify(state.props)),
    `${id} 状态无原文动作依据，道具、光源或陈设必须继承上镜。`
  );
  check(
    props.every(
      ({ holder }) =>
        !holder || state.characters.some(({ name }) => name === holder)
    ),
    `${id} 道具持有人未登记。`
  );
  return {
    characters: merge(state.characters, changes?.characters),
    props,
    light,
    background,
  };
}

function evidenceLayers(
  layers: StoryboardReplan["scenes"][number]["segments"][number]["shots"][number]["layers"],
  lines: DirectorInput["scenes"][number]["lines"],
  props: string[],
  assets: Map<string, string>,
  units: TimedShot[],
  duration: number,
  visual: string,
  id: string
) {
  return layers.map((layer) => {
    const { prop, sourceLine, text, x, y, width, height, startMs, endMs } =
      layer;
    const associated = units.some((unit) => unit.sourceLine === sourceLine);
    const origin = lines.find(({ line }) => line === sourceLine)?.text;
    check(
      associated && origin?.includes(text) && props.includes(prop),
      `${id} 的证据文字必须来自本镜关联原文，且道具须可见。`
    );
    check(
      x + width <= 1.000001 &&
        y + height <= 1.000001 &&
        endMs <= duration &&
        endMs - startMs >=
          Math.max(900, Math.ceil(Array.from(text).length * 130)),
      `${id} 的文字图层越界或停留时间不足。`
    );
    check(!visual.includes(text), `${id} 请把证据原字只放在独立文字图层。`);
    return { ...layer, assetId: assets.get(prop)! };
  });
}

export function applyStoryboardDirection(
  board: TimedEpisode,
  input: DirectorInput,
  result: StoryboardReplan,
  settings: TimedDirectorOptions,
  set?: AssetSet,
  keepTiming = false
): TimedEpisode {
  check(
    result.scenes.length === input.scenes.length,
    "导演方案未覆盖全部场次。"
  );
  let cursor = 0;
  let previous:
    | { scene: string; location: string; state: TimedDirectionState }
    | undefined;
  const cast = new Map<
    string,
    NonNullable<TimedShot["castReferences"]>[number]
  >();
  const scenes = result.scenes.map((candidate, index) => {
    const { scene, units, lines, requiredEvidence } = input.scenes[index];
    check(
      candidate.id === scene.id,
      `预期场次 ${scene.id}，请保留原文场次及顺序。`
    );
    const text = lines.map((line) => line.text).join("\n");
    const characters = candidate.initial.characters.map(({ name }) => name);
    const props = candidate.initial.props.map(({ name }) => name);
    check(
      uniqueNames(characters) && uniqueNames(props),
      `${scene.id} 场内人物或道具重复。`
    );
    check(
      characters.every(
        (name) => scene.characters.includes(name) || text.includes(name)
      ) &&
        props.every(
          (name) => scene.props.includes(name) || text.includes(name)
        ),
      `${scene.id} 人物与道具必须有原文依据。`
    );
    const potential = [...new Set([...scene.characters, ...scene.props])];
    const qualified = [...characters, ...props];
    assertMentions(
      candidate.opening +
        lines
          .filter(({ kind }) => kind === "action")
          .map(({ text }) => text)
          .join("\n"),
      potential,
      qualified,
      scene.id
    );
    check(
      candidate.initial.props.every(
        ({ holder }) => !holder || characters.includes(holder)
      ),
      `${scene.id} 初始道具持有人未登记。`
    );
    if (
      previous?.location === scene.location &&
      !/\b(?:次日|转日)\b|次日|翌日|数[天日]后|翌晨/u.test(text)
    ) {
      for (const prop of candidate.initial.props) {
        const inherited = previous.state.props.find(
          ({ name }) => name === prop.name
        );
        check(
          !inherited || stableStringify(inherited) === stableStringify(prop),
          `${scene.id} 的「${prop.name}」需延续 ${previous.scene} 的终态。`
        );
      }
    }
    if (input.sd15) {
      for (const item of candidate.cast ?? []) {
        const existing = cast.get(item.name);
        check(
          characters.includes(item.name) &&
            (!existing ||
              (existing.look === item.look && existing.voice === item.voice)),
          `${scene.id} 角色外观和音色档案须与前场一致。`
        );
        cast.set(item.name, {
          ...item,
          seed: Number.parseInt(stableHash(item.name).slice(0, 8), 16),
        });
      }
      check(
        characters.every((name) => cast.has(name)),
        `${scene.id} 请为场内角色给出固定外观和音色。`
      );
    }
    let lastShot: TimedShot | undefined;
    const propAssets = new Map(
      props.map((name) => {
        const matches =
          set?.members.filter(
            (member) =>
              member.kind === "prop" &&
              (member.name === name ||
                (Array.isArray(member.definition.aliases) &&
                  member.definition.aliases.includes(name)))
          ) ?? [];
        return [
          name,
          matches.length === 1
            ? matches[0].assetId
            : `prop-${stableHash(name.normalize("NFKC").trim()).slice(0, 20)}`,
        ];
      })
    );
    let state = candidate.initial;
    let lastSide: "A" | "B" | "neutral" = "neutral";
    let unitIndex = 0;
    let shotIndex = 0;
    const layersUsed: { prop: string; sourceLine: number; text: string }[] = [];
    const segments = candidate.segments.map((segment, segmentIndex) => {
      const savedSegment = keepTiming
        ? board.scenes[index].segments[segmentIndex]
        : undefined;
      const id = savedSegment?.id ?? `${scene.id}/G${segmentIndex + 1}`;
      const startMs = cursor;
      if (input.sd15)
        check(
          segment.shots.length >= 3 &&
            segment.shots.length <= 5 &&
            segment.hook &&
            segment.function &&
            segment.blocking,
          `${id} 即梦预设需要 3–5 镜、核心看点、戏剧功能和站位图。`
        );
      const shots = segment.shots.map((draft, index) => {
        const savedShot = savedSegment?.shots[index];
        shotIndex++;
        const shotId = savedShot?.id ?? `${scene.id}/S${shotIndex}`;
        const next = units.slice(unitIndex, unitIndex + draft.units.length);
        check(
          next.length === draft.units.length &&
            next.every((unit, i) => unit.id === draft.units[i]),
          `${shotId} 原文单位漏项、重复或顺序错误。`
        );
        unitIndex += next.length;
        const speech = next.filter((unit) => unit.dialogue);
        const firstSpeech = speech[0];
        check(
          speech.every(
            (unit, i) =>
              unit.sourceLine === firstSpeech.sourceLine &&
              next.indexOf(unit) === next.indexOf(firstSpeech) + i
          ),
          `${shotId} 包含不连续的对白，请拆镜或分配独立反应镜。`
        );
        const dialogue = speech.map((unit) => unit.dialogue).join("");
        const action = next.filter((unit) => unit.action);
        const direction = {
          ...draft.direction,
          characters: draft.direction.characters.map((entry) => ({
            ...entry,
            name: resolveShotAssetName(entry.name, characters),
          })),
          props: draft.direction.props.map((name) =>
            resolveShotAssetName(name, props)
          ),
        };
        if (input.sd15 && direction.reference === "previous_tail")
          check(
            lastShot?.direction?.axisSide === direction.axisSide &&
              lastShot.direction.cameraPosition === direction.cameraPosition &&
              lastShot.shotSize === draft.size,
            `${shotId} 尾帧只能用于机位、轴线、景别相同的承接镜头。`
          );
        const visible = direction.characters.map(({ name }) => name);
        check(
          uniqueNames(visible) && uniqueNames(direction.props),
          `${shotId} 出镜角色或道具重复登记。`
        );
        const unregistered = [
          ...visible.filter((name) => !characters.includes(name)),
          ...direction.props.filter((name) => !props.includes(name)),
        ];
        check(
          unregistered.length === 0,
          `${shotId} 出镜资产「${unregistered.join("、")}」未在开场状态登记。请使用本场已登记的全名。`
        );
        assertMentions(draft.visual, characters, visible, shotId);
        assertMentions(draft.visual, props, direction.props, shotId);
        if (
          firstSpeech?.speaker &&
          !offscreen.test(firstSpeech.speaker) &&
          direction.role === "speaker"
        )
          check(
            visible.includes(person(firstSpeech.speaker)),
            `${shotId} 说话者未登记出镜。`
          );
        check(
          !generic.test(
            [
              draft.visual,
              draft.camera,
              direction.cameraPosition,
              direction.performance,
            ].join(" ")
          ),
          `${shotId} 缺少可执行机位或动作。`
        );
        check(
          lastSide === "neutral" ||
            direction.axisSide === "neutral" ||
            direction.axisSide === lastSide,
          `${shotId} 跨轴前需要中性机位建立新方向。`
        );
        lastSide = direction.axisSide;
        const measured =
          speech.length === 1 ? firstSpeech.measuredSpeechMs : undefined;
        const speechEstimate = speech.reduce(
          (sum, unit) => sum + directorSpeechMs(unit, direction.speechRate),
          0
        );
        if (input.sd15)
          check(
            draft.durationMs >= 2500 &&
              draft.durationMs <= 5000 &&
              Array.from(dialogue.replace(/[\s\p{P}]/gu, "")).length <= 25 &&
              direction.motion &&
              (!dialogue || direction.speechRate),
            `${shotId} 即梦镜长须为 2.5–5 秒，台词最多 25 字并标明语速和运动幅度。`
          );
        check(
          speech.length <= 1 || !speech.some((unit) => unit.measuredSpeechMs),
          `${shotId} 含实测语音，请保留原实读块。`
        );
        const speechMs = Math.max(
          speechEstimate,
          directorSpeechMs(
            { ...next[0], dialogue, measuredSpeechMs: measured },
            direction.speechRate
          )
        );
        const actionFloor = action.length
          ? 1000 + (action.length - 1) * 650
          : 0;
        check(
          direction.performanceMs >= actionFloor &&
            draft.durationMs >=
              Math.max(speechMs, direction.performanceMs) + direction.pauseMs,
          `${shotId} 的对白、动作或停顿超过镜头预算，请重新编排声画。`
        );
        const speaker = firstSpeech?.speaker;
        if (direction.role === "reaction" && speaker) {
          check(
            visible.some((name) => name !== person(speaker)),
            `${shotId} 未登记出镜的听者，无法执行反应镜头。`
          );
        }
        const layers = evidenceLayers(
          draft.layers.map((layer) => ({
            ...layer,
            prop: resolveShotAssetName(layer.prop, props),
          })),
          lines,
          direction.props,
          propAssets,
          next,
          draft.durationMs,
          [
            draft.visual,
            direction.performance,
            direction.cameraPosition,
            direction.focus,
          ].join(" "),
          shotId
        );
        layersUsed.push(...layers);
        const start = cursor;
        cursor += draft.durationMs;
        const prior = state;
        state = applyChanges(state, draft.changes, action.length > 0, shotId);
        if (!settings.lighting)
          check(state.light === prior.light, `${shotId} 已关闭变光。`);
        const sourceLine = firstSpeech?.sourceLine ?? action[0]?.sourceLine;
        const actionTexts = action.map((unit) => unit.action).join("\n");
        lastShot = {
          id: shotId,
          startMs: start,
          endMs: cursor,
          sourceLine,
          actionRefs: [...new Set(action.map((unit) => unit.sourceLine!))].map(
            (line) => ({
              line,
              text: lines.find((entry) => entry.line === line)!.text,
            })
          ),
          ...(actionTexts ? { action: actionTexts } : {}),
          ...(dialogue
            ? {
                dialogue,
                speaker: firstSpeech.speaker,
                measuredSpeechMs: measured,
              }
            : {}),
          visual: draft.visual,
          shotSize: draft.size,
          camera: settings.camera ? draft.camera : "static",
          lighting: prior.light,
          sound: draft.sound,
          continuity: direction.cut,
          direction,
          stateBefore: prior,
          stateAfter: state,
          evidenceLayers: layers,
          ...(savedShot && {
            sourceLine: savedShot.sourceLine,
            actionRefs: savedShot.actionRefs,
          }),
          ...(input.sd15
            ? {
                castReferences: visible.map((name) => cast.get(name)!),
                generation: {
                  sceneSeed: Number.parseInt(
                    stableHash(scene.location).slice(0, 8),
                    16
                  ),
                  requestSeconds: Math.max(
                    3,
                    Math.ceil(draft.durationMs / 1000)
                  ),
                  aspect: board.options.aspect,
                  reference: direction.reference ?? "assets",
                },
              }
            : {}),
        };
        return lastShot;
      });
      check(
        cursor - startMs <= (input.sd15 ? 15000 : board.options.clipSec * 1000),
        `${id} 超出生成段预算，请重排镜头。`
      );
      if (input.sd15)
        check(cursor - startMs === 15000, `${id} 必须恰好 15 秒。`);
      return {
        ...savedSegment,
        id,
        startMs,
        endMs: cursor,
        shots,
        hook: segment.hook ?? savedSegment?.hook,
        function: segment.function ?? savedSegment?.function,
        blocking: segment.blocking ?? savedSegment?.blocking,
      };
    });
    check(unitIndex === units.length, `${scene.id} 有原文单位尚未覆盖。`);
    for (const item of requiredEvidence)
      check(
        layersUsed.some(
          (layer) =>
            layer.sourceLine === item.sourceLine &&
            layer.text === item.text &&
            (layer.prop.includes(item.prop) || item.prop.includes(layer.prop))
        ),
        `${scene.id} 原文第 ${item.sourceLine} 行缺少可读的证据文字图层。`
      );
    check(
      layersUsed.every(
        ({ text }) =>
          !candidate.opening.includes(text) && !candidate.anchor.includes(text)
      ),
      `${scene.id} 证据原字应保存在文字图层。`
    );
    previous = { scene: scene.id, location: scene.location, state };
    return {
      ...scene,
      characters,
      props,
      segments,
      opening: candidate.opening,
      anchor: candidate.anchor,
      axis: candidate.axis,
      initialState: candidate.initial,
      timingRationale: candidate.rationale,
      propAssets: [...propAssets].map(([name, assetId]) => ({ name, assetId })),
    };
  });
  check(
    cursor >= input.minMs && cursor <= input.maxMs,
    `导演稿为 ${cursor / 1000} 秒，预设范围为 ${input.minMs / 1000}–${input.maxMs / 1000} 秒。请重新编排镜头和段落。`
  );
  return {
    ...board,
    scenes,
    durationMs: cursor,
    directorOptions: settings,
    options: {
      ...board.options,
      skill: settings.skill,
      clipSec: input.sd15 ? 15 : board.options.clipSec,
    },
    warnings: board.warnings.filter(
      (message) =>
        !isTimedDurationWarning(message) && !message.includes("对白超出段长")
    ),
  };
}
