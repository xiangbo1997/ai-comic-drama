import { describe, expect, it } from "vitest";
import {
  emptyVideoBoardDocument,
  videoBoardCardSchema,
  videoBoardDocumentSchema,
  type VideoBoardReference,
} from "@/lib/video-board";
import {
  videoBoardDirectionIssue,
  videoBoardShotSections,
  type VideoBoardDirection,
} from "@/lib/video-board-direction";
import { emptyTimedDocument, parseBoardTable } from "@/lib/timed-storyboard";
import { storyboardVideoCards } from "@/lib/video-board-file";
import { videoBoardInputCheck } from "@/lib/video-board-generation";
import { compileVideoBoardPrompt } from "@/lib/video-board-references";
import { assertVideoBoardOptimization } from "@/lib/video-board-optimize";

const references: VideoBoardReference[] = [
  {
    id: "actor",
    name: "林昭",
    alias: "@林昭-1",
    kind: "character",
    type: "image",
    mediaId: "a",
  },
  {
    id: "scene",
    name: "渡口",
    alias: "@渡口-1",
    kind: "location",
    type: "image",
    mediaId: "s",
  },
  {
    id: "prop",
    name: "钥匙",
    alias: "@钥匙-1",
    kind: "prop",
    type: "image",
    mediaId: "p",
  },
  {
    id: "voice",
    name: "林昭",
    alias: "@使用林昭的声音",
    type: "voice",
    voiceId: "v",
  },
];
const prompt =
  "渡口\n分镜1（3秒）：@林昭-1 在 @渡口-1 等人。\n分镜2（5秒）：手里攥着 @钥匙-1。";
const direction: VideoBoardDirection = {
  shots: [
    {
      intent: "等待",
      blocking: "左侧望向江面",
      axis: "A",
      seconds: 3,
      referenceIds: ["actor", "scene"],
    },
    {
      props: "压在手心",
      size: "特写",
      position: "俯视",
      lens: "85mm",
      movement: "缓推",
      seconds: 5,
      referenceIds: ["prop"],
    },
  ],
};
const defaults = emptyVideoBoardDocument().defaults;
const card = {
  ...defaults,
  id: "card",
  title: "渡口",
  prompt,
  references,
  sourceSceneIds: [],
};

describe("视频画板逐镜导演设置", () => {
  it("旧卡或未输入指令时不改编译结果，保存读取保持逐镜设置", () => {
    expect(videoBoardCardSchema.parse(card)).toEqual(card);
    const old = compileVideoBoardPrompt(prompt, references);
    expect(
      compileVideoBoardPrompt(prompt, references, {
        direction: { shots: [{}] },
      })
    ).toEqual(old);
    const next = videoBoardDocumentSchema.parse({
      ...emptyVideoBoardDocument(),
      cards: [{ ...card, direction }],
    });
    expect(next.cards[0].direction).toEqual(direction);
    expect(
      videoBoardCardSchema.safeParse({
        ...card,
        direction: { shots: [{ cameraTypo: "手持" }] },
      }).success
    ).toBe(false);
  });

  it("镜头参考图随起画图和前卡占位重排，正文标记位置、图数及音色不受影响", () => {
    const compiled = compileVideoBoardPrompt(prompt, references, {
      direction,
      startImageReferenceId: "prop",
    });
    expect(compiled.sourcePrompt).toBe(prompt);
    expect(compiled.submissionPrompt).toContain(
      "镜头1：3秒；本镜参考[图2][图3]；轴线A 侧"
    );
    expect(compiled.submissionPrompt).toContain("镜头2：5秒；本镜参考[图1]");
    expect(compiled.submissionPrompt).toContain("焦段：85mm");
    expect(compiled.occurrences[0].start).toBe(prompt.indexOf("@林昭"));
    expect(compiled.attachments).toHaveLength(3);
    const previous = compileVideoBoardPrompt(prompt, references, {
      direction,
      slotOffset: 1,
    });
    expect(previous.submissionPrompt).toContain("本镜参考[图4]");
    const copied = [
      ...references,
      { ...references[2], id: "prop-copy", alias: "@钥匙-2" },
    ];
    const dedup = { shots: [{ referenceIds: ["prop", "prop-copy"] }] };
    const connected = compileVideoBoardPrompt(prompt, copied, {
      direction: dedup,
    });
    expect(connected.attachments).toHaveLength(3);
    expect(connected.compiledPrompt).toMatch(/本镜参考\[图3\]$/u);
    expect(
      videoBoardInputCheck(
        { ...card, references: copied, direction: dedup },
        connected,
        { protocol: "muse2api", model: "muse-video" }
      ).issue
    ).toBeNull();
  });

  it("预检拦截失效图片、音色冒充图片、手写图号及超时，草稿仍可保存", () => {
    for (const id of ["missing", "voice"]) {
      const draft = videoBoardCardSchema.parse({
        ...card,
        direction: { shots: [{ referenceIds: [id] }] },
      });
      const compiled = compileVideoBoardPrompt(prompt, references, draft);
      expect(videoBoardInputCheck(draft, compiled).issue).toContain(
        "清除失效关联"
      );
    }
    expect(
      videoBoardDirectionIssue(
        { shots: [{ blocking: "@林昭-1" }] },
        8,
        references
      )
    ).toContain("勾选素材");
    expect(
      videoBoardDirectionIssue({ shots: [{ props: "[图3]" }] }, 8, references)
    ).toContain("勾选素材");
    expect(videoBoardDirectionIssue(direction, 6, references)).toContain(
      "超过这一段的 6 秒"
    );
    expect(videoBoardDirectionIssue(direction, 8, references)).toBeNull();
    expect(
      videoBoardDirectionIssue(
        { shots: [{ seconds: 2.6 }, { seconds: 5.4 }] },
        8,
        references
      )
    ).toBeNull();
    expect(
      videoBoardDirectionIssue(
        { shots: [{ seconds: 8 }, { size: "近景" }] },
        8,
        references
      )
    ).toContain("留出时间");
  });

  it("识别截图分镜格式和时间区间标题，优化仅允许追加并保留原始数字和引用", () => {
    expect(videoBoardShotSections(prompt)).toHaveLength(2);
    expect(
      videoBoardShotSections("场景说明\n镜头 1（0–3秒）\n近景\n镜头二：特写")
    ).toEqual(["镜头 1（0–3秒）\n近景", "镜头二：特写"]);
    expect(() =>
      assertVideoBoardOptimization(prompt, prompt + "慢推。", references)
    ).not.toThrow();
    expect(() =>
      assertVideoBoardOptimization(
        prompt,
        prompt.replace("5秒", "6秒"),
        references
      )
    ).toThrow();
  });

  it("带导演稿的分镜转入画板后，正文和可编辑镜头各保留一份，状态限于本镜入画对象", () => {
    const document = {
      ...emptyTimedDocument,
      boards: parseBoardTable(
        "集,场次,场景,开始,结束,画面\n1,1,渡口,0,5,林昭抬起右手。"
      ),
    };
    const shot = document.boards[0].scenes[0].segments[0].shots[0];
    expect(
      storyboardVideoCards(document, defaults)[0].direction
    ).toBeUndefined();
    shot.speaker = "林昭";
    shot.dialogue = "钥匙在我这里。";
    shot.camera = "横移跟拍";
    shot.direction = {
      intent: "交代线索",
      framingReason: "突出手势",
      role: "detail",
      focus: "掌心",
      cameraPosition: "平视",
      axisSide: "A",
      performance: "缓慢握拳",
      performanceMs: 1800,
      pauseMs: 200,
      cut: "转向对方",
      characters: [{ name: "林昭", framing: "左前景" }],
      props: ["钥匙"],
    };
    shot.stateBefore = {
      characters: [
        {
          name: "林昭",
          position: "门边",
          facing: "向右",
          gaze: "看对岸",
          pose: "站立",
        },
      ],
      props: [
        { name: "钥匙", holder: "林昭", position: "手心", state: "握紧" },
        { name: "茶杯", holder: null, position: "窗台", state: "静止" },
      ],
      light: "侧光",
      background: "河岸",
    };
    shot.stateAfter = {
      ...shot.stateBefore,
      props: [{ name: "钥匙", holder: null, position: "桌面", state: "落下" }],
    };
    const imported = videoBoardCardSchema.parse(
      storyboardVideoCards(document, defaults)[0]
    );
    expect(imported.prompt).toContain("林昭：钥匙在我这里。");
    expect(imported.prompt).not.toContain("横移跟拍");
    const result = compileVideoBoardPrompt(
      imported.prompt,
      imported.references,
      imported
    );
    expect(result.submissionPrompt).toContain("门边，向右，看对岸");
    expect(result.submissionPrompt).toContain(
      "林昭持有，手心，握紧 镜末桌面，落下"
    );
    expect(result.submissionPrompt).toContain("运镜：横移跟拍");
    expect(result.submissionPrompt).toContain("切点与衔接：转向对方");
    expect(result.submissionPrompt).not.toContain("茶杯");
  });
});
