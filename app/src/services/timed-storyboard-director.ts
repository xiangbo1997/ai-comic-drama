import { directorLocation, resolveIdentity } from "@/lib/episode-identity";
import {
  bindDirectionState,
  shotIdentities,
  type DirectorContext,
} from "./episode-cast";
import type { AssetSet } from "@/lib/assets/sets";
import { stableHash, stableStringify } from "@/lib/stable-hash";
import {
  buildTimedEpisode,
  assertTimedCues,
  timedSpeechBudgetMs,
  timedSpeechDelivery,
  isTimedDurationWarning,
  type SourceEpisode,
  type TimedDirectorOptions,
  type TimedEpisode,
  type TimedShot,
} from "@/lib/timed-storyboard";
import {
  storyboardReplanSchema,
  suggestTimedBeat,
  type StoryboardReplan,
  type TimedDirectionState,
} from "@/lib/timed-storyboard-direction";
import {
  DIRECTOR_CRAFT_RULES,
  STAGING_RULES,
} from "@/lib/prompts/director-craft";
import { z } from "zod";

const generic = /按动作设机位|固定或小幅跟随|按动作取景|视情况(?:调整|处理)/u;
const evidencePattern =
  /(房本|房产证|协议|合同|手机|聊天记录|收据|名单|账本|欠条|文件|屏幕)[^。！？]{0,35}?(?:写着|写有|显示|标注|印着|内容为|内容是)\s*[：:]?\s*[「『“"]([^」』”"]+)[」』”"]/gu;
const offscreen = /电话|画外|旁白|OS|VO/iu;
const person = (speaker: string) => speaker.replace(/[（(].*$/u, "").trim();

export const directorSpeechMs = timedSpeechBudgetMs;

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

export function storyboardDirectorPrompt(
  input: DirectorInput,
  compact = false
) {
  const cues = `${DIRECTOR_CRAFT_RULES}
${STAGING_RULES}
在 direction.lens 写镜头焦距，composition 写具体构图，audioMode 选 native 或 post_dub。initial.continuityVersion 填 2，人物左右手分别用 leftHand、rightHand 记录演员手势及持有的实物，明确空手写空数组，无法确定留待核。换轴写 axisChangeReason。同一镜避免安排连续复杂任务，关键手部交接、对白与反应优先分镜。
先辨认冲突、爆发、揭示、关键道具、反转、悬念，再按信息量、实读、动作和反应预算时长，不平均分配。每镜 direction.beat 选 conflict/outburst/reveal/prop/reversal/suspense/reaction/setup。cut 写具体切点，cutReason 说明此刻为什么转移观众注意力；保留长镜时写明维持构图的理由。除纯景物外，为出镜主体写 acting，逐人按年龄、性格及当下所知写 name、emotion、emotion_intensity（0–1）、facial_expression、eye_direction（指向对象）、body_language、speaking_style、movement_speed、emotional_transition。performance 串起动作起势、接触、完成和镜末姿势，不能用运镜代替表演。
direction.audio 写 delivery（onscreen、offscreen、narration 或无对白 silent）、ambient、sfx、music；没有的声音填“无”。电话、画外说话者、旁白和听者反应不让画中人物跟读。有台词的 speechStartMs 与 speechEndMs 成对给出，镜内相对毫秒，容纳原声实读与标点，留出 pauseMs，禁止截掉尾句。
人物别名与正式名指同一人，出镜清单用档案姓名。记录固定锚点 anchorId、实地位置 position、画面侧 screenSide、连续空间 continuityGroupId，换轴或重置须给出原因。共持用 holders 逐人登记持物手，短暂接触不转移归属。身份与地点编号由服务端绑定。
有明确依据时在 initial 和 changes 保留同一 instanceId 和人物 gazeTarget，道具记录 hand（left/right/both/none/unknown）、orientation、isOpen、inUse 和 handover。交接须展示双方接触再松手。画外或遮挡不代表物件消失。`;
  if (compact)
    return `你为竖屏漫剧做可直接拍摄的分镜。只返回一个 JSON 对象，文字字段用一短句。不要重抄对白、原文、推理或模板。
${cues}
结构如下。方括号数组按原顺序填，每个场和段至少一镜。没有道具、人物、文字或变化就用空数组或省略可选的 changes。毫秒为整数。
{"scenes":[{"id":"","anchor":"空间基准","opening":"首镜画面","axis":"视线轴","rationale":"时长分配","initial":{"characters":[{"name":"","position":"","facing":"","gaze":"","pose":""}],"props":[{"name":"","holder":null,"position":"","state":""}],"light":"","background":""},"segments":[{"shots":[{"units":["原文单位ID"],"durationMs":4000,"size":"近景","camera":"固定","visual":"可见画面","sound":"可听声音","direction":{"intent":"要传达什么","focus":"看哪里","framingReason":"景别理由","cameraPosition":"可定位的机位","axisSide":"A","performance":"可演动作","cut":"接下一镜的切点","role":"action","characters":[{"name":"","framing":"画内位置"}],"props":["道具全名"],"performanceMs":1100,"pauseMs":0},"changes":{"props":[{"name":"","holder":null,"position":"","state":""}]},"layers":[]}]}]}]}
scenes.id、units 只能用提供的 ID，全部原文单位按顺序恰好覆盖一次。每镜只绑定同一句的连续对白。可把相邻且同时发生的动作放在一镜。镜长须容纳对白或动作的较长者加停顿，没有语速标注时按每秒约 2.5 字，标注 speechRate 可用 2–7。performanceMs 至少为第一条动作 1000，加每条额外动作 650。每段不超过 budget.clipSec。所有镜长之和落在 budget.minMs 与 budget.maxMs 内，优先接近 targetMs。
size 用大远景、远景、全景、中景、中近景、近景、特写、大特写之一。role 用 space、speaker、reaction、detail、pause、action、pov 之一。axisSide 用 A、B 或 neutral。跨轴先用中性镜。先用可见异常或动作牵引观看，切点跟随信息或眼神变化。用道具细节、人物反应和画面结果交代因果。旁白和画外对白不新增出镜人物。
本场出镜角色及道具先在 initial 登记，direction、changes、layers 复用完全相同的名称。visual 写到的人物或道具须登记出镜。环境背景写在 background 或 visual。changes 仅写本镜实际发生的状态变化，同地连续场保持道具终态。人物固定脸型与服装按素材设定。
有需要读到的原文字样，在关联动作镜的 layers 写 {"prop":"登记的道具全名","sourceLine":1,"text":"原文逐字片段","x":0.2,"y":0.4,"width":0.6,"height":0.15,"startMs":300,"endMs":3000}。坐标归一化，起止以镜内毫秒计。逐条覆盖 requiredEvidence，留出至少 900 毫秒且每字 130 毫秒。visual、开场和空间描述写留白位置，原字只出现在文字层。例子中的值按实际场景替换。`;
  return `在写镜头前先按本集目标、场次偏好时长和原文必需动作，分配场、生成段、镜预算。整体规划后才输出完整 JSON，逐场逐段给出镜头。每场 rationale 说明时长取舍。超限时重新组织镜头，例如让反应镜承接原对白、把可同时发生的动作放在同一镜，保留因果及所有原文单位，禁止只改 durationMs。输出结构 ${JSON.stringify(z.toJSONSchema(storyboardReplanSchema))}。
${cues}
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

function validateProps(props: TimedDirectionState["props"], id: string) {
  for (const prop of props) {
    if (
      !prop.holder &&
      prop.hand &&
      prop.hand !== "unknown" &&
      prop.hand !== "none"
    )
      throw new Error(`${id} 的「${prop.name}」未指定持有人，不能标记为手持。`);
  }
}

function applyChanges(
  state: TimedDirectionState,
  changes: StoryboardReplan["scenes"][number]["segments"][number]["shots"][number]["changes"],
  hasAction: boolean,
  id: string
): TimedDirectionState {
  function merge<T extends { name: string; instanceId?: string }>(
    prior: T[],
    patches: T[] = []
  ) {
    const names = patches.map(({ name }) => name);
    check(
      uniqueNames(names) &&
        patches.every(({ name }) => prior.some((item) => item.name === name)),
      `${id} 状态变化引用了重复或未登记的资产。`
    );
    const byName = new Map(patches.map((item) => [item.name, item]));
    return prior.map((item) => {
      const patch = byName.get(item.name);
      if (!patch) return item;
      check(
        !item.instanceId ||
          !patch.instanceId ||
          item.instanceId === patch.instanceId,
        `${id} 的「${item.name}」实例不一致，请沿用场内登记的资产。`
      );
      return { ...item, ...patch };
    });
  }
  // 交接完成转为单持或放下时，不能沿用上一镜的共持人。
  const props = merge(
    state.props,
    changes?.props?.map((prop) => ({ ...prop, holders: prop.holders }))
  );
  validateProps(props, id);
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
      ({ holder, holders }) =>
        (!holder || state.characters.some(({ name }) => name === holder)) &&
        (!holders ||
          holders.every((h) =>
            state.characters.some(({ name }) => name === h.name)
          ))
    ),
    `${id} 道具持有人未登记。`
  );
  return {
    ...state,
    ...(changes?.continuityGroupId && {
      continuityGroupId: changes.continuityGroupId,
    }),
    resetReason: changes?.resetReason,
    axisChangeReason: changes?.axisChangeReason,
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
  context?: DirectorContext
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
  const actors = context?.cast ?? [];
  const canonical = (name: string) =>
    resolveIdentity(name, actors)?.name ?? name;
  const scenes = result.scenes.map((draftScene, index) => {
    const { scene, units, lines, requiredEvidence } = input.scenes[index];
    const location = directorLocation({ ...scene, lines });
    const candidate = context
      ? {
          ...draftScene,
          initial: bindDirectionState(draftScene.initial, location, context),
          cast: draftScene.cast?.map((item) => ({
            ...item,
            name: canonical(item.name),
          })),
        }
      : draftScene;
    check(
      candidate.id === scene.id,
      `预期场次 ${scene.id}，请保留原文场次及顺序。`
    );
    const text = lines.map((line) => line.text).join("\n");
    const characters = candidate.initial.characters.map(({ name }) => name);
    const props = candidate.initial.props.map(({ name }) => name);
    validateProps(candidate.initial.props, scene.id);
    const instances = [
      ...candidate.initial.characters,
      ...candidate.initial.props,
    ].flatMap((item) => (item.instanceId ? [item.instanceId] : []));
    check(uniqueNames(instances), `${scene.id} 人物或道具实例重复。`);
    check(
      uniqueNames(characters) && uniqueNames(props),
      `${scene.id} 场内人物或道具重复。`
    );
    check(
      characters.every(
        (name) =>
          scene.characters.some((entry) => canonical(entry) === name) ||
          text.includes(name)
      ) &&
        props.every(
          (name) => scene.props.includes(name) || text.includes(name)
        ),
      `${scene.id} 人物与道具必须有原文依据。`
    );
    const potential = [
      ...new Set([...scene.characters.map(canonical), ...scene.props]),
    ];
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
        ({ holder, holders }) =>
          (!holder || characters.includes(holder)) &&
          (!holders || holders.every((h) => characters.includes(h.name)))
      ),
      `${scene.id} 初始道具持有人未登记。`
    );
    if (
      previous?.location === location &&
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
      const id = `${scene.id}/G${segmentIndex + 1}`;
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
      const shots = segment.shots.map((draft) => {
        const shotId = `${scene.id}/S${++shotIndex}`;
        const next = units.slice(unitIndex, unitIndex + draft.units.length);
        check(
          next.length === draft.units.length &&
            next.every((unit, i) => unit.id === draft.units[i]),
          `${shotId} 原文单位漏项、重复或顺序错误。`
        );
        unitIndex += next.length;
        const speech = next.filter((unit) => unit.dialogue);
        const firstSpeech = speech[0];
        const speechIndexes = next.flatMap((unit, index) =>
          unit.dialogue ? [index] : []
        );
        check(
          speechIndexes.length === 0 ||
            speechIndexes.at(-1)! - speechIndexes[0]! + 1 ===
              speechIndexes.length,
          `${shotId} 包含不连续的对白，请拆镜或分配独立反应镜。`
        );
        const dialogue = speech.map((unit) => unit.dialogue).join("");
        const action = next.filter((unit) => unit.action);
        const direction = {
          ...draft.direction,
          characters: draft.direction.characters.map((entry) => ({
            ...entry,
            name: actors.length
              ? canonical(entry.name)
              : resolveShotAssetName(entry.name, characters),
          })),
          ...(draft.direction.acting && {
            acting: draft.direction.acting.map((item) => ({
              ...item,
              name: canonical(item.name),
            })),
          }),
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
            visible.includes(canonical(person(firstSpeech.speaker))),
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
        const delivery = timedSpeechDelivery(
          speaker,
          dialogue,
          visible,
          actors
        );
        let dialogueLines: TimedShot["dialogueLines"] = undefined;
        // 没有人物档案的旧离线稿保留兼容字段，待导入角色档案后再生成逐句契约。
        if (speech.length && actors.length) {
          check(
            !draft.dialogueLines ||
              draft.dialogueLines.length === speech.length,
            `${shotId} 逐句对白数量与原文不一致，不能合并成单一说话人。`
          );
          let lineCursor = 0;
          dialogueLines = speech.map((unit, lineIndex) => {
            const provided = draft.dialogueLines?.[lineIndex];
            if (provided) {
              check(
                provided.text === unit.dialogue &&
                  provided.sourceLine === unit.sourceLine,
                `${shotId} 第 ${lineIndex + 1} 句对白与原文不一致。`
              );
            }
            const label = provided?.originalLabel ?? unit.speaker ?? "未署名";
            const identity = resolveIdentity(label, actors);
            const lineDelivery =
              provided?.delivery ??
              timedSpeechDelivery(label, unit.dialogue, visible, actors);
            const startMs = provided?.startMs ?? lineCursor;
            const endMs =
              provided?.endMs ??
              startMs + directorSpeechMs(unit, direction.speechRate);
            lineCursor = endMs;
            return {
              id: provided?.id ?? `${shotId}:L${lineIndex + 1}`,
              sourceLine: unit.sourceLine!,
              originalLabel: label,
              text: unit.dialogue!,
              speakerId: identity?.id ?? provided?.speakerId,
              delivery: lineDelivery === "silent" ? "offscreen" : lineDelivery,
              lipSync: provided?.lipSync ?? lineDelivery === "onscreen",
              listenerIds:
                provided?.listenerIds ??
                actors
                  .filter(
                    (actor) =>
                      visible.includes(actor.name) && actor.id !== identity?.id
                  )
                  .map((actor) => actor.id),
              ...(provided?.voiceRefId !== undefined && {
                voiceRefId: provided.voiceRefId,
              }),
              startMs,
              endMs,
            };
          });
        }
        const identities = shotIdentities(actors, visible, speaker);
        if (dialogueLines?.length) {
          const lineIds = new Set(
            dialogueLines.flatMap((line) =>
              line.speakerId
                ? [line.speakerId, ...line.listenerIds]
                : line.listenerIds
            )
          );
          const dialogueCast = actors.filter((actor) => lineIds.has(actor.id));
          if (dialogueCast.length) identities.castIdentities = dialogueCast;
        }
        direction.beat ??= suggestTimedBeat(
          [
            direction.intent,
            ...action.map((unit) => unit.action),
            dialogue,
          ].join(" "),
          direction.role === "reaction"
        );
        direction.cutReason ??= direction.intent;
        direction.audio ??= {
          delivery,
          ambient: "沿用现场底声",
          sfx: draft.sound.trim() ? "按原声音说明" : "无",
          music: "无",
        };
        if (
          speechMs &&
          direction.audio.speechStartMs === undefined &&
          direction.audio.speechEndMs === undefined
        ) {
          direction.audio = {
            ...direction.audio,
            speechStartMs: 0,
            speechEndMs: speechMs,
          };
        }
        assertTimedCues(
          {
            id: shotId,
            dialogue,
            // 旧稿没有人物档案时先保留逐句草稿，让后续连戏审核返回
            // PENDING。不能在导演保存阶段把整镜变成不可读的 409。
            dialogueLines: dialogueLines?.every(
              (line) =>
                Boolean(line.speakerId) &&
                Boolean(resolveIdentity(line.originalLabel, actors))
            )
              ? dialogueLines
              : undefined,
            speaker,
            measuredSpeechMs: measured,
            ...identities,
          },
          direction,
          draft.durationMs,
          speechMs
        );
        if (direction.role === "reaction" && speaker) {
          check(
            visible.some((name) => name !== canonical(person(speaker))),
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
        const changes = draft.changes;
        if (changes && context) {
          // 只合并本镜明确改变的项。旧稿未登记的空间和持物状态不自动补全。
          const patch = bindDirectionState(
            {
              ...state,
              ...changes,
              characters: changes.characters ?? [],
              props: changes.props ?? [],
            },
            location,
            context
          );
          state = applyChanges(
            state,
            { ...changes, characters: patch.characters, props: patch.props },
            action.length > 0,
            shotId
          );
        } else {
          state = applyChanges(state, changes, action.length > 0, shotId);
        }
        if (!settings.lighting)
          check(state.light === prior.light, `${shotId} 已关闭变光。`);
        const sourceLine = firstSpeech?.sourceLine ?? action[0]?.sourceLine;
        const actionTexts = action.map((unit) => unit.action).join("\n");
        lastShot = {
          id: shotId,
          ...shotIdentities(actors, visible, speaker, prior, state),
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
                dialogueLines,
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
        id,
        startMs,
        endMs: cursor,
        shots,
        hook: segment.hook,
        function: segment.function,
        blocking: segment.blocking,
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
    previous = { scene: scene.id, location, state };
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
