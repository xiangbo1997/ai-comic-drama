/**
 * Golden input for episode 1, scene 1-1.
 *
 * The fixture keeps the three dialogue layers separate so a compiler test can
 * prove that the Muse text is an exact projection of the screenplay and the
 * director revision. It is intentionally independent from the database.
 */

const cast = {
  wxl: {
    characterId: "character-wxl",
    name: "王秀兰",
    costumeId: "costume-wxl-01",
  },
  wjg: {
    characterId: "character-wjg",
    name: "王建国",
    costumeId: "costume-wjg-01",
  },
  sl: { characterId: "character-sl", name: "孙丽", costumeId: "costume-sl-01" },
  lgg: {
    characterId: "character-lgg",
    name: "刘桂芬",
    costumeId: "costume-lgg-01",
  },
} as const;

const locationId = "location-hospital-ward-01";
const continuityGroupId = "E01-HOSPITAL-1";

const characterAssets = [
  ["character-wxl", "identity", "media-wxl-identity", "王秀兰身份参考"],
  ["character-wxl", "costume", "media-wxl-costume-01", "王秀兰固定服装"],
  ["character-wjg", "identity", "media-wjg-identity", "王建国身份参考"],
  ["character-wjg", "costume", "media-wjg-costume-01", "王建国固定服装"],
  ["character-sl", "identity", "media-sl-identity", "孙丽身份参考"],
  ["character-sl", "costume", "media-sl-costume-01", "孙丽固定服装"],
  ["character-lgg", "identity", "media-lgg-identity", "刘桂芬身份参考"],
  ["character-lgg", "costume", "media-lgg-costume-01", "刘桂芬固定服装"],
] as const;

const episodeFixture = {
  source: {
    cardId: "card-episode-01-1-1",
    episodeId: "episode-01",
    sceneId: "1-1",
    revisionId: "director-revision-20261226",
    sourceHash: "a".repeat(64),
  },
  environment: {
    location: "县城医院普通病房",
    time: "日",
    weather: "晴天窗光",
    atmosphere: "安静、压抑的病房现场",
    keyLight: "左侧窗光，顶灯补光",
    ambientSound: "病房低微环境声",
  },
  assets: [
    ...characterAssets.map(([assetId, purpose, mediaId, name], index) => ({
      id: `${assetId}-${purpose}-${index + 1}`,
      assetId,
      purpose,
      kind: "character" as const,
      mediaId,
      contentHash: `${"b".repeat(64)}`,
      name,
      available: true,
      requirement: "required" as const,
    })),
    {
      id: "location-hospital-ward-01",
      assetId: locationId,
      purpose: "space" as const,
      kind: "location" as const,
      mediaId: "media-hospital-ward-01",
      contentHash: "c".repeat(64),
      name: "医院病房空间参考",
      available: true,
      requirement: "required" as const,
    },
    {
      id: "prop-bill-01",
      assetId: "E01.P01",
      purpose: "prop" as const,
      kind: "prop" as const,
      mediaId: "media-bill-01",
      contentHash: "d".repeat(64),
      name: "住院缴费通知单",
      available: true,
      requirement: "required" as const,
    },
    {
      id: "prop-phone-01",
      assetId: "E01.P02",
      purpose: "prop" as const,
      kind: "prop" as const,
      mediaId: "media-phone-01",
      contentHash: "e".repeat(64),
      name: "王建国的深色智能手机",
      available: true,
      requirement: "required" as const,
    },
    {
      id: "prop-cup-01",
      assetId: "prop-cup-01",
      purpose: "prop" as const,
      kind: "prop" as const,
      mediaId: undefined,
      contentHash: undefined,
      name: "普通水杯",
      available: false,
      requirement: "text_only" as const,
    },
  ],
  channel: {
    minSeconds: 1,
    maxSeconds: 10,
  },
  shots: [
    {
      shotId: "1-1/S1",
      directorDurationMs: 4150,
      stateBefore: state(
        [
          person("wxl", "床沿", "left", "王建国", "王建国"),
          person("wjg", "床旁", "right", "王秀兰", "缴费单"),
          person("sl", "建国身旁", "right", "王建国", "王秀兰"),
          person("lgg", "病床上", "left", "病房", "病房"),
        ],
        [
          prop("E01.P01", "住院缴费通知单", "王秀兰", "right", "身前", "持单"),
          prop("E01.P02", "深色智能手机", "王建国", null, "腰前", "持机"),
        ]
      ),
      stateAfter: endState(
        [
          person("wxl", "床沿", "left", "王建国", "王建国"),
          person("wjg", "床旁", "right", "王秀兰", "缴费单"),
          person("sl", "建国身旁", "right", "王建国", "王秀兰"),
          person("lgg", "病床上", "left", "病房", "病房"),
        ],
        [
          prop(
            "E01.P01",
            "住院缴费通知单",
            "王秀兰",
            "right",
            "兄妹之间",
            "递出未交"
          ),
          prop("E01.P02", "深色智能手机", "王建国", null, "腰前", "持机"),
        ]
      ),
      actions: [
        {
          id: "1-1/S1/action-1",
          actorId: "character-wxl",
          propInstanceId: "E01.P01",
          text: "王秀兰指向三万元并把缴费单递向王建国",
          durationMs: 3900,
        },
      ],
      dialogue: [
        line(
          1,
          "王秀兰",
          "character-wxl",
          "哥，妈手术费三万，你去交吧。",
          "onscreen",
          0,
          3285
        ),
      ],
      scriptDialogue: [
        line(
          1,
          "王秀兰",
          "character-wxl",
          "哥，妈手术费三万，你去交吧。",
          "onscreen",
          0,
          3285
        ),
      ],
      directorDialogue: [
        line(
          1,
          "王秀兰",
          "character-wxl",
          "哥，妈手术费三万，你去交吧。",
          "onscreen",
          0,
          3285
        ),
      ],
      camera: camera(
        "四人中景转双人中近景",
        "床尾偏过道一侧，胸口齐高",
        "A",
        "四人同框，王秀兰左、王建国和孙丽右、刘桂芬左后景",
        "沿缴费单方向缓慢前推",
        "缴费单和王秀兰"
      ),
      sound: {
        ambient: "病房低微环境声",
        sfx: "纸张轻响，衣袖摩擦声",
        music: "无",
      },
    },
    {
      shotId: "1-1/S2",
      directorDurationMs: 1550,
      stateBefore: state(
        [
          person("wjg", "床旁", "right", "王秀兰", "缴费单"),
          person("wxl", "床沿", "left", "王建国", "王建国"),
        ],
        [
          prop(
            "E01.P01",
            "住院缴费通知单",
            "王秀兰",
            "right",
            "兄妹之间",
            "递出未交"
          ),
          prop("E01.P02", "深色智能手机", "王建国", null, "腰前", "持机"),
        ]
      ),
      stateAfter: endState(
        [
          person("wjg", "床旁", "right", "缴费单", "缴费单"),
          person("wxl", "床沿", "left", "王建国", "王建国"),
        ],
        [
          prop(
            "E01.P01",
            "住院缴费通知单",
            "王秀兰",
            "right",
            "兄妹之间",
            "递出未交"
          ),
          prop("E01.P02", "深色智能手机", "王建国", null, "腰前", "持机"),
        ]
      ),
      actions: [
        {
          id: "1-1/S2/action-1",
          actorId: "character-wjg",
          propInstanceId: "E01.P02",
          text: "王建国低头看清缴费单金额，手不伸向单据",
          durationMs: 1200,
        },
      ],
      dialogue: [],
      camera: camera(
        "近景",
        "王秀兰右肩后方，正侧面",
        "A",
        "金额在前景，王建国眼睛和手机同框",
        "固定机位，焦点由金额移到王建国眼睛",
        "王建国视线和缴费单"
      ),
      sound: {
        ambient: "病房低微环境声",
        sfx: "纸张细微颤响，走廊远处脚步声",
        music: "无",
      },
    },
    {
      shotId: "1-1/S3",
      directorDurationMs: 1500,
      stateBefore: state(
        [
          person("sl", "建国身旁", "right", "王秀兰", "缴费单"),
          person("wxl", "床沿", "left", "孙丽", "缴费单"),
        ],
        [
          prop(
            "E01.P01",
            "住院缴费通知单",
            "王秀兰",
            "right",
            "兄妹之间",
            "递出未交"
          ),
        ]
      ),
      stateAfter: endState(
        [
          person("sl", "建国身旁", "right", "王秀兰", "缴费单"),
          person("wxl", "床沿", "left", "孙丽", "胸前"),
        ],
        [
          prop(
            "E01.P01",
            "住院缴费通知单",
            "王秀兰",
            "right",
            "秀兰胸前",
            "退回"
          ),
        ]
      ),
      actions: [
        {
          id: "1-1/S3/action-1",
          actorId: "character-sl",
          propInstanceId: "E01.P01",
          text: "孙丽抵住缴费单上沿并推回王秀兰胸前",
          durationMs: 1350,
        },
      ],
      dialogue: [],
      camera: camera(
        "手部及胸前近景",
        "床尾一侧，胸前齐高",
        "A",
        "孙丽手和纸张上沿在画面右侧，王秀兰右手和左手在左侧",
        "固定侧拍，完整保留纸张回退路径",
        "纸张受力处和两只手"
      ),
      sound: {
        ambient: "病房低微环境声",
        sfx: "纸张受力声，袖口摩擦声",
        music: "无",
      },
    },
    {
      shotId: "1-1/S4",
      directorDurationMs: 4777,
      requestedGenerationDurationMs: 5800,
      stateBefore: state(
        [
          person("sl", "建国身旁", "right", "王秀兰", "王秀兰"),
          person("wjg", "床旁", "right", "王秀兰", "手机"),
          person("wxl", "床沿", "left", "孙丽", "缴费单"),
        ],
        [
          prop(
            "E01.P01",
            "住院缴费通知单",
            "王秀兰",
            "right",
            "秀兰胸前",
            "退回"
          ),
          prop("E01.P02", "深色智能手机", "王建国", null, "腰前", "持机"),
        ]
      ),
      stateAfter: endState(
        [
          person("sl", "建国身旁", "right", "王秀兰", "王秀兰"),
          person("wjg", "床旁", "right", "王秀兰", "手机"),
          person("wxl", "床沿", "left", "孙丽", "缴费单"),
        ],
        [
          prop(
            "E01.P01",
            "住院缴费通知单",
            "王秀兰",
            "right",
            "秀兰胸前",
            "退回"
          ),
          prop("E01.P02", "深色智能手机", "王建国", null, "腰前", "持机"),
        ]
      ),
      actions: [],
      dialogue: [
        line(
          4,
          "孙丽",
          "character-sl",
          "我们攒的钱得提前还房贷。妈跟你住，你先垫。",
          "onscreen",
          0,
          4577
        ),
      ],
      scriptDialogue: [
        line(
          4,
          "孙丽",
          "character-sl",
          "我们攒的钱得提前还房贷。妈跟你住，你先垫。",
          "onscreen",
          0,
          4577
        ),
      ],
      directorDialogue: [
        line(
          4,
          "孙丽",
          "character-sl",
          "我们攒的钱得提前还房贷。妈跟你住，你先垫。",
          "onscreen",
          0,
          4577
        ),
      ],
      camera: camera(
        "双人中近景",
        "床尾一侧，人物胸口齐高",
        "A",
        "孙丽在右侧主体，王建国同框，王秀兰左前景虚焦",
        "固定机位",
        "孙丽面部和视线"
      ),
      sound: { ambient: "病房低微环境声", sfx: "无", music: "无" },
    },
    ...simpleSilentShots(),
  ],
} as const;

function person(
  key: keyof typeof cast,
  anchor: string,
  screenSide: "left" | "right" | "center",
  facing: string,
  gaze: string
) {
  const actor = cast[key];
  return {
    id: actor.characterId,
    name: actor.name,
    costumeId: actor.costumeId,
    anchorId: anchor,
    position: anchor,
    screen: screenSide,
    facing,
    gaze,
    pose: "站立",
  };
}

function prop(
  instanceId: string,
  name: string,
  holder: string,
  hand: "left" | "right" | null,
  position: string,
  stateValue: string
) {
  return { instanceId, name, holder, hand, position, state: stateValue };
}

function state(characters: unknown[], props: unknown[]) {
  return {
    kind: "director_expected" as const,
    boundary: "start" as const,
    state: {
      locationId,
      continuityGroupId,
      background: "县城医院普通病房",
      light: "病房日光",
      characters,
      props,
    },
  };
}

function endState(characters: unknown[], props: unknown[]) {
  return {
    kind: "director_expected" as const,
    boundary: "end" as const,
    state: {
      locationId,
      continuityGroupId,
      background: "县城医院普通病房",
      light: "病房日光",
      characters,
      props,
    },
  };
}

function line(
  sourceLine: number,
  speaker: string,
  speakerId: string,
  text: string,
  delivery: "onscreen" | "offscreen" | "narration",
  startMs: number,
  endMs: number
) {
  return {
    id: `${speakerId}-line-${sourceLine}`,
    sourceLine,
    speakerId,
    speakerName: speaker,
    text,
    delivery,
    lipSync: delivery === "onscreen",
    startMs,
    endMs,
  };
}

function camera(
  size: string,
  position: string,
  axis: "A" | "B" | "neutral",
  composition: string,
  movement: string,
  subject: string
) {
  return { size, position, composition, movement, subject };
}

function simpleSilentShots() {
  const data = [
    ["1-1/S5", 1400, "王秀兰收回缴费单，仍看向王建国。"],
    ["1-1/S6", 2800, "王建国避开视线，把手机放入衣兜。"],
    ["1-1/S7", 4200, "刘桂芬先拉衣角，再握住王秀兰左手。"],
    ["1-1/S8", 2650, "王秀兰看被握住的左手，再看缴费单。"],
    ["1-1/S9", 2882, "王秀兰抬眼看向母亲，准备发问。"],
  ] as const;
  let start = 11977;
  return data.map(([shotId, duration, action], index) => {
    const end = start + duration;
    const chars =
      index === 1
        ? [
            person("wjg", "床旁", "right", "王秀兰", "前方"),
            person("wxl", "床沿", "left", "王建国", "王建国"),
          ]
        : index === 2 || index === 4
          ? [
              person("wxl", "床沿", "left", "王建国", "王建国"),
              person("lgg", "病床上", "right", "王秀兰", "王秀兰"),
            ]
          : [person("wxl", "床沿", "left", "王建国", "王建国")];
    const props = [
      prop("E01.P01", "住院缴费通知单", "王秀兰", "right", "胸前", "持单"),
    ];
    const result = {
      shotId,
      directorDurationMs: duration,
      stateBefore: state(chars, props),
      stateAfter: endState(chars, props),
      actions: [
        {
          id: `${shotId}/action-1`,
          actorId: index === 1 ? "character-wjg" : "character-wxl",
          propInstanceId: "E01.P01",
          text: action,
          durationMs: Math.max(1, duration - 250),
        },
      ],
      dialogue: [],
      camera: camera(
        index === 4 ? "中近景" : "近景",
        "床尾一侧",
        "A",
        "人物与缴费单保持原有左右关系",
        "固定主体",
        "人物和缴费单"
      ),
      sound: {
        ambient: "病房低微环境声",
        sfx: "自然衣物与纸张声",
        music: "无",
      },
    };
    start = end;
    return result;
  });
}

export const museV2Episode11Fixture = {
  ...episodeFixture,
  shots: episodeFixture.shots.map((shot) => ({
    ...shot,
    visible: (shot.stateBefore.state.characters as Array<{ id: string }>).map(
      (person) => person.id
    ),
  })),
} as const;

export const expectedEpisode11ShotIds = museV2Episode11Fixture.shots.map(
  (shot) => shot.shotId
);
