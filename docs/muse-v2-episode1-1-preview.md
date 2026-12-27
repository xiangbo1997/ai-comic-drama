# Muse V2 第一集 1-1 九镜预览

> 这是只读预览，不授权真实 Muse 生成。本文件由 `muse-v2-compiler` 从 Golden 输入生成。

- 编译器版本：video-board-muse-v2
- 任务数：9
- 正式生成资格：PASS
- 提交授权：NO
- 缺失素材：普通水杯（recommended）

## 时间轴

| shot_id |       导演时间 |  Muse 生成时间 |       后期时间 |
| ------- | -------------: | -------------: | -------------: |
| 1-1/S1  |      0–4150 ms |      0–4150 ms |      0–4150 ms |
| 1-1/S2  |   4150–5700 ms |   4150–5700 ms |   4150–5700 ms |
| 1-1/S3  |   5700–7200 ms |   5700–7200 ms |   5700–7200 ms |
| 1-1/S4  |  7200–11977 ms |  7200–13000 ms |  7200–11977 ms |
| 1-1/S5  | 11977–13377 ms | 13000–14400 ms | 11977–13377 ms |
| 1-1/S6  | 13377–16177 ms | 14400–17200 ms | 13377–16177 ms |
| 1-1/S7  | 16177–20377 ms | 17200–21400 ms | 16177–20377 ms |
| 1-1/S8  | 20377–23027 ms | 21400–24050 ms | 20377–23027 ms |
| 1-1/S9  | 23027–25909 ms | 24050–26932 ms | 23027–25909 ms |

## 1-1/S1

### A. 原始导演分镜

```json
{
  "shotId": "1-1/S1",
  "directorDurationMs": 4150,
  "stateBefore": {
    "kind": "director_expected",
    "boundary": "start",
    "state": {
      "locationId": "location-hospital-ward-01",
      "continuityGroupId": "E01-HOSPITAL-1",
      "background": "县城医院普通病房",
      "light": "病房日光",
      "characters": [
        {
          "id": "character-wxl",
          "name": "王秀兰",
          "costumeId": "costume-wxl-01",
          "anchorId": "床沿",
          "position": "床沿",
          "screen": "left",
          "facing": "王建国",
          "gaze": "王建国",
          "pose": "站立"
        },
        {
          "id": "character-wjg",
          "name": "王建国",
          "costumeId": "costume-wjg-01",
          "anchorId": "床旁",
          "position": "床旁",
          "screen": "right",
          "facing": "王秀兰",
          "gaze": "缴费单",
          "pose": "站立"
        },
        {
          "id": "character-sl",
          "name": "孙丽",
          "costumeId": "costume-sl-01",
          "anchorId": "建国身旁",
          "position": "建国身旁",
          "screen": "right",
          "facing": "王建国",
          "gaze": "王秀兰",
          "pose": "站立"
        },
        {
          "id": "character-lgg",
          "name": "刘桂芬",
          "costumeId": "costume-lgg-01",
          "anchorId": "病床上",
          "position": "病床上",
          "screen": "left",
          "facing": "病房",
          "gaze": "病房",
          "pose": "站立"
        }
      ],
      "props": [
        {
          "instanceId": "E01.P01",
          "name": "住院缴费通知单",
          "holder": "王秀兰",
          "hand": "right",
          "position": "身前",
          "state": "持单"
        },
        {
          "instanceId": "E01.P02",
          "name": "深色智能手机",
          "holder": "王建国",
          "hand": null,
          "position": "腰前",
          "state": "持机"
        }
      ]
    }
  },
  "stateAfter": {
    "kind": "director_expected",
    "boundary": "end",
    "state": {
      "locationId": "location-hospital-ward-01",
      "continuityGroupId": "E01-HOSPITAL-1",
      "background": "县城医院普通病房",
      "light": "病房日光",
      "characters": [
        {
          "id": "character-wxl",
          "name": "王秀兰",
          "costumeId": "costume-wxl-01",
          "anchorId": "床沿",
          "position": "床沿",
          "screen": "left",
          "facing": "王建国",
          "gaze": "王建国",
          "pose": "站立"
        },
        {
          "id": "character-wjg",
          "name": "王建国",
          "costumeId": "costume-wjg-01",
          "anchorId": "床旁",
          "position": "床旁",
          "screen": "right",
          "facing": "王秀兰",
          "gaze": "缴费单",
          "pose": "站立"
        },
        {
          "id": "character-sl",
          "name": "孙丽",
          "costumeId": "costume-sl-01",
          "anchorId": "建国身旁",
          "position": "建国身旁",
          "screen": "right",
          "facing": "王建国",
          "gaze": "王秀兰",
          "pose": "站立"
        },
        {
          "id": "character-lgg",
          "name": "刘桂芬",
          "costumeId": "costume-lgg-01",
          "anchorId": "病床上",
          "position": "病床上",
          "screen": "left",
          "facing": "病房",
          "gaze": "病房",
          "pose": "站立"
        }
      ],
      "props": [
        {
          "instanceId": "E01.P01",
          "name": "住院缴费通知单",
          "holder": "王秀兰",
          "hand": "right",
          "position": "兄妹之间",
          "state": "递出未交"
        },
        {
          "instanceId": "E01.P02",
          "name": "深色智能手机",
          "holder": "王建国",
          "hand": null,
          "position": "腰前",
          "state": "持机"
        }
      ]
    }
  },
  "actions": [
    {
      "id": "1-1/S1/action-1",
      "actorId": "character-wxl",
      "propInstanceId": "E01.P01",
      "text": "王秀兰指向三万元并把缴费单递向王建国",
      "durationMs": 3900
    }
  ],
  "dialogue": [
    {
      "id": "character-wxl-line-1",
      "sourceLine": 1,
      "speakerId": "character-wxl",
      "speakerName": "王秀兰",
      "text": "哥，妈手术费三万，你去交吧。",
      "delivery": "onscreen",
      "lipSync": true,
      "startMs": 0,
      "endMs": 3285
    }
  ],
  "scriptDialogue": [
    {
      "id": "character-wxl-line-1",
      "sourceLine": 1,
      "speakerId": "character-wxl",
      "speakerName": "王秀兰",
      "text": "哥，妈手术费三万，你去交吧。",
      "delivery": "onscreen",
      "lipSync": true,
      "startMs": 0,
      "endMs": 3285
    }
  ],
  "directorDialogue": [
    {
      "id": "character-wxl-line-1",
      "sourceLine": 1,
      "speakerId": "character-wxl",
      "speakerName": "王秀兰",
      "text": "哥，妈手术费三万，你去交吧。",
      "delivery": "onscreen",
      "lipSync": true,
      "startMs": 0,
      "endMs": 3285
    }
  ],
  "camera": {
    "size": "四人中景转双人中近景",
    "position": "床尾偏过道一侧，胸口齐高",
    "composition": "四人同框，王秀兰左、王建国和孙丽右、刘桂芬左后景",
    "movement": "沿缴费单方向缓慢前推",
    "subject": "缴费单和王秀兰"
  },
  "sound": {
    "ambient": "病房低微环境声",
    "sfx": "纸张轻响，衣袖摩擦声",
    "music": "无"
  },
  "visible": ["character-wxl", "character-wjg", "character-sl", "character-lgg"]
}
```

### B. Muse 最终执行提示词

```text
场景与环境：县城医院普通病房，日，晴天窗光，安静、压抑的病房现场，左侧窗光，顶灯补光，病房低微环境声
人物和参考素材：王秀兰身份参考的人物身份参考图，王秀兰固定服装的当前服装参考图，王建国身份参考的人物身份参考图，王建国固定服装的当前服装参考图，孙丽身份参考的人物身份参考图，孙丽固定服装的当前服装参考图，刘桂芬身份参考的人物身份参考图，刘桂芬固定服装的当前服装参考图，医院病房空间参考的空间参考图
摄影和构图：四人中景转双人中近景，床尾偏过道一侧，胸口齐高，四人同框，王秀兰左、王建国和孙丽右、刘桂芬左后景，沿缴费单方向缓慢前推，缴费单和王秀兰
人物动作和对白：初始状态：王秀兰，画面left，床沿，视线王建国；王建国，画面right，床旁，视线缴费单；孙丽，画面right，建国身旁，视线王秀兰；刘桂芬，画面left，病床上，视线病房；住院缴费通知单，王秀兰right手持有，身前，持单；深色智能手机，王建国持有，腰前，持机；县城医院普通病房；病房日光。 动作：王秀兰指向三万元并把缴费单递向王建国。 动作结果：住院缴费通知单，王秀兰right手持有，兄妹之间，递出未交。 王秀兰画内对白，口型同步：“哥，妈手术费三万，你去交吧。”；王建国、孙丽、刘桂芬闭口
声音和镜头结束状态：保留原生音轨，病房低微环境声，纸张轻响，衣袖摩擦声，无。 镜头结束状态：王秀兰，画面left，床沿，视线王建国；王建国，画面right，床旁，视线缴费单；孙丽，画面right，建国身旁，视线王秀兰；刘桂芬，画面left，病床上，视线病房；住院缴费通知单，王秀兰right手持有，兄妹之间，递出未交；深色智能手机，王建国持有，腰前，持机；县城医院普通病房；病房日光
```

### C. 人物参考素材

- 王秀兰身份参考 · identity · asset=character-wxl · media=media-wxl-identity
- 王秀兰固定服装 · costume · asset=character-wxl · media=media-wxl-costume-01
- 王建国身份参考 · identity · asset=character-wjg · media=media-wjg-identity
- 王建国固定服装 · costume · asset=character-wjg · media=media-wjg-costume-01
- 孙丽身份参考 · identity · asset=character-sl · media=media-sl-identity
- 孙丽固定服装 · costume · asset=character-sl · media=media-sl-costume-01
- 刘桂芬身份参考 · identity · asset=character-lgg · media=media-lgg-identity
- 刘桂芬固定服装 · costume · asset=character-lgg · media=media-lgg-costume-01

### D. 场景参考素材

- 医院病房空间参考 · asset=location-hospital-ward-01 · media=media-hospital-ward-01

### E. 道具参考素材

- 无

### F. 生成模式和时长

- 模式：D
- task_id：card-episode-01-1-1:1-1/S1:task:1
- directorDuration：4150 ms
- generationDuration：4150 ms
- editDuration：4150 ms

### G. 初始状态和结束状态

#### 初始状态

```json
{
  "kind": "director_expected",
  "boundary": "start",
  "state": {
    "locationId": "location-hospital-ward-01",
    "continuityGroupId": "E01-HOSPITAL-1",
    "background": "县城医院普通病房",
    "light": "病房日光",
    "characters": [
      {
        "id": "character-wxl",
        "name": "王秀兰",
        "costumeId": "costume-wxl-01",
        "anchorId": "床沿",
        "position": "床沿",
        "screen": "left",
        "facing": "王建国",
        "gaze": "王建国",
        "pose": "站立"
      },
      {
        "id": "character-wjg",
        "name": "王建国",
        "costumeId": "costume-wjg-01",
        "anchorId": "床旁",
        "position": "床旁",
        "screen": "right",
        "facing": "王秀兰",
        "gaze": "缴费单",
        "pose": "站立"
      },
      {
        "id": "character-sl",
        "name": "孙丽",
        "costumeId": "costume-sl-01",
        "anchorId": "建国身旁",
        "position": "建国身旁",
        "screen": "right",
        "facing": "王建国",
        "gaze": "王秀兰",
        "pose": "站立"
      },
      {
        "id": "character-lgg",
        "name": "刘桂芬",
        "costumeId": "costume-lgg-01",
        "anchorId": "病床上",
        "position": "病床上",
        "screen": "left",
        "facing": "病房",
        "gaze": "病房",
        "pose": "站立"
      }
    ],
    "props": [
      {
        "instanceId": "E01.P01",
        "name": "住院缴费通知单",
        "holder": "王秀兰",
        "hand": "right",
        "position": "身前",
        "state": "持单"
      },
      {
        "instanceId": "E01.P02",
        "name": "深色智能手机",
        "holder": "王建国",
        "hand": null,
        "position": "腰前",
        "state": "持机"
      }
    ]
  }
}
```

#### 结束状态

```json
{
  "kind": "director_expected",
  "boundary": "end",
  "state": {
    "locationId": "location-hospital-ward-01",
    "continuityGroupId": "E01-HOSPITAL-1",
    "background": "县城医院普通病房",
    "light": "病房日光",
    "characters": [
      {
        "id": "character-wxl",
        "name": "王秀兰",
        "costumeId": "costume-wxl-01",
        "anchorId": "床沿",
        "position": "床沿",
        "screen": "left",
        "facing": "王建国",
        "gaze": "王建国",
        "pose": "站立"
      },
      {
        "id": "character-wjg",
        "name": "王建国",
        "costumeId": "costume-wjg-01",
        "anchorId": "床旁",
        "position": "床旁",
        "screen": "right",
        "facing": "王秀兰",
        "gaze": "缴费单",
        "pose": "站立"
      },
      {
        "id": "character-sl",
        "name": "孙丽",
        "costumeId": "costume-sl-01",
        "anchorId": "建国身旁",
        "position": "建国身旁",
        "screen": "right",
        "facing": "王建国",
        "gaze": "王秀兰",
        "pose": "站立"
      },
      {
        "id": "character-lgg",
        "name": "刘桂芬",
        "costumeId": "costume-lgg-01",
        "anchorId": "病床上",
        "position": "病床上",
        "screen": "left",
        "facing": "病房",
        "gaze": "病房",
        "pose": "站立"
      }
    ],
    "props": [
      {
        "instanceId": "E01.P01",
        "name": "住院缴费通知单",
        "holder": "王秀兰",
        "hand": "right",
        "position": "兄妹之间",
        "state": "递出未交"
      },
      {
        "instanceId": "E01.P02",
        "name": "深色智能手机",
        "holder": "王建国",
        "hand": null,
        "position": "腰前",
        "state": "持机"
      }
    ]
  }
}
```

实际生成状态：null（等待真实生成回执）

### H. 质量检查结果

| 检查项              | 状态 | 说明                                 |
| ------------------- | ---- | ------------------------------------ |
| character_reference | PASS | 每位出镜人物均有身份参考图           |
| costume_reference   | PASS | 每位出镜人物均有固定服装参考图       |
| scene_reference     | PASS | 场景参考图已绑定                     |
| reference_media     | PASS | 必需素材均有真实媒体引用             |
| action_duplicate    | PASS | 动作已去重                           |
| action_actor        | PASS | 每个动作执行人均在本镜出镜人物中     |
| position_conflict   | PASS | 人物位置与画面左右证据完整           |
| gaze_conflict       | PASS | 人物视线目标有据                     |
| prop_state          | PASS | 道具实例和持有状态完整               |
| speaker             | PASS | 每句对白均有唯一说话人               |
| delivery            | PASS | 逐句核对画内外声与口型要求           |
| internal_notes      | PASS | 未发现内部备注或数据库字段           |
| duration            | PASS | 生成时长覆盖对白、动作和停顿         |
| dialogue_exact      | PASS | 原剧本、导演分镜和 Muse 台词逐句一致 |
| ending_state        | PASS | 导演预期初始和结束状态已保留         |

### I. 缺失素材及风险说明

- 普通水杯 · recommended · 允许以文字描述，未绑定图片仅记录风险

## 1-1/S2

### A. 原始导演分镜

```json
{
  "shotId": "1-1/S2",
  "directorDurationMs": 1550,
  "stateBefore": {
    "kind": "director_expected",
    "boundary": "start",
    "state": {
      "locationId": "location-hospital-ward-01",
      "continuityGroupId": "E01-HOSPITAL-1",
      "background": "县城医院普通病房",
      "light": "病房日光",
      "characters": [
        {
          "id": "character-wjg",
          "name": "王建国",
          "costumeId": "costume-wjg-01",
          "anchorId": "床旁",
          "position": "床旁",
          "screen": "right",
          "facing": "王秀兰",
          "gaze": "缴费单",
          "pose": "站立"
        },
        {
          "id": "character-wxl",
          "name": "王秀兰",
          "costumeId": "costume-wxl-01",
          "anchorId": "床沿",
          "position": "床沿",
          "screen": "left",
          "facing": "王建国",
          "gaze": "王建国",
          "pose": "站立"
        }
      ],
      "props": [
        {
          "instanceId": "E01.P01",
          "name": "住院缴费通知单",
          "holder": "王秀兰",
          "hand": "right",
          "position": "兄妹之间",
          "state": "递出未交"
        },
        {
          "instanceId": "E01.P02",
          "name": "深色智能手机",
          "holder": "王建国",
          "hand": null,
          "position": "腰前",
          "state": "持机"
        }
      ]
    }
  },
  "stateAfter": {
    "kind": "director_expected",
    "boundary": "end",
    "state": {
      "locationId": "location-hospital-ward-01",
      "continuityGroupId": "E01-HOSPITAL-1",
      "background": "县城医院普通病房",
      "light": "病房日光",
      "characters": [
        {
          "id": "character-wjg",
          "name": "王建国",
          "costumeId": "costume-wjg-01",
          "anchorId": "床旁",
          "position": "床旁",
          "screen": "right",
          "facing": "缴费单",
          "gaze": "缴费单",
          "pose": "站立"
        },
        {
          "id": "character-wxl",
          "name": "王秀兰",
          "costumeId": "costume-wxl-01",
          "anchorId": "床沿",
          "position": "床沿",
          "screen": "left",
          "facing": "王建国",
          "gaze": "王建国",
          "pose": "站立"
        }
      ],
      "props": [
        {
          "instanceId": "E01.P01",
          "name": "住院缴费通知单",
          "holder": "王秀兰",
          "hand": "right",
          "position": "兄妹之间",
          "state": "递出未交"
        },
        {
          "instanceId": "E01.P02",
          "name": "深色智能手机",
          "holder": "王建国",
          "hand": null,
          "position": "腰前",
          "state": "持机"
        }
      ]
    }
  },
  "actions": [
    {
      "id": "1-1/S2/action-1",
      "actorId": "character-wjg",
      "propInstanceId": "E01.P02",
      "text": "王建国低头看清缴费单金额，手不伸向单据",
      "durationMs": 1200
    }
  ],
  "dialogue": [],
  "camera": {
    "size": "近景",
    "position": "王秀兰右肩后方，正侧面",
    "composition": "金额在前景，王建国眼睛和手机同框",
    "movement": "固定机位，焦点由金额移到王建国眼睛",
    "subject": "王建国视线和缴费单"
  },
  "sound": {
    "ambient": "病房低微环境声",
    "sfx": "纸张细微颤响，走廊远处脚步声",
    "music": "无"
  },
  "visible": ["character-wjg", "character-wxl"]
}
```

### B. Muse 最终执行提示词

```text
场景与环境：县城医院普通病房，日，晴天窗光，安静、压抑的病房现场，左侧窗光，顶灯补光，病房低微环境声
人物和参考素材：王秀兰身份参考的人物身份参考图，王秀兰固定服装的当前服装参考图，王建国身份参考的人物身份参考图，王建国固定服装的当前服装参考图，医院病房空间参考的空间参考图
摄影和构图：近景，王秀兰右肩后方，正侧面，金额在前景，王建国眼睛和手机同框，固定机位，焦点由金额移到王建国眼睛，王建国视线和缴费单
人物动作和对白：初始状态：王建国，画面right，床旁，视线缴费单；王秀兰，画面left，床沿，视线王建国；住院缴费通知单，王秀兰right手持有，兄妹之间，递出未交；深色智能手机，王建国持有，腰前，持机；县城医院普通病房；病房日光。 动作：王建国低头看清缴费单金额，手不伸向单据。 所有出镜人物闭口，无对白
声音和镜头结束状态：保留原生音轨，病房低微环境声，纸张细微颤响，走廊远处脚步声，无。 镜头结束状态：王建国，画面right，床旁，视线缴费单；王秀兰，画面left，床沿，视线王建国；住院缴费通知单，王秀兰right手持有，兄妹之间，递出未交；深色智能手机，王建国持有，腰前，持机；县城医院普通病房；病房日光
```

### C. 人物参考素材

- 王秀兰身份参考 · identity · asset=character-wxl · media=media-wxl-identity
- 王秀兰固定服装 · costume · asset=character-wxl · media=media-wxl-costume-01
- 王建国身份参考 · identity · asset=character-wjg · media=media-wjg-identity
- 王建国固定服装 · costume · asset=character-wjg · media=media-wjg-costume-01

### D. 场景参考素材

- 医院病房空间参考 · asset=location-hospital-ward-01 · media=media-hospital-ward-01

### E. 道具参考素材

- 无

### F. 生成模式和时长

- 模式：D
- task_id：card-episode-01-1-1:1-1/S2:task:1
- directorDuration：1550 ms
- generationDuration：1550 ms
- editDuration：1550 ms

### G. 初始状态和结束状态

#### 初始状态

```json
{
  "kind": "director_expected",
  "boundary": "start",
  "state": {
    "locationId": "location-hospital-ward-01",
    "continuityGroupId": "E01-HOSPITAL-1",
    "background": "县城医院普通病房",
    "light": "病房日光",
    "characters": [
      {
        "id": "character-wjg",
        "name": "王建国",
        "costumeId": "costume-wjg-01",
        "anchorId": "床旁",
        "position": "床旁",
        "screen": "right",
        "facing": "王秀兰",
        "gaze": "缴费单",
        "pose": "站立"
      },
      {
        "id": "character-wxl",
        "name": "王秀兰",
        "costumeId": "costume-wxl-01",
        "anchorId": "床沿",
        "position": "床沿",
        "screen": "left",
        "facing": "王建国",
        "gaze": "王建国",
        "pose": "站立"
      }
    ],
    "props": [
      {
        "instanceId": "E01.P01",
        "name": "住院缴费通知单",
        "holder": "王秀兰",
        "hand": "right",
        "position": "兄妹之间",
        "state": "递出未交"
      },
      {
        "instanceId": "E01.P02",
        "name": "深色智能手机",
        "holder": "王建国",
        "hand": null,
        "position": "腰前",
        "state": "持机"
      }
    ]
  }
}
```

#### 结束状态

```json
{
  "kind": "director_expected",
  "boundary": "end",
  "state": {
    "locationId": "location-hospital-ward-01",
    "continuityGroupId": "E01-HOSPITAL-1",
    "background": "县城医院普通病房",
    "light": "病房日光",
    "characters": [
      {
        "id": "character-wjg",
        "name": "王建国",
        "costumeId": "costume-wjg-01",
        "anchorId": "床旁",
        "position": "床旁",
        "screen": "right",
        "facing": "缴费单",
        "gaze": "缴费单",
        "pose": "站立"
      },
      {
        "id": "character-wxl",
        "name": "王秀兰",
        "costumeId": "costume-wxl-01",
        "anchorId": "床沿",
        "position": "床沿",
        "screen": "left",
        "facing": "王建国",
        "gaze": "王建国",
        "pose": "站立"
      }
    ],
    "props": [
      {
        "instanceId": "E01.P01",
        "name": "住院缴费通知单",
        "holder": "王秀兰",
        "hand": "right",
        "position": "兄妹之间",
        "state": "递出未交"
      },
      {
        "instanceId": "E01.P02",
        "name": "深色智能手机",
        "holder": "王建国",
        "hand": null,
        "position": "腰前",
        "state": "持机"
      }
    ]
  }
}
```

实际生成状态：null（等待真实生成回执）

### H. 质量检查结果

| 检查项              | 状态 | 说明                             |
| ------------------- | ---- | -------------------------------- |
| character_reference | PASS | 每位出镜人物均有身份参考图       |
| costume_reference   | PASS | 每位出镜人物均有固定服装参考图   |
| scene_reference     | PASS | 场景参考图已绑定                 |
| reference_media     | PASS | 必需素材均有真实媒体引用         |
| action_duplicate    | PASS | 动作已去重                       |
| action_actor        | PASS | 每个动作执行人均在本镜出镜人物中 |
| position_conflict   | PASS | 人物位置与画面左右证据完整       |
| gaze_conflict       | PASS | 人物视线目标有据                 |
| prop_state          | PASS | 道具实例和持有状态完整           |
| speaker             | PASS | 每句对白均有唯一说话人           |
| delivery            | PASS | 逐句核对画内外声与口型要求       |
| internal_notes      | PASS | 未发现内部备注或数据库字段       |
| duration            | PASS | 生成时长覆盖对白、动作和停顿     |
| dialogue_exact      | PASS | 本镜无对白                       |
| ending_state        | PASS | 导演预期初始和结束状态已保留     |

### I. 缺失素材及风险说明

- 普通水杯 · recommended · 允许以文字描述，未绑定图片仅记录风险

## 1-1/S3

### A. 原始导演分镜

```json
{
  "shotId": "1-1/S3",
  "directorDurationMs": 1500,
  "stateBefore": {
    "kind": "director_expected",
    "boundary": "start",
    "state": {
      "locationId": "location-hospital-ward-01",
      "continuityGroupId": "E01-HOSPITAL-1",
      "background": "县城医院普通病房",
      "light": "病房日光",
      "characters": [
        {
          "id": "character-sl",
          "name": "孙丽",
          "costumeId": "costume-sl-01",
          "anchorId": "建国身旁",
          "position": "建国身旁",
          "screen": "right",
          "facing": "王秀兰",
          "gaze": "缴费单",
          "pose": "站立"
        },
        {
          "id": "character-wxl",
          "name": "王秀兰",
          "costumeId": "costume-wxl-01",
          "anchorId": "床沿",
          "position": "床沿",
          "screen": "left",
          "facing": "孙丽",
          "gaze": "缴费单",
          "pose": "站立"
        }
      ],
      "props": [
        {
          "instanceId": "E01.P01",
          "name": "住院缴费通知单",
          "holder": "王秀兰",
          "hand": "right",
          "position": "兄妹之间",
          "state": "递出未交"
        }
      ]
    }
  },
  "stateAfter": {
    "kind": "director_expected",
    "boundary": "end",
    "state": {
      "locationId": "location-hospital-ward-01",
      "continuityGroupId": "E01-HOSPITAL-1",
      "background": "县城医院普通病房",
      "light": "病房日光",
      "characters": [
        {
          "id": "character-sl",
          "name": "孙丽",
          "costumeId": "costume-sl-01",
          "anchorId": "建国身旁",
          "position": "建国身旁",
          "screen": "right",
          "facing": "王秀兰",
          "gaze": "缴费单",
          "pose": "站立"
        },
        {
          "id": "character-wxl",
          "name": "王秀兰",
          "costumeId": "costume-wxl-01",
          "anchorId": "床沿",
          "position": "床沿",
          "screen": "left",
          "facing": "孙丽",
          "gaze": "胸前",
          "pose": "站立"
        }
      ],
      "props": [
        {
          "instanceId": "E01.P01",
          "name": "住院缴费通知单",
          "holder": "王秀兰",
          "hand": "right",
          "position": "秀兰胸前",
          "state": "退回"
        }
      ]
    }
  },
  "actions": [
    {
      "id": "1-1/S3/action-1",
      "actorId": "character-sl",
      "propInstanceId": "E01.P01",
      "text": "孙丽抵住缴费单上沿并推回王秀兰胸前",
      "durationMs": 1350
    }
  ],
  "dialogue": [],
  "camera": {
    "size": "手部及胸前近景",
    "position": "床尾一侧，胸前齐高",
    "composition": "孙丽手和纸张上沿在画面右侧，王秀兰右手和左手在左侧",
    "movement": "固定侧拍，完整保留纸张回退路径",
    "subject": "纸张受力处和两只手"
  },
  "sound": {
    "ambient": "病房低微环境声",
    "sfx": "纸张受力声，袖口摩擦声",
    "music": "无"
  },
  "visible": ["character-sl", "character-wxl"]
}
```

### B. Muse 最终执行提示词

```text
场景与环境：县城医院普通病房，日，晴天窗光，安静、压抑的病房现场，左侧窗光，顶灯补光，病房低微环境声
人物和参考素材：王秀兰身份参考的人物身份参考图，王秀兰固定服装的当前服装参考图，孙丽身份参考的人物身份参考图，孙丽固定服装的当前服装参考图，医院病房空间参考的空间参考图
摄影和构图：手部及胸前近景，床尾一侧，胸前齐高，孙丽手和纸张上沿在画面右侧，王秀兰右手和左手在左侧，固定侧拍，完整保留纸张回退路径，纸张受力处和两只手
人物动作和对白：初始状态：孙丽，画面right，建国身旁，视线缴费单；王秀兰，画面left，床沿，视线缴费单；住院缴费通知单，王秀兰right手持有，兄妹之间，递出未交；县城医院普通病房；病房日光。 动作：孙丽抵住缴费单上沿并推回王秀兰胸前。 动作结果：王秀兰，画面left，床沿，视线胸前；住院缴费通知单，王秀兰right手持有，秀兰胸前，退回。 所有出镜人物闭口，无对白
声音和镜头结束状态：保留原生音轨，病房低微环境声，纸张受力声，袖口摩擦声，无。 镜头结束状态：孙丽，画面right，建国身旁，视线缴费单；王秀兰，画面left，床沿，视线胸前；住院缴费通知单，王秀兰right手持有，秀兰胸前，退回；县城医院普通病房；病房日光
```

### C. 人物参考素材

- 王秀兰身份参考 · identity · asset=character-wxl · media=media-wxl-identity
- 王秀兰固定服装 · costume · asset=character-wxl · media=media-wxl-costume-01
- 孙丽身份参考 · identity · asset=character-sl · media=media-sl-identity
- 孙丽固定服装 · costume · asset=character-sl · media=media-sl-costume-01

### D. 场景参考素材

- 医院病房空间参考 · asset=location-hospital-ward-01 · media=media-hospital-ward-01

### E. 道具参考素材

- 无

### F. 生成模式和时长

- 模式：D
- task_id：card-episode-01-1-1:1-1/S3:task:1
- directorDuration：1500 ms
- generationDuration：1500 ms
- editDuration：1500 ms

### G. 初始状态和结束状态

#### 初始状态

```json
{
  "kind": "director_expected",
  "boundary": "start",
  "state": {
    "locationId": "location-hospital-ward-01",
    "continuityGroupId": "E01-HOSPITAL-1",
    "background": "县城医院普通病房",
    "light": "病房日光",
    "characters": [
      {
        "id": "character-sl",
        "name": "孙丽",
        "costumeId": "costume-sl-01",
        "anchorId": "建国身旁",
        "position": "建国身旁",
        "screen": "right",
        "facing": "王秀兰",
        "gaze": "缴费单",
        "pose": "站立"
      },
      {
        "id": "character-wxl",
        "name": "王秀兰",
        "costumeId": "costume-wxl-01",
        "anchorId": "床沿",
        "position": "床沿",
        "screen": "left",
        "facing": "孙丽",
        "gaze": "缴费单",
        "pose": "站立"
      }
    ],
    "props": [
      {
        "instanceId": "E01.P01",
        "name": "住院缴费通知单",
        "holder": "王秀兰",
        "hand": "right",
        "position": "兄妹之间",
        "state": "递出未交"
      }
    ]
  }
}
```

#### 结束状态

```json
{
  "kind": "director_expected",
  "boundary": "end",
  "state": {
    "locationId": "location-hospital-ward-01",
    "continuityGroupId": "E01-HOSPITAL-1",
    "background": "县城医院普通病房",
    "light": "病房日光",
    "characters": [
      {
        "id": "character-sl",
        "name": "孙丽",
        "costumeId": "costume-sl-01",
        "anchorId": "建国身旁",
        "position": "建国身旁",
        "screen": "right",
        "facing": "王秀兰",
        "gaze": "缴费单",
        "pose": "站立"
      },
      {
        "id": "character-wxl",
        "name": "王秀兰",
        "costumeId": "costume-wxl-01",
        "anchorId": "床沿",
        "position": "床沿",
        "screen": "left",
        "facing": "孙丽",
        "gaze": "胸前",
        "pose": "站立"
      }
    ],
    "props": [
      {
        "instanceId": "E01.P01",
        "name": "住院缴费通知单",
        "holder": "王秀兰",
        "hand": "right",
        "position": "秀兰胸前",
        "state": "退回"
      }
    ]
  }
}
```

实际生成状态：null（等待真实生成回执）

### H. 质量检查结果

| 检查项              | 状态 | 说明                             |
| ------------------- | ---- | -------------------------------- |
| character_reference | PASS | 每位出镜人物均有身份参考图       |
| costume_reference   | PASS | 每位出镜人物均有固定服装参考图   |
| scene_reference     | PASS | 场景参考图已绑定                 |
| reference_media     | PASS | 必需素材均有真实媒体引用         |
| action_duplicate    | PASS | 动作已去重                       |
| action_actor        | PASS | 每个动作执行人均在本镜出镜人物中 |
| position_conflict   | PASS | 人物位置与画面左右证据完整       |
| gaze_conflict       | PASS | 人物视线目标有据                 |
| prop_state          | PASS | 道具实例和持有状态完整           |
| speaker             | PASS | 每句对白均有唯一说话人           |
| delivery            | PASS | 逐句核对画内外声与口型要求       |
| internal_notes      | PASS | 未发现内部备注或数据库字段       |
| duration            | PASS | 生成时长覆盖对白、动作和停顿     |
| dialogue_exact      | PASS | 本镜无对白                       |
| ending_state        | PASS | 导演预期初始和结束状态已保留     |

### I. 缺失素材及风险说明

- 普通水杯 · recommended · 允许以文字描述，未绑定图片仅记录风险

## 1-1/S4

### A. 原始导演分镜

```json
{
  "shotId": "1-1/S4",
  "directorDurationMs": 4777,
  "requestedGenerationDurationMs": 5800,
  "stateBefore": {
    "kind": "director_expected",
    "boundary": "start",
    "state": {
      "locationId": "location-hospital-ward-01",
      "continuityGroupId": "E01-HOSPITAL-1",
      "background": "县城医院普通病房",
      "light": "病房日光",
      "characters": [
        {
          "id": "character-sl",
          "name": "孙丽",
          "costumeId": "costume-sl-01",
          "anchorId": "建国身旁",
          "position": "建国身旁",
          "screen": "right",
          "facing": "王秀兰",
          "gaze": "王秀兰",
          "pose": "站立"
        },
        {
          "id": "character-wjg",
          "name": "王建国",
          "costumeId": "costume-wjg-01",
          "anchorId": "床旁",
          "position": "床旁",
          "screen": "right",
          "facing": "王秀兰",
          "gaze": "手机",
          "pose": "站立"
        },
        {
          "id": "character-wxl",
          "name": "王秀兰",
          "costumeId": "costume-wxl-01",
          "anchorId": "床沿",
          "position": "床沿",
          "screen": "left",
          "facing": "孙丽",
          "gaze": "缴费单",
          "pose": "站立"
        }
      ],
      "props": [
        {
          "instanceId": "E01.P01",
          "name": "住院缴费通知单",
          "holder": "王秀兰",
          "hand": "right",
          "position": "秀兰胸前",
          "state": "退回"
        },
        {
          "instanceId": "E01.P02",
          "name": "深色智能手机",
          "holder": "王建国",
          "hand": null,
          "position": "腰前",
          "state": "持机"
        }
      ]
    }
  },
  "stateAfter": {
    "kind": "director_expected",
    "boundary": "end",
    "state": {
      "locationId": "location-hospital-ward-01",
      "continuityGroupId": "E01-HOSPITAL-1",
      "background": "县城医院普通病房",
      "light": "病房日光",
      "characters": [
        {
          "id": "character-sl",
          "name": "孙丽",
          "costumeId": "costume-sl-01",
          "anchorId": "建国身旁",
          "position": "建国身旁",
          "screen": "right",
          "facing": "王秀兰",
          "gaze": "王秀兰",
          "pose": "站立"
        },
        {
          "id": "character-wjg",
          "name": "王建国",
          "costumeId": "costume-wjg-01",
          "anchorId": "床旁",
          "position": "床旁",
          "screen": "right",
          "facing": "王秀兰",
          "gaze": "手机",
          "pose": "站立"
        },
        {
          "id": "character-wxl",
          "name": "王秀兰",
          "costumeId": "costume-wxl-01",
          "anchorId": "床沿",
          "position": "床沿",
          "screen": "left",
          "facing": "孙丽",
          "gaze": "缴费单",
          "pose": "站立"
        }
      ],
      "props": [
        {
          "instanceId": "E01.P01",
          "name": "住院缴费通知单",
          "holder": "王秀兰",
          "hand": "right",
          "position": "秀兰胸前",
          "state": "退回"
        },
        {
          "instanceId": "E01.P02",
          "name": "深色智能手机",
          "holder": "王建国",
          "hand": null,
          "position": "腰前",
          "state": "持机"
        }
      ]
    }
  },
  "actions": [],
  "dialogue": [
    {
      "id": "character-sl-line-4",
      "sourceLine": 4,
      "speakerId": "character-sl",
      "speakerName": "孙丽",
      "text": "我们攒的钱得提前还房贷。妈跟你住，你先垫。",
      "delivery": "onscreen",
      "lipSync": true,
      "startMs": 0,
      "endMs": 4577
    }
  ],
  "scriptDialogue": [
    {
      "id": "character-sl-line-4",
      "sourceLine": 4,
      "speakerId": "character-sl",
      "speakerName": "孙丽",
      "text": "我们攒的钱得提前还房贷。妈跟你住，你先垫。",
      "delivery": "onscreen",
      "lipSync": true,
      "startMs": 0,
      "endMs": 4577
    }
  ],
  "directorDialogue": [
    {
      "id": "character-sl-line-4",
      "sourceLine": 4,
      "speakerId": "character-sl",
      "speakerName": "孙丽",
      "text": "我们攒的钱得提前还房贷。妈跟你住，你先垫。",
      "delivery": "onscreen",
      "lipSync": true,
      "startMs": 0,
      "endMs": 4577
    }
  ],
  "camera": {
    "size": "双人中近景",
    "position": "床尾一侧，人物胸口齐高",
    "composition": "孙丽在右侧主体，王建国同框，王秀兰左前景虚焦",
    "movement": "固定机位",
    "subject": "孙丽面部和视线"
  },
  "sound": {
    "ambient": "病房低微环境声",
    "sfx": "无",
    "music": "无"
  },
  "visible": ["character-sl", "character-wjg", "character-wxl"]
}
```

### B. Muse 最终执行提示词

```text
场景与环境：县城医院普通病房，日，晴天窗光，安静、压抑的病房现场，左侧窗光，顶灯补光，病房低微环境声
人物和参考素材：王秀兰身份参考的人物身份参考图，王秀兰固定服装的当前服装参考图，王建国身份参考的人物身份参考图，王建国固定服装的当前服装参考图，孙丽身份参考的人物身份参考图，孙丽固定服装的当前服装参考图，医院病房空间参考的空间参考图
摄影和构图：双人中近景，床尾一侧，人物胸口齐高，孙丽在右侧主体，王建国同框，王秀兰左前景虚焦，固定机位，孙丽面部和视线
人物动作和对白：初始状态：孙丽，画面right，建国身旁，视线王秀兰；王建国，画面right，床旁，视线手机；王秀兰，画面left，床沿，视线缴费单；住院缴费通知单，王秀兰right手持有，秀兰胸前，退回；深色智能手机，王建国持有，腰前，持机；县城医院普通病房；病房日光。 孙丽画内对白，口型同步：“我们攒的钱得提前还房贷。妈跟你住，你先垫。”；王建国、王秀兰闭口
声音和镜头结束状态：保留原生音轨，病房低微环境声，无，无。 镜头结束状态：孙丽，画面right，建国身旁，视线王秀兰；王建国，画面right，床旁，视线手机；王秀兰，画面left，床沿，视线缴费单；住院缴费通知单，王秀兰right手持有，秀兰胸前，退回；深色智能手机，王建国持有，腰前，持机；县城医院普通病房；病房日光
```

### C. 人物参考素材

- 王秀兰身份参考 · identity · asset=character-wxl · media=media-wxl-identity
- 王秀兰固定服装 · costume · asset=character-wxl · media=media-wxl-costume-01
- 王建国身份参考 · identity · asset=character-wjg · media=media-wjg-identity
- 王建国固定服装 · costume · asset=character-wjg · media=media-wjg-costume-01
- 孙丽身份参考 · identity · asset=character-sl · media=media-sl-identity
- 孙丽固定服装 · costume · asset=character-sl · media=media-sl-costume-01

### D. 场景参考素材

- 医院病房空间参考 · asset=location-hospital-ward-01 · media=media-hospital-ward-01

### E. 道具参考素材

- 无

### F. 生成模式和时长

- 模式：A
- task_id：card-episode-01-1-1:1-1/S4:task:1
- directorDuration：4777 ms
- generationDuration：5800 ms
- editDuration：4777 ms

### G. 初始状态和结束状态

#### 初始状态

```json
{
  "kind": "director_expected",
  "boundary": "start",
  "state": {
    "locationId": "location-hospital-ward-01",
    "continuityGroupId": "E01-HOSPITAL-1",
    "background": "县城医院普通病房",
    "light": "病房日光",
    "characters": [
      {
        "id": "character-sl",
        "name": "孙丽",
        "costumeId": "costume-sl-01",
        "anchorId": "建国身旁",
        "position": "建国身旁",
        "screen": "right",
        "facing": "王秀兰",
        "gaze": "王秀兰",
        "pose": "站立"
      },
      {
        "id": "character-wjg",
        "name": "王建国",
        "costumeId": "costume-wjg-01",
        "anchorId": "床旁",
        "position": "床旁",
        "screen": "right",
        "facing": "王秀兰",
        "gaze": "手机",
        "pose": "站立"
      },
      {
        "id": "character-wxl",
        "name": "王秀兰",
        "costumeId": "costume-wxl-01",
        "anchorId": "床沿",
        "position": "床沿",
        "screen": "left",
        "facing": "孙丽",
        "gaze": "缴费单",
        "pose": "站立"
      }
    ],
    "props": [
      {
        "instanceId": "E01.P01",
        "name": "住院缴费通知单",
        "holder": "王秀兰",
        "hand": "right",
        "position": "秀兰胸前",
        "state": "退回"
      },
      {
        "instanceId": "E01.P02",
        "name": "深色智能手机",
        "holder": "王建国",
        "hand": null,
        "position": "腰前",
        "state": "持机"
      }
    ]
  }
}
```

#### 结束状态

```json
{
  "kind": "director_expected",
  "boundary": "end",
  "state": {
    "locationId": "location-hospital-ward-01",
    "continuityGroupId": "E01-HOSPITAL-1",
    "background": "县城医院普通病房",
    "light": "病房日光",
    "characters": [
      {
        "id": "character-sl",
        "name": "孙丽",
        "costumeId": "costume-sl-01",
        "anchorId": "建国身旁",
        "position": "建国身旁",
        "screen": "right",
        "facing": "王秀兰",
        "gaze": "王秀兰",
        "pose": "站立"
      },
      {
        "id": "character-wjg",
        "name": "王建国",
        "costumeId": "costume-wjg-01",
        "anchorId": "床旁",
        "position": "床旁",
        "screen": "right",
        "facing": "王秀兰",
        "gaze": "手机",
        "pose": "站立"
      },
      {
        "id": "character-wxl",
        "name": "王秀兰",
        "costumeId": "costume-wxl-01",
        "anchorId": "床沿",
        "position": "床沿",
        "screen": "left",
        "facing": "孙丽",
        "gaze": "缴费单",
        "pose": "站立"
      }
    ],
    "props": [
      {
        "instanceId": "E01.P01",
        "name": "住院缴费通知单",
        "holder": "王秀兰",
        "hand": "right",
        "position": "秀兰胸前",
        "state": "退回"
      },
      {
        "instanceId": "E01.P02",
        "name": "深色智能手机",
        "holder": "王建国",
        "hand": null,
        "position": "腰前",
        "state": "持机"
      }
    ]
  }
}
```

实际生成状态：null（等待真实生成回执）

### H. 质量检查结果

| 检查项              | 状态 | 说明                                 |
| ------------------- | ---- | ------------------------------------ |
| character_reference | PASS | 每位出镜人物均有身份参考图           |
| costume_reference   | PASS | 每位出镜人物均有固定服装参考图       |
| scene_reference     | PASS | 场景参考图已绑定                     |
| reference_media     | PASS | 必需素材均有真实媒体引用             |
| action_duplicate    | PASS | 动作已去重                           |
| action_actor        | PASS | 每个动作执行人均在本镜出镜人物中     |
| position_conflict   | PASS | 人物位置与画面左右证据完整           |
| gaze_conflict       | PASS | 人物视线目标有据                     |
| prop_state          | PASS | 道具实例和持有状态完整               |
| speaker             | PASS | 每句对白均有唯一说话人               |
| delivery            | PASS | 逐句核对画内外声与口型要求           |
| internal_notes      | PASS | 未发现内部备注或数据库字段           |
| duration            | PASS | 生成时长覆盖对白、动作和停顿         |
| dialogue_exact      | PASS | 原剧本、导演分镜和 Muse 台词逐句一致 |
| ending_state        | PASS | 导演预期初始和结束状态已保留         |

### I. 缺失素材及风险说明

- 普通水杯 · recommended · 允许以文字描述，未绑定图片仅记录风险

## 1-1/S5

### A. 原始导演分镜

```json
{
  "shotId": "1-1/S5",
  "directorDurationMs": 1400,
  "stateBefore": {
    "kind": "director_expected",
    "boundary": "start",
    "state": {
      "locationId": "location-hospital-ward-01",
      "continuityGroupId": "E01-HOSPITAL-1",
      "background": "县城医院普通病房",
      "light": "病房日光",
      "characters": [
        {
          "id": "character-wxl",
          "name": "王秀兰",
          "costumeId": "costume-wxl-01",
          "anchorId": "床沿",
          "position": "床沿",
          "screen": "left",
          "facing": "王建国",
          "gaze": "王建国",
          "pose": "站立"
        }
      ],
      "props": [
        {
          "instanceId": "E01.P01",
          "name": "住院缴费通知单",
          "holder": "王秀兰",
          "hand": "right",
          "position": "胸前",
          "state": "持单"
        }
      ]
    }
  },
  "stateAfter": {
    "kind": "director_expected",
    "boundary": "end",
    "state": {
      "locationId": "location-hospital-ward-01",
      "continuityGroupId": "E01-HOSPITAL-1",
      "background": "县城医院普通病房",
      "light": "病房日光",
      "characters": [
        {
          "id": "character-wxl",
          "name": "王秀兰",
          "costumeId": "costume-wxl-01",
          "anchorId": "床沿",
          "position": "床沿",
          "screen": "left",
          "facing": "王建国",
          "gaze": "王建国",
          "pose": "站立"
        }
      ],
      "props": [
        {
          "instanceId": "E01.P01",
          "name": "住院缴费通知单",
          "holder": "王秀兰",
          "hand": "right",
          "position": "胸前",
          "state": "持单"
        }
      ]
    }
  },
  "actions": [
    {
      "id": "1-1/S5/action-1",
      "actorId": "character-wxl",
      "propInstanceId": "E01.P01",
      "text": "王秀兰收回缴费单，仍看向王建国。",
      "durationMs": 1150
    }
  ],
  "dialogue": [],
  "camera": {
    "size": "近景",
    "position": "床尾一侧",
    "composition": "人物与缴费单保持原有左右关系",
    "movement": "固定主体",
    "subject": "人物和缴费单"
  },
  "sound": {
    "ambient": "病房低微环境声",
    "sfx": "自然衣物与纸张声",
    "music": "无"
  },
  "visible": ["character-wxl"]
}
```

### B. Muse 最终执行提示词

```text
场景与环境：县城医院普通病房，日，晴天窗光，安静、压抑的病房现场，左侧窗光，顶灯补光，病房低微环境声
人物和参考素材：王秀兰身份参考的人物身份参考图，王秀兰固定服装的当前服装参考图，医院病房空间参考的空间参考图
摄影和构图：近景，床尾一侧，人物与缴费单保持原有左右关系，固定主体，人物和缴费单
人物动作和对白：初始状态：王秀兰，画面left，床沿，视线王建国；住院缴费通知单，王秀兰right手持有，胸前，持单；县城医院普通病房；病房日光。 动作：王秀兰收回缴费单，仍看向王建国。 所有出镜人物闭口，无对白
声音和镜头结束状态：保留原生音轨，病房低微环境声，自然衣物与纸张声，无。 镜头结束状态：王秀兰，画面left，床沿，视线王建国；住院缴费通知单，王秀兰right手持有，胸前，持单；县城医院普通病房；病房日光
```

### C. 人物参考素材

- 王秀兰身份参考 · identity · asset=character-wxl · media=media-wxl-identity
- 王秀兰固定服装 · costume · asset=character-wxl · media=media-wxl-costume-01

### D. 场景参考素材

- 医院病房空间参考 · asset=location-hospital-ward-01 · media=media-hospital-ward-01

### E. 道具参考素材

- 无

### F. 生成模式和时长

- 模式：D
- task_id：card-episode-01-1-1:1-1/S5:task:1
- directorDuration：1400 ms
- generationDuration：1400 ms
- editDuration：1400 ms

### G. 初始状态和结束状态

#### 初始状态

```json
{
  "kind": "director_expected",
  "boundary": "start",
  "state": {
    "locationId": "location-hospital-ward-01",
    "continuityGroupId": "E01-HOSPITAL-1",
    "background": "县城医院普通病房",
    "light": "病房日光",
    "characters": [
      {
        "id": "character-wxl",
        "name": "王秀兰",
        "costumeId": "costume-wxl-01",
        "anchorId": "床沿",
        "position": "床沿",
        "screen": "left",
        "facing": "王建国",
        "gaze": "王建国",
        "pose": "站立"
      }
    ],
    "props": [
      {
        "instanceId": "E01.P01",
        "name": "住院缴费通知单",
        "holder": "王秀兰",
        "hand": "right",
        "position": "胸前",
        "state": "持单"
      }
    ]
  }
}
```

#### 结束状态

```json
{
  "kind": "director_expected",
  "boundary": "end",
  "state": {
    "locationId": "location-hospital-ward-01",
    "continuityGroupId": "E01-HOSPITAL-1",
    "background": "县城医院普通病房",
    "light": "病房日光",
    "characters": [
      {
        "id": "character-wxl",
        "name": "王秀兰",
        "costumeId": "costume-wxl-01",
        "anchorId": "床沿",
        "position": "床沿",
        "screen": "left",
        "facing": "王建国",
        "gaze": "王建国",
        "pose": "站立"
      }
    ],
    "props": [
      {
        "instanceId": "E01.P01",
        "name": "住院缴费通知单",
        "holder": "王秀兰",
        "hand": "right",
        "position": "胸前",
        "state": "持单"
      }
    ]
  }
}
```

实际生成状态：null（等待真实生成回执）

### H. 质量检查结果

| 检查项              | 状态 | 说明                             |
| ------------------- | ---- | -------------------------------- |
| character_reference | PASS | 每位出镜人物均有身份参考图       |
| costume_reference   | PASS | 每位出镜人物均有固定服装参考图   |
| scene_reference     | PASS | 场景参考图已绑定                 |
| reference_media     | PASS | 必需素材均有真实媒体引用         |
| action_duplicate    | PASS | 动作已去重                       |
| action_actor        | PASS | 每个动作执行人均在本镜出镜人物中 |
| position_conflict   | PASS | 人物位置与画面左右证据完整       |
| gaze_conflict       | PASS | 人物视线目标有据                 |
| prop_state          | PASS | 道具实例和持有状态完整           |
| speaker             | PASS | 每句对白均有唯一说话人           |
| delivery            | PASS | 逐句核对画内外声与口型要求       |
| internal_notes      | PASS | 未发现内部备注或数据库字段       |
| duration            | PASS | 生成时长覆盖对白、动作和停顿     |
| dialogue_exact      | PASS | 本镜无对白                       |
| ending_state        | PASS | 导演预期初始和结束状态已保留     |

### I. 缺失素材及风险说明

- 普通水杯 · recommended · 允许以文字描述，未绑定图片仅记录风险

## 1-1/S6

### A. 原始导演分镜

```json
{
  "shotId": "1-1/S6",
  "directorDurationMs": 2800,
  "stateBefore": {
    "kind": "director_expected",
    "boundary": "start",
    "state": {
      "locationId": "location-hospital-ward-01",
      "continuityGroupId": "E01-HOSPITAL-1",
      "background": "县城医院普通病房",
      "light": "病房日光",
      "characters": [
        {
          "id": "character-wjg",
          "name": "王建国",
          "costumeId": "costume-wjg-01",
          "anchorId": "床旁",
          "position": "床旁",
          "screen": "right",
          "facing": "王秀兰",
          "gaze": "前方",
          "pose": "站立"
        },
        {
          "id": "character-wxl",
          "name": "王秀兰",
          "costumeId": "costume-wxl-01",
          "anchorId": "床沿",
          "position": "床沿",
          "screen": "left",
          "facing": "王建国",
          "gaze": "王建国",
          "pose": "站立"
        }
      ],
      "props": [
        {
          "instanceId": "E01.P01",
          "name": "住院缴费通知单",
          "holder": "王秀兰",
          "hand": "right",
          "position": "胸前",
          "state": "持单"
        }
      ]
    }
  },
  "stateAfter": {
    "kind": "director_expected",
    "boundary": "end",
    "state": {
      "locationId": "location-hospital-ward-01",
      "continuityGroupId": "E01-HOSPITAL-1",
      "background": "县城医院普通病房",
      "light": "病房日光",
      "characters": [
        {
          "id": "character-wjg",
          "name": "王建国",
          "costumeId": "costume-wjg-01",
          "anchorId": "床旁",
          "position": "床旁",
          "screen": "right",
          "facing": "王秀兰",
          "gaze": "前方",
          "pose": "站立"
        },
        {
          "id": "character-wxl",
          "name": "王秀兰",
          "costumeId": "costume-wxl-01",
          "anchorId": "床沿",
          "position": "床沿",
          "screen": "left",
          "facing": "王建国",
          "gaze": "王建国",
          "pose": "站立"
        }
      ],
      "props": [
        {
          "instanceId": "E01.P01",
          "name": "住院缴费通知单",
          "holder": "王秀兰",
          "hand": "right",
          "position": "胸前",
          "state": "持单"
        }
      ]
    }
  },
  "actions": [
    {
      "id": "1-1/S6/action-1",
      "actorId": "character-wjg",
      "propInstanceId": "E01.P01",
      "text": "王建国避开视线，把手机放入衣兜。",
      "durationMs": 2550
    }
  ],
  "dialogue": [],
  "camera": {
    "size": "近景",
    "position": "床尾一侧",
    "composition": "人物与缴费单保持原有左右关系",
    "movement": "固定主体",
    "subject": "人物和缴费单"
  },
  "sound": {
    "ambient": "病房低微环境声",
    "sfx": "自然衣物与纸张声",
    "music": "无"
  },
  "visible": ["character-wjg", "character-wxl"]
}
```

### B. Muse 最终执行提示词

```text
场景与环境：县城医院普通病房，日，晴天窗光，安静、压抑的病房现场，左侧窗光，顶灯补光，病房低微环境声
人物和参考素材：王秀兰身份参考的人物身份参考图，王秀兰固定服装的当前服装参考图，王建国身份参考的人物身份参考图，王建国固定服装的当前服装参考图，医院病房空间参考的空间参考图
摄影和构图：近景，床尾一侧，人物与缴费单保持原有左右关系，固定主体，人物和缴费单
人物动作和对白：初始状态：王建国，画面right，床旁，视线前方；王秀兰，画面left，床沿，视线王建国；住院缴费通知单，王秀兰right手持有，胸前，持单；县城医院普通病房；病房日光。 动作：王建国避开视线，把手机放入衣兜。 所有出镜人物闭口，无对白
声音和镜头结束状态：保留原生音轨，病房低微环境声，自然衣物与纸张声，无。 镜头结束状态：王建国，画面right，床旁，视线前方；王秀兰，画面left，床沿，视线王建国；住院缴费通知单，王秀兰right手持有，胸前，持单；县城医院普通病房；病房日光
```

### C. 人物参考素材

- 王秀兰身份参考 · identity · asset=character-wxl · media=media-wxl-identity
- 王秀兰固定服装 · costume · asset=character-wxl · media=media-wxl-costume-01
- 王建国身份参考 · identity · asset=character-wjg · media=media-wjg-identity
- 王建国固定服装 · costume · asset=character-wjg · media=media-wjg-costume-01

### D. 场景参考素材

- 医院病房空间参考 · asset=location-hospital-ward-01 · media=media-hospital-ward-01

### E. 道具参考素材

- 无

### F. 生成模式和时长

- 模式：D
- task_id：card-episode-01-1-1:1-1/S6:task:1
- directorDuration：2800 ms
- generationDuration：2800 ms
- editDuration：2800 ms

### G. 初始状态和结束状态

#### 初始状态

```json
{
  "kind": "director_expected",
  "boundary": "start",
  "state": {
    "locationId": "location-hospital-ward-01",
    "continuityGroupId": "E01-HOSPITAL-1",
    "background": "县城医院普通病房",
    "light": "病房日光",
    "characters": [
      {
        "id": "character-wjg",
        "name": "王建国",
        "costumeId": "costume-wjg-01",
        "anchorId": "床旁",
        "position": "床旁",
        "screen": "right",
        "facing": "王秀兰",
        "gaze": "前方",
        "pose": "站立"
      },
      {
        "id": "character-wxl",
        "name": "王秀兰",
        "costumeId": "costume-wxl-01",
        "anchorId": "床沿",
        "position": "床沿",
        "screen": "left",
        "facing": "王建国",
        "gaze": "王建国",
        "pose": "站立"
      }
    ],
    "props": [
      {
        "instanceId": "E01.P01",
        "name": "住院缴费通知单",
        "holder": "王秀兰",
        "hand": "right",
        "position": "胸前",
        "state": "持单"
      }
    ]
  }
}
```

#### 结束状态

```json
{
  "kind": "director_expected",
  "boundary": "end",
  "state": {
    "locationId": "location-hospital-ward-01",
    "continuityGroupId": "E01-HOSPITAL-1",
    "background": "县城医院普通病房",
    "light": "病房日光",
    "characters": [
      {
        "id": "character-wjg",
        "name": "王建国",
        "costumeId": "costume-wjg-01",
        "anchorId": "床旁",
        "position": "床旁",
        "screen": "right",
        "facing": "王秀兰",
        "gaze": "前方",
        "pose": "站立"
      },
      {
        "id": "character-wxl",
        "name": "王秀兰",
        "costumeId": "costume-wxl-01",
        "anchorId": "床沿",
        "position": "床沿",
        "screen": "left",
        "facing": "王建国",
        "gaze": "王建国",
        "pose": "站立"
      }
    ],
    "props": [
      {
        "instanceId": "E01.P01",
        "name": "住院缴费通知单",
        "holder": "王秀兰",
        "hand": "right",
        "position": "胸前",
        "state": "持单"
      }
    ]
  }
}
```

实际生成状态：null（等待真实生成回执）

### H. 质量检查结果

| 检查项              | 状态 | 说明                             |
| ------------------- | ---- | -------------------------------- |
| character_reference | PASS | 每位出镜人物均有身份参考图       |
| costume_reference   | PASS | 每位出镜人物均有固定服装参考图   |
| scene_reference     | PASS | 场景参考图已绑定                 |
| reference_media     | PASS | 必需素材均有真实媒体引用         |
| action_duplicate    | PASS | 动作已去重                       |
| action_actor        | PASS | 每个动作执行人均在本镜出镜人物中 |
| position_conflict   | PASS | 人物位置与画面左右证据完整       |
| gaze_conflict       | PASS | 人物视线目标有据                 |
| prop_state          | PASS | 道具实例和持有状态完整           |
| speaker             | PASS | 每句对白均有唯一说话人           |
| delivery            | PASS | 逐句核对画内外声与口型要求       |
| internal_notes      | PASS | 未发现内部备注或数据库字段       |
| duration            | PASS | 生成时长覆盖对白、动作和停顿     |
| dialogue_exact      | PASS | 本镜无对白                       |
| ending_state        | PASS | 导演预期初始和结束状态已保留     |

### I. 缺失素材及风险说明

- 普通水杯 · recommended · 允许以文字描述，未绑定图片仅记录风险

## 1-1/S7

### A. 原始导演分镜

```json
{
  "shotId": "1-1/S7",
  "directorDurationMs": 4200,
  "stateBefore": {
    "kind": "director_expected",
    "boundary": "start",
    "state": {
      "locationId": "location-hospital-ward-01",
      "continuityGroupId": "E01-HOSPITAL-1",
      "background": "县城医院普通病房",
      "light": "病房日光",
      "characters": [
        {
          "id": "character-wxl",
          "name": "王秀兰",
          "costumeId": "costume-wxl-01",
          "anchorId": "床沿",
          "position": "床沿",
          "screen": "left",
          "facing": "王建国",
          "gaze": "王建国",
          "pose": "站立"
        },
        {
          "id": "character-lgg",
          "name": "刘桂芬",
          "costumeId": "costume-lgg-01",
          "anchorId": "病床上",
          "position": "病床上",
          "screen": "right",
          "facing": "王秀兰",
          "gaze": "王秀兰",
          "pose": "站立"
        }
      ],
      "props": [
        {
          "instanceId": "E01.P01",
          "name": "住院缴费通知单",
          "holder": "王秀兰",
          "hand": "right",
          "position": "胸前",
          "state": "持单"
        }
      ]
    }
  },
  "stateAfter": {
    "kind": "director_expected",
    "boundary": "end",
    "state": {
      "locationId": "location-hospital-ward-01",
      "continuityGroupId": "E01-HOSPITAL-1",
      "background": "县城医院普通病房",
      "light": "病房日光",
      "characters": [
        {
          "id": "character-wxl",
          "name": "王秀兰",
          "costumeId": "costume-wxl-01",
          "anchorId": "床沿",
          "position": "床沿",
          "screen": "left",
          "facing": "王建国",
          "gaze": "王建国",
          "pose": "站立"
        },
        {
          "id": "character-lgg",
          "name": "刘桂芬",
          "costumeId": "costume-lgg-01",
          "anchorId": "病床上",
          "position": "病床上",
          "screen": "right",
          "facing": "王秀兰",
          "gaze": "王秀兰",
          "pose": "站立"
        }
      ],
      "props": [
        {
          "instanceId": "E01.P01",
          "name": "住院缴费通知单",
          "holder": "王秀兰",
          "hand": "right",
          "position": "胸前",
          "state": "持单"
        }
      ]
    }
  },
  "actions": [
    {
      "id": "1-1/S7/action-1",
      "actorId": "character-wxl",
      "propInstanceId": "E01.P01",
      "text": "刘桂芬先拉衣角，再握住王秀兰左手。",
      "durationMs": 3950
    }
  ],
  "dialogue": [],
  "camera": {
    "size": "近景",
    "position": "床尾一侧",
    "composition": "人物与缴费单保持原有左右关系",
    "movement": "固定主体",
    "subject": "人物和缴费单"
  },
  "sound": {
    "ambient": "病房低微环境声",
    "sfx": "自然衣物与纸张声",
    "music": "无"
  },
  "visible": ["character-wxl", "character-lgg"]
}
```

### B. Muse 最终执行提示词

```text
场景与环境：县城医院普通病房，日，晴天窗光，安静、压抑的病房现场，左侧窗光，顶灯补光，病房低微环境声
人物和参考素材：王秀兰身份参考的人物身份参考图，王秀兰固定服装的当前服装参考图，刘桂芬身份参考的人物身份参考图，刘桂芬固定服装的当前服装参考图，医院病房空间参考的空间参考图
摄影和构图：近景，床尾一侧，人物与缴费单保持原有左右关系，固定主体，人物和缴费单
人物动作和对白：初始状态：王秀兰，画面left，床沿，视线王建国；刘桂芬，画面right，病床上，视线王秀兰；住院缴费通知单，王秀兰right手持有，胸前，持单；县城医院普通病房；病房日光。 动作：刘桂芬先拉衣角，再握住王秀兰左手。 所有出镜人物闭口，无对白
声音和镜头结束状态：保留原生音轨，病房低微环境声，自然衣物与纸张声，无。 镜头结束状态：王秀兰，画面left，床沿，视线王建国；刘桂芬，画面right，病床上，视线王秀兰；住院缴费通知单，王秀兰right手持有，胸前，持单；县城医院普通病房；病房日光
```

### C. 人物参考素材

- 王秀兰身份参考 · identity · asset=character-wxl · media=media-wxl-identity
- 王秀兰固定服装 · costume · asset=character-wxl · media=media-wxl-costume-01
- 刘桂芬身份参考 · identity · asset=character-lgg · media=media-lgg-identity
- 刘桂芬固定服装 · costume · asset=character-lgg · media=media-lgg-costume-01

### D. 场景参考素材

- 医院病房空间参考 · asset=location-hospital-ward-01 · media=media-hospital-ward-01

### E. 道具参考素材

- 无

### F. 生成模式和时长

- 模式：D
- task_id：card-episode-01-1-1:1-1/S7:task:1
- directorDuration：4200 ms
- generationDuration：4200 ms
- editDuration：4200 ms

### G. 初始状态和结束状态

#### 初始状态

```json
{
  "kind": "director_expected",
  "boundary": "start",
  "state": {
    "locationId": "location-hospital-ward-01",
    "continuityGroupId": "E01-HOSPITAL-1",
    "background": "县城医院普通病房",
    "light": "病房日光",
    "characters": [
      {
        "id": "character-wxl",
        "name": "王秀兰",
        "costumeId": "costume-wxl-01",
        "anchorId": "床沿",
        "position": "床沿",
        "screen": "left",
        "facing": "王建国",
        "gaze": "王建国",
        "pose": "站立"
      },
      {
        "id": "character-lgg",
        "name": "刘桂芬",
        "costumeId": "costume-lgg-01",
        "anchorId": "病床上",
        "position": "病床上",
        "screen": "right",
        "facing": "王秀兰",
        "gaze": "王秀兰",
        "pose": "站立"
      }
    ],
    "props": [
      {
        "instanceId": "E01.P01",
        "name": "住院缴费通知单",
        "holder": "王秀兰",
        "hand": "right",
        "position": "胸前",
        "state": "持单"
      }
    ]
  }
}
```

#### 结束状态

```json
{
  "kind": "director_expected",
  "boundary": "end",
  "state": {
    "locationId": "location-hospital-ward-01",
    "continuityGroupId": "E01-HOSPITAL-1",
    "background": "县城医院普通病房",
    "light": "病房日光",
    "characters": [
      {
        "id": "character-wxl",
        "name": "王秀兰",
        "costumeId": "costume-wxl-01",
        "anchorId": "床沿",
        "position": "床沿",
        "screen": "left",
        "facing": "王建国",
        "gaze": "王建国",
        "pose": "站立"
      },
      {
        "id": "character-lgg",
        "name": "刘桂芬",
        "costumeId": "costume-lgg-01",
        "anchorId": "病床上",
        "position": "病床上",
        "screen": "right",
        "facing": "王秀兰",
        "gaze": "王秀兰",
        "pose": "站立"
      }
    ],
    "props": [
      {
        "instanceId": "E01.P01",
        "name": "住院缴费通知单",
        "holder": "王秀兰",
        "hand": "right",
        "position": "胸前",
        "state": "持单"
      }
    ]
  }
}
```

实际生成状态：null（等待真实生成回执）

### H. 质量检查结果

| 检查项              | 状态 | 说明                             |
| ------------------- | ---- | -------------------------------- |
| character_reference | PASS | 每位出镜人物均有身份参考图       |
| costume_reference   | PASS | 每位出镜人物均有固定服装参考图   |
| scene_reference     | PASS | 场景参考图已绑定                 |
| reference_media     | PASS | 必需素材均有真实媒体引用         |
| action_duplicate    | PASS | 动作已去重                       |
| action_actor        | PASS | 每个动作执行人均在本镜出镜人物中 |
| position_conflict   | PASS | 人物位置与画面左右证据完整       |
| gaze_conflict       | PASS | 人物视线目标有据                 |
| prop_state          | PASS | 道具实例和持有状态完整           |
| speaker             | PASS | 每句对白均有唯一说话人           |
| delivery            | PASS | 逐句核对画内外声与口型要求       |
| internal_notes      | PASS | 未发现内部备注或数据库字段       |
| duration            | PASS | 生成时长覆盖对白、动作和停顿     |
| dialogue_exact      | PASS | 本镜无对白                       |
| ending_state        | PASS | 导演预期初始和结束状态已保留     |

### I. 缺失素材及风险说明

- 普通水杯 · recommended · 允许以文字描述，未绑定图片仅记录风险

## 1-1/S8

### A. 原始导演分镜

```json
{
  "shotId": "1-1/S8",
  "directorDurationMs": 2650,
  "stateBefore": {
    "kind": "director_expected",
    "boundary": "start",
    "state": {
      "locationId": "location-hospital-ward-01",
      "continuityGroupId": "E01-HOSPITAL-1",
      "background": "县城医院普通病房",
      "light": "病房日光",
      "characters": [
        {
          "id": "character-wxl",
          "name": "王秀兰",
          "costumeId": "costume-wxl-01",
          "anchorId": "床沿",
          "position": "床沿",
          "screen": "left",
          "facing": "王建国",
          "gaze": "王建国",
          "pose": "站立"
        }
      ],
      "props": [
        {
          "instanceId": "E01.P01",
          "name": "住院缴费通知单",
          "holder": "王秀兰",
          "hand": "right",
          "position": "胸前",
          "state": "持单"
        }
      ]
    }
  },
  "stateAfter": {
    "kind": "director_expected",
    "boundary": "end",
    "state": {
      "locationId": "location-hospital-ward-01",
      "continuityGroupId": "E01-HOSPITAL-1",
      "background": "县城医院普通病房",
      "light": "病房日光",
      "characters": [
        {
          "id": "character-wxl",
          "name": "王秀兰",
          "costumeId": "costume-wxl-01",
          "anchorId": "床沿",
          "position": "床沿",
          "screen": "left",
          "facing": "王建国",
          "gaze": "王建国",
          "pose": "站立"
        }
      ],
      "props": [
        {
          "instanceId": "E01.P01",
          "name": "住院缴费通知单",
          "holder": "王秀兰",
          "hand": "right",
          "position": "胸前",
          "state": "持单"
        }
      ]
    }
  },
  "actions": [
    {
      "id": "1-1/S8/action-1",
      "actorId": "character-wxl",
      "propInstanceId": "E01.P01",
      "text": "王秀兰看被握住的左手，再看缴费单。",
      "durationMs": 2400
    }
  ],
  "dialogue": [],
  "camera": {
    "size": "近景",
    "position": "床尾一侧",
    "composition": "人物与缴费单保持原有左右关系",
    "movement": "固定主体",
    "subject": "人物和缴费单"
  },
  "sound": {
    "ambient": "病房低微环境声",
    "sfx": "自然衣物与纸张声",
    "music": "无"
  },
  "visible": ["character-wxl"]
}
```

### B. Muse 最终执行提示词

```text
场景与环境：县城医院普通病房，日，晴天窗光，安静、压抑的病房现场，左侧窗光，顶灯补光，病房低微环境声
人物和参考素材：王秀兰身份参考的人物身份参考图，王秀兰固定服装的当前服装参考图，医院病房空间参考的空间参考图
摄影和构图：近景，床尾一侧，人物与缴费单保持原有左右关系，固定主体，人物和缴费单
人物动作和对白：初始状态：王秀兰，画面left，床沿，视线王建国；住院缴费通知单，王秀兰right手持有，胸前，持单；县城医院普通病房；病房日光。 动作：王秀兰看被握住的左手，再看缴费单。 所有出镜人物闭口，无对白
声音和镜头结束状态：保留原生音轨，病房低微环境声，自然衣物与纸张声，无。 镜头结束状态：王秀兰，画面left，床沿，视线王建国；住院缴费通知单，王秀兰right手持有，胸前，持单；县城医院普通病房；病房日光
```

### C. 人物参考素材

- 王秀兰身份参考 · identity · asset=character-wxl · media=media-wxl-identity
- 王秀兰固定服装 · costume · asset=character-wxl · media=media-wxl-costume-01

### D. 场景参考素材

- 医院病房空间参考 · asset=location-hospital-ward-01 · media=media-hospital-ward-01

### E. 道具参考素材

- 无

### F. 生成模式和时长

- 模式：D
- task_id：card-episode-01-1-1:1-1/S8:task:1
- directorDuration：2650 ms
- generationDuration：2650 ms
- editDuration：2650 ms

### G. 初始状态和结束状态

#### 初始状态

```json
{
  "kind": "director_expected",
  "boundary": "start",
  "state": {
    "locationId": "location-hospital-ward-01",
    "continuityGroupId": "E01-HOSPITAL-1",
    "background": "县城医院普通病房",
    "light": "病房日光",
    "characters": [
      {
        "id": "character-wxl",
        "name": "王秀兰",
        "costumeId": "costume-wxl-01",
        "anchorId": "床沿",
        "position": "床沿",
        "screen": "left",
        "facing": "王建国",
        "gaze": "王建国",
        "pose": "站立"
      }
    ],
    "props": [
      {
        "instanceId": "E01.P01",
        "name": "住院缴费通知单",
        "holder": "王秀兰",
        "hand": "right",
        "position": "胸前",
        "state": "持单"
      }
    ]
  }
}
```

#### 结束状态

```json
{
  "kind": "director_expected",
  "boundary": "end",
  "state": {
    "locationId": "location-hospital-ward-01",
    "continuityGroupId": "E01-HOSPITAL-1",
    "background": "县城医院普通病房",
    "light": "病房日光",
    "characters": [
      {
        "id": "character-wxl",
        "name": "王秀兰",
        "costumeId": "costume-wxl-01",
        "anchorId": "床沿",
        "position": "床沿",
        "screen": "left",
        "facing": "王建国",
        "gaze": "王建国",
        "pose": "站立"
      }
    ],
    "props": [
      {
        "instanceId": "E01.P01",
        "name": "住院缴费通知单",
        "holder": "王秀兰",
        "hand": "right",
        "position": "胸前",
        "state": "持单"
      }
    ]
  }
}
```

实际生成状态：null（等待真实生成回执）

### H. 质量检查结果

| 检查项              | 状态 | 说明                             |
| ------------------- | ---- | -------------------------------- |
| character_reference | PASS | 每位出镜人物均有身份参考图       |
| costume_reference   | PASS | 每位出镜人物均有固定服装参考图   |
| scene_reference     | PASS | 场景参考图已绑定                 |
| reference_media     | PASS | 必需素材均有真实媒体引用         |
| action_duplicate    | PASS | 动作已去重                       |
| action_actor        | PASS | 每个动作执行人均在本镜出镜人物中 |
| position_conflict   | PASS | 人物位置与画面左右证据完整       |
| gaze_conflict       | PASS | 人物视线目标有据                 |
| prop_state          | PASS | 道具实例和持有状态完整           |
| speaker             | PASS | 每句对白均有唯一说话人           |
| delivery            | PASS | 逐句核对画内外声与口型要求       |
| internal_notes      | PASS | 未发现内部备注或数据库字段       |
| duration            | PASS | 生成时长覆盖对白、动作和停顿     |
| dialogue_exact      | PASS | 本镜无对白                       |
| ending_state        | PASS | 导演预期初始和结束状态已保留     |

### I. 缺失素材及风险说明

- 普通水杯 · recommended · 允许以文字描述，未绑定图片仅记录风险

## 1-1/S9

### A. 原始导演分镜

```json
{
  "shotId": "1-1/S9",
  "directorDurationMs": 2882,
  "stateBefore": {
    "kind": "director_expected",
    "boundary": "start",
    "state": {
      "locationId": "location-hospital-ward-01",
      "continuityGroupId": "E01-HOSPITAL-1",
      "background": "县城医院普通病房",
      "light": "病房日光",
      "characters": [
        {
          "id": "character-wxl",
          "name": "王秀兰",
          "costumeId": "costume-wxl-01",
          "anchorId": "床沿",
          "position": "床沿",
          "screen": "left",
          "facing": "王建国",
          "gaze": "王建国",
          "pose": "站立"
        },
        {
          "id": "character-lgg",
          "name": "刘桂芬",
          "costumeId": "costume-lgg-01",
          "anchorId": "病床上",
          "position": "病床上",
          "screen": "right",
          "facing": "王秀兰",
          "gaze": "王秀兰",
          "pose": "站立"
        }
      ],
      "props": [
        {
          "instanceId": "E01.P01",
          "name": "住院缴费通知单",
          "holder": "王秀兰",
          "hand": "right",
          "position": "胸前",
          "state": "持单"
        }
      ]
    }
  },
  "stateAfter": {
    "kind": "director_expected",
    "boundary": "end",
    "state": {
      "locationId": "location-hospital-ward-01",
      "continuityGroupId": "E01-HOSPITAL-1",
      "background": "县城医院普通病房",
      "light": "病房日光",
      "characters": [
        {
          "id": "character-wxl",
          "name": "王秀兰",
          "costumeId": "costume-wxl-01",
          "anchorId": "床沿",
          "position": "床沿",
          "screen": "left",
          "facing": "王建国",
          "gaze": "王建国",
          "pose": "站立"
        },
        {
          "id": "character-lgg",
          "name": "刘桂芬",
          "costumeId": "costume-lgg-01",
          "anchorId": "病床上",
          "position": "病床上",
          "screen": "right",
          "facing": "王秀兰",
          "gaze": "王秀兰",
          "pose": "站立"
        }
      ],
      "props": [
        {
          "instanceId": "E01.P01",
          "name": "住院缴费通知单",
          "holder": "王秀兰",
          "hand": "right",
          "position": "胸前",
          "state": "持单"
        }
      ]
    }
  },
  "actions": [
    {
      "id": "1-1/S9/action-1",
      "actorId": "character-wxl",
      "propInstanceId": "E01.P01",
      "text": "王秀兰抬眼看向母亲，准备发问。",
      "durationMs": 2632
    }
  ],
  "dialogue": [],
  "camera": {
    "size": "中近景",
    "position": "床尾一侧",
    "composition": "人物与缴费单保持原有左右关系",
    "movement": "固定主体",
    "subject": "人物和缴费单"
  },
  "sound": {
    "ambient": "病房低微环境声",
    "sfx": "自然衣物与纸张声",
    "music": "无"
  },
  "visible": ["character-wxl", "character-lgg"]
}
```

### B. Muse 最终执行提示词

```text
场景与环境：县城医院普通病房，日，晴天窗光，安静、压抑的病房现场，左侧窗光，顶灯补光，病房低微环境声
人物和参考素材：王秀兰身份参考的人物身份参考图，王秀兰固定服装的当前服装参考图，刘桂芬身份参考的人物身份参考图，刘桂芬固定服装的当前服装参考图，医院病房空间参考的空间参考图
摄影和构图：中近景，床尾一侧，人物与缴费单保持原有左右关系，固定主体，人物和缴费单
人物动作和对白：初始状态：王秀兰，画面left，床沿，视线王建国；刘桂芬，画面right，病床上，视线王秀兰；住院缴费通知单，王秀兰right手持有，胸前，持单；县城医院普通病房；病房日光。 动作：王秀兰抬眼看向母亲，准备发问。 所有出镜人物闭口，无对白
声音和镜头结束状态：保留原生音轨，病房低微环境声，自然衣物与纸张声，无。 镜头结束状态：王秀兰，画面left，床沿，视线王建国；刘桂芬，画面right，病床上，视线王秀兰；住院缴费通知单，王秀兰right手持有，胸前，持单；县城医院普通病房；病房日光
```

### C. 人物参考素材

- 王秀兰身份参考 · identity · asset=character-wxl · media=media-wxl-identity
- 王秀兰固定服装 · costume · asset=character-wxl · media=media-wxl-costume-01
- 刘桂芬身份参考 · identity · asset=character-lgg · media=media-lgg-identity
- 刘桂芬固定服装 · costume · asset=character-lgg · media=media-lgg-costume-01

### D. 场景参考素材

- 医院病房空间参考 · asset=location-hospital-ward-01 · media=media-hospital-ward-01

### E. 道具参考素材

- 无

### F. 生成模式和时长

- 模式：D
- task_id：card-episode-01-1-1:1-1/S9:task:1
- directorDuration：2882 ms
- generationDuration：2882 ms
- editDuration：2882 ms

### G. 初始状态和结束状态

#### 初始状态

```json
{
  "kind": "director_expected",
  "boundary": "start",
  "state": {
    "locationId": "location-hospital-ward-01",
    "continuityGroupId": "E01-HOSPITAL-1",
    "background": "县城医院普通病房",
    "light": "病房日光",
    "characters": [
      {
        "id": "character-wxl",
        "name": "王秀兰",
        "costumeId": "costume-wxl-01",
        "anchorId": "床沿",
        "position": "床沿",
        "screen": "left",
        "facing": "王建国",
        "gaze": "王建国",
        "pose": "站立"
      },
      {
        "id": "character-lgg",
        "name": "刘桂芬",
        "costumeId": "costume-lgg-01",
        "anchorId": "病床上",
        "position": "病床上",
        "screen": "right",
        "facing": "王秀兰",
        "gaze": "王秀兰",
        "pose": "站立"
      }
    ],
    "props": [
      {
        "instanceId": "E01.P01",
        "name": "住院缴费通知单",
        "holder": "王秀兰",
        "hand": "right",
        "position": "胸前",
        "state": "持单"
      }
    ]
  }
}
```

#### 结束状态

```json
{
  "kind": "director_expected",
  "boundary": "end",
  "state": {
    "locationId": "location-hospital-ward-01",
    "continuityGroupId": "E01-HOSPITAL-1",
    "background": "县城医院普通病房",
    "light": "病房日光",
    "characters": [
      {
        "id": "character-wxl",
        "name": "王秀兰",
        "costumeId": "costume-wxl-01",
        "anchorId": "床沿",
        "position": "床沿",
        "screen": "left",
        "facing": "王建国",
        "gaze": "王建国",
        "pose": "站立"
      },
      {
        "id": "character-lgg",
        "name": "刘桂芬",
        "costumeId": "costume-lgg-01",
        "anchorId": "病床上",
        "position": "病床上",
        "screen": "right",
        "facing": "王秀兰",
        "gaze": "王秀兰",
        "pose": "站立"
      }
    ],
    "props": [
      {
        "instanceId": "E01.P01",
        "name": "住院缴费通知单",
        "holder": "王秀兰",
        "hand": "right",
        "position": "胸前",
        "state": "持单"
      }
    ]
  }
}
```

实际生成状态：null（等待真实生成回执）

### H. 质量检查结果

| 检查项              | 状态 | 说明                             |
| ------------------- | ---- | -------------------------------- |
| character_reference | PASS | 每位出镜人物均有身份参考图       |
| costume_reference   | PASS | 每位出镜人物均有固定服装参考图   |
| scene_reference     | PASS | 场景参考图已绑定                 |
| reference_media     | PASS | 必需素材均有真实媒体引用         |
| action_duplicate    | PASS | 动作已去重                       |
| action_actor        | PASS | 每个动作执行人均在本镜出镜人物中 |
| position_conflict   | PASS | 人物位置与画面左右证据完整       |
| gaze_conflict       | PASS | 人物视线目标有据                 |
| prop_state          | PASS | 道具实例和持有状态完整           |
| speaker             | PASS | 每句对白均有唯一说话人           |
| delivery            | PASS | 逐句核对画内外声与口型要求       |
| internal_notes      | PASS | 未发现内部备注或数据库字段       |
| duration            | PASS | 生成时长覆盖对白、动作和停顿     |
| dialogue_exact      | PASS | 本镜无对白                       |
| ending_state        | PASS | 导演预期初始和结束状态已保留     |

### I. 缺失素材及风险说明

- 普通水杯 · recommended · 允许以文字描述，未绑定图片仅记录风险
