import { describe, expect, it } from "vitest";
import type { VideoBoardCard } from "@/lib/video-board";
import type { TimedDirectionState } from "@/lib/timed-storyboard-direction";
import { directorShotPackets } from "@/lib/director-shot-packet";

function card(index = 1): VideoBoardCard {
  const state: TimedDirectionState = {
    locationId: "ward",
    continuityGroupId: "morning",
    light: "左窗日光",
    background: "病床",
    characters: [
      {
        characterId: "sun",
        name: "孙丽",
        anchorId: "bed",
        position: "床左后侧",
        screenSide: "left",
        facing: "右",
        pose: "站立",
        gaze: "王秀兰",
        leftHand: [],
        rightHand: [],
      },
    ],
    props: [],
  };
  return {
    id: "card-" + index,
    title: "第1集",
    prompt: "整集导演说明不得写入交接镜头。",
    duration: 6,
    aspectRatio: "9:16",
    sourceSceneIds: [],
    shotSources: [
      {
        episodeId: "1",
        sceneId: "1-1",
        segmentId: "1-1/G" + index,
        shotId: "1-1/S" + index,
        revisionId: "script-10",
        startMs: (index - 1) * 4777,
        endMs: index * 4777,
      },
    ],
    references: [
      {
        id: "one",
        type: "image",
        kind: "character",
        alias: "@孙丽",
        name: "孙丽",
        assetId: "sun",
        mediaId: "sun-photo",
      },
      {
        id: "two",
        type: "image",
        kind: "location",
        alias: "@病房",
        name: "病房",
        assetId: "ward",
        mediaId: "ward-photo",
      },
      {
        id: "three",
        type: "image",
        kind: "character",
        alias: "@王秀兰",
        name: "王秀兰",
        assetId: "wang",
        mediaId: "wang-photo",
      },
      {
        id: "voice",
        type: "voice",
        kind: "character",
        alias: "@声线",
        name: "孙丽",
        voiceId: "sun-voice",
        assetId: "sun",
      },
    ],
    direction: {
      shots: [
        {
          size: "中近景",
          position: "床尾",
          axis: "A",
          movement: "固定",
          seconds: 4.777,
          lens: "50 mm",
          composition: "左侧半身",
          stateBefore: state,
          stateAfter: structuredClone(state),
          referenceIds: ["two", "one"],
          continuityPlan: {
            version: 1,
            cast: [
              { id: "sun", name: "孙丽", aliases: ["嫂子"] },
              { id: "wang", name: "王秀兰", aliases: [] },
            ],
            visible: ["孙丽"],
            props: [],
            locationId: "ward",
            continuityGroupId: "morning",
            sourceLine: 9,
            speaker: "嫂子",
            speakerId: "sun",
            dialogue: "我们攒的钱得提前还房贷。妈跟你住，你先垫。",
          },
          cues: {
            audio: {
              delivery: "onscreen",
              speechStartMs: 0,
              speechEndMs: 4577,
              ambient: "室内",
              sfx: "无",
              music: "无",
            },
          },
        },
      ],
    },
  };
}

describe("导演逐镜交接稿", () => {
  it("仅继承有依据的相邻镜，时码缺口和重复原镜不能形成循环", () => {
    const a = card(),
      b = card(2),
      repeated = card(3);
    repeated.shotSources![0].shotId = "1-1/S1";
    const [first, second, last] = directorShotPackets([a, b, repeated]).shots;
    expect(first.next_shot_dependency).toEqual(second.previous_shot_dependency);
    expect(last.previous_shot_dependency).toEqual([]);
    expect(last.generation_risk.checks).toContainEqual(
      expect.objectContaining({ status: "FAIL", field: "source" })
    );
    b.shotSources![0].startMs++;
    expect(
      directorShotPackets([a, b]).shots[1].previous_shot_dependency
    ).toEqual([]);
  });

  it("声音引用需与说话者匹配，旧稿不能据卡片长度推断发声窗口", () => {
    const input = card();
    const shot = input.direction!.shots[0];
    const plan = shot.continuityPlan!;
    plan.dialogueLines = [
      {
        id: "line",
        sourceLine: 9,
        originalLabel: "嫂子",
        speakerId: "sun",
        text: "以前是以前。",
        delivery: "onscreen",
        listenerIds: [],
        lipSync: true,
        startMs: 0,
        endMs: 4900,
        voiceRefId: "sun-voice",
      },
    ];
    delete shot.seconds;
    input.references[3].assetId = "wang";
    const [out] = directorShotPackets([input]).shots;
    expect(out.generation_risk.checks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ field: "voice_ref_id", status: "FAIL" }),
        expect.objectContaining({ field: "dialogue", status: "FAIL" }),
      ])
    );
    expect(out.duration).toBe(4777);
    expect(out.dialogue[0].voice_ref_id).toBe("sun-voice");
  });
  it("原镜时长、原署名、实际素材和声画窗口以 19 键独立导出", () => {
    const input = card(4);
    const original = structuredClone(input);
    const { schema_version, shots } = directorShotPackets([input]);
    expect(schema_version).toBe(1);
    expect(shots).toHaveLength(1);
    const [shot] = shots;
    expect(Object.keys(JSON.parse(JSON.stringify(shot))).sort()).toEqual(
      [
        "episode_id",
        "scene_id",
        "shot_id",
        "character_ids",
        "location_id",
        "prop_ids",
        "reference_image_ids",
        "duration",
        "shot_type",
        "camera_position",
        "initial_state",
        "action_sequence",
        "dialogue",
        "speaker_id",
        "audio_mode",
        "ending_state",
        "previous_shot_dependency",
        "next_shot_dependency",
        "generation_risk",
      ].sort()
    );
    expect(shot).toMatchObject({
      shot_id: "1-1/S4",
      scene_id: "1-1",
      episode_id: "1",
      duration: 4777,
      shot_type: "中近景",
      location_id: "ward",
      character_ids: ["sun"],
      reference_image_ids: ["ward-photo", "sun-photo"],
      camera_position: { side: "A", direction: "床尾", movement: "固定" },
      initial_state: {
        kind: "director_expected",
        boundary: "start",
        state: {
          characters: [{ character_id: "sun", left_hand: [], right_hand: [] }],
        },
      },
      ending_state: { kind: "director_expected", boundary: "end" },
      audio_mode: "native",
      speaker_id: "sun",
      dialogue: [
        {
          source_line: 9,
          original_label: "嫂子",
          text: input.direction!.shots[0].continuityPlan!.dialogue,
          speaker_id: "sun",
          delivery: "onscreen",
          lip_sync: true,
          span: { start_ms: 0, end_ms: 4577 },
        },
      ],
      generation_risk: {
        people: 1,
        speakers: 1,
        post_dub: false,
        post_text: false,
      },
    });
    expect(JSON.stringify(shot)).not.toContain("整集导演说明");
    expect(input).toEqual(original);
  });

  it("逐句记录优先，画外发言人不要求对口型，多人不合成单一发言人", () => {
    const input = card();
    const shot = input.direction!.shots[0];
    Object.assign(shot.continuityPlan!, {
      audioMode: "post_dub",
      postText: ["30000元"],
      dialogueLines: [
        {
          id: "first",
          sourceLine: 9,
          originalLabel: "嫂子",
          speakerId: "sun",
          text: "以前是以前。",
          delivery: "onscreen",
          listenerIds: [],
          lipSync: true,
          startMs: 0,
          endMs: 1500,
          voiceRefId: "sun-voice",
        },
        {
          id: "second",
          sourceLine: 10,
          originalLabel: "王秀兰",
          speakerId: "wang",
          text: "那今天能交多少？",
          delivery: "offscreen",
          listenerIds: ["sun"],
          lipSync: false,
          startMs: 2000,
          endMs: 4400,
        },
      ],
    });
    const [out] = directorShotPackets([input]).shots;
    expect(out).toMatchObject({
      speaker_id: null,
      character_ids: ["sun", "wang"],
      audio_mode: "post_dub",
      dialogue: [
        { line_id: "first", text: "以前是以前。", voice_ref_id: "sun-voice" },
        {
          line_id: "second",
          speaker_id: "wang",
          delivery: "offscreen",
          lip_sync: false,
          listener_ids: ["sun"],
          span: { start_ms: 2000, end_ms: 4400 },
        },
      ],
      generation_risk: {
        speakers: 2,
        separate: true,
        post_dub: true,
        post_text: true,
      },
    });
  });

  it("同版跨卡双向衔接，时间重置、不同剧集和错误前驱不串联", () => {
    const a = card(),
      b = card(2),
      c = card(3);
    b.predecessorCardId = a.id;
    b.direction!.shots[0].continuityPlan!.previousShotId = "1-1/S1";
    const next = c.direction!.shots[0];
    next.stateBefore!.resetReason = "同日稍后";
    next.stateBefore!.continuityGroupId = "later";
    const [first, second, third] = directorShotPackets([a, b, c]).shots;
    expect(first.next_shot_dependency).toMatchObject([
      { from: "1-1/S1", to: "1-1/S2", tail_required: true },
    ]);
    expect(first.next_shot_dependency).toEqual(second.previous_shot_dependency);
    expect(second.next_shot_dependency).toEqual([]);
    expect(third.previous_shot_dependency).toEqual([]);
    b.shotSources![0].episodeId = "2";
    expect(
      directorShotPackets([a, b]).shots[1].previous_shot_dependency
    ).toEqual([]);
    b.shotSources![0].episodeId = "1";
    b.direction!.shots[0].continuityPlan!.previousShotId = "lost";
    expect(
      directorShotPackets([a, b]).shots[1].previous_shot_dependency
    ).toEqual([]);
  });

  it("同一实物的共持、对白静默、动作和画外状态随镜保存", () => {
    const input = card();
    const shot = input.direction!.shots[0];
    const plan = shot.continuityPlan!;
    delete plan.dialogue;
    delete plan.speakerId;
    delete plan.speaker;
    shot.cues = {
      audio: { delivery: "silent", ambient: "室内", sfx: "纸声", music: "无" },
    };
    plan.action = "孙丽松开纸角。";
    plan.props = ["缴费单"];
    shot.stateBefore!.characters[0].leftHand = ["bill"];
    shot.stateBefore!.props = [
      {
        name: "缴费单",
        instanceId: "bill",
        holder: null,
        holders: [
          { name: "嫂子", hand: "left" },
          { name: "王秀兰", hand: "right" },
        ],
        position: "两人之间",
        state: "展开",
      },
    ];
    shot.stateAfter!.props = [
      {
        name: "缴费单",
        instanceId: "bill",
        holder: "王秀兰",
        hand: "right",
        position: "两人之间",
        state: "展开",
      },
    ];
    const outside = {
      ...shot.stateAfter!,
      characters: [],
      props: [
        {
          name: "水杯",
          instanceId: "cup",
          holder: null,
          hand: "none",
          position: "床头",
          state: "放置",
        },
      ],
    };
    Object.assign(plan, { offscreenBefore: outside, offscreenAfter: outside });
    const [out] = directorShotPackets([input]).shots;
    expect(out.prop_ids).toEqual(["bill", "cup"]);
    expect(out.initial_state?.state.props[0]).toMatchObject({
      instance_id: "bill",
      phase: "shared",
      holders: [
        { character_id: "sun", hand: "left" },
        { character_id: "wang", hand: "right" },
      ],
    });
    expect(out.ending_state?.state.props[0]).toMatchObject({
      phase: "held",
      holders: [{ character_id: "wang", hand: "right" }],
    });
    expect(out.action_sequence[0].action).toBe(plan.action);
    expect(out.dialogue).toEqual([]);
    expect(out.speaker_id).toBeNull();
  });

  it("缺证旧稿保留原镜和原话，不借用卡片时长、图片槽、声音或伪造首尾", () => {
    const input = card();
    const shot = input.direction!.shots[0];
    delete shot.stateBefore;
    delete shot.stateAfter;
    delete shot.continuityPlan!.speakerId;
    delete shot.continuityPlan!.sourceLine;
    delete shot.cues;
    shot.referenceIds = ["voice", "absent"];
    const [out] = directorShotPackets([input]).shots;
    expect(out.dialogue[0]).toMatchObject({
      source_line: null,
      text: shot.continuityPlan!.dialogue,
      span: null,
    });
    expect(out.initial_state).toBeNull();
    expect(out.ending_state).toBeNull();
    expect(out.reference_image_ids).toEqual([]);
    expect(out.generation_risk.checks).toContainEqual(
      expect.objectContaining({
        status: "PENDING",
        field: "reference_image_ids",
      })
    );
    delete input.direction;
    const [legacy] = directorShotPackets([input]).shots;
    expect(legacy.shot_id).toBe("1-1/S1");
    expect(legacy.generation_risk.checks).toContainEqual(
      expect.objectContaining({ status: "PENDING" })
    );
    delete input.shotSources;
    input.direction = { shots: [{}] };
    expect(directorShotPackets([input]).shots[0]).toMatchObject({
      shot_id: null,
      duration: null,
    });
  });

  it("来源版本冲突、镜长被压缩和人物错绑均不可通过", () => {
    const a = card(),
      b = card(2);
    b.shotSources![0].revisionId = "other";
    b.direction!.shots[0].seconds = 1;
    b.references[0].assetId = "wang";
    const [first, second] = directorShotPackets([a, b]).shots;
    expect(first.next_shot_dependency).toEqual([]);
    expect(second.duration).toBe(4777);
    expect(second.reference_image_ids).not.toContain("sun-photo");
    expect(second.generation_risk.checks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ field: "duration", status: "FAIL" }),
        expect.objectContaining({ field: "reference", status: "FAIL" }),
        expect.objectContaining({ field: "edge", status: "FAIL" }),
      ])
    );
  });
});
