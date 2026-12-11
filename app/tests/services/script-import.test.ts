import { beforeEach, expect, it, vi } from "vitest";
import { chatCompletion } from "@/services/ai";
import {
  importProducerScript,
  validateImportedScriptResponse,
  splitImportSource,
} from "@/services/script-import";
vi.mock("@/services/ai", () => ({ chatCompletion: vi.fn() }));
const sourceText =
  "第一场 客厅 夜\n林秀兰端着蛋糕。Alex站在门旁，一言不发。\n林秀兰：今天不是你的生日吗？\nAlex摇头，走出房间。";
const reply = () => ({
  title: "生日",
  summary: "母亲与Alex在客厅相遇",
  characters: [
    {
      name: "林秀兰",
      aliases: [],
      gender: "",
      age: "",
      description: "端着蛋糕的人",
      sourceQuote: "林秀兰端着蛋糕",
    },
    {
      name: "Alex",
      aliases: [],
      gender: "",
      age: "",
      description: "站在门旁的人",
      sourceQuote: "Alex站在门旁",
    },
  ],
  warnings: [],
  scenes: [
    {
      startBlock: 1,
      endBlock: 3,
      description: "林秀兰双手托住蛋糕，Alex站在客厅门旁。",
      characters: ["林秀兰", "Alex"],
      shotType: "中景",
      durationSec: 7,
      actionBeat: "林秀兰抬头询问Alex",
      locationKey: "客厅",
    },
    {
      startBlock: 4,
      endBlock: 4,
      description: "Alex站在门边，面向房间外的走廊。",
      characters: ["Alex"],
      shotType: "近景",
      durationSec: 3,
      actionBeat: "Alex摇头后走出房间",
      locationKey: "客厅",
    },
  ],
});
beforeEach(() => vi.clearAllMocks());
it("导入保留全文、台词、无台词外文角色与逐镜来源，不走世界观创作", async () => {
  vi.mocked(chatCompletion).mockResolvedValue(JSON.stringify(reply()));
  const result = await importProducerScript({
    sourceText,
    style: "anime",
    aspectRatio: "9:16",
    durationSec: 90,
  });
  expect(result.worldview).toBe(sourceText);
  expect(result.importAnalysis?.characters.map((c) => c.name)).toEqual([
    "林秀兰",
    "Alex",
  ]);
  expect(result.scenes[0].dialogue).toBe("林秀兰：今天不是你的生日吗？");
  expect(result.scenes.at(-1)?.sourceEnd).toBe(sourceText.length);
  expect(result.importAnalysis?.sourceHash).toHaveLength(64);
  expect(result.durationSec).toBe(10);
});
it.each(["gap", "invented-character", "missing-character", "reordered"])(
  "拒绝不忠实的%s结果，不压缩重写通过",
  async (kind) => {
    const data = reply();
    if (kind === "gap") data.scenes[1].startBlock = 5;
    if (kind === "reordered") data.scenes.reverse();
    if (kind === "invented-character")
      data.characters[1].sourceQuote = "原文未出现的角色";
    if (kind === "missing-character") data.characters.pop();
    vi.mocked(chatCompletion).mockResolvedValue(JSON.stringify(data));
    expect(() =>
      validateImportedScriptResponse(JSON.stringify(data), {
        sourceText,
        style: "anime",
        aspectRatio: "9:16",
        durationSec: 90,
      })
    ).toThrow();
    expect(chatCompletion).not.toHaveBeenCalled();
  }
);
it("source blocks preserve original offsets including empty lines", () => {
  const text = "首场\r\n\r\nA：你好\n结尾";
  const blocks = splitImportSource(text);
  expect(blocks.map((b) => text.slice(b.start, b.end)).join("")).toBe(text);
});

const input = {
  sourceText,
  style: "anime",
  aspectRatio: "9:16" as const,
  durationSec: 90,
};
it.each([
  ["大特写·急推", "特写", "dolly_in"],
  ["中近景", "近景", undefined],
  ["medium shot", "中景", undefined],
])("兼容可识别景别%s并保留运镜", async (shot, expected, movement) => {
  const data = reply();
  data.scenes[0].shotType = shot!;
  vi.mocked(chatCompletion).mockResolvedValue(JSON.stringify(data));
  const result = await importProducerScript(input);
  expect(result.scenes[0].shotType).toBe(expected);
  expect(result.scenes[0].cameraMovement).toBe(movement);
  const messages = vi.mocked(chatCompletion).mock.calls[0][0];
  expect(messages[0].content).toContain("特写、近景、中景、全景、远景");
});
it("未知景别仍拒绝，错误定位到镜头且不泄漏模型正文", async () => {
  const data = reply();
  data.scenes[0].shotType = "PRIVATE_INVALID_VALUE";
  vi.mocked(chatCompletion).mockResolvedValue(JSON.stringify(data));
  expect(() =>
    validateImportedScriptResponse(JSON.stringify(data), input)
  ).toThrow("第1镜的shotType");
  expect(() =>
    validateImportedScriptResponse(JSON.stringify(data), input)
  ).not.toThrow("PRIVATE_INVALID_VALUE");
});
it("混合方案的标题不当作角色，动作标注与跨行引号台词不遗漏", async () => {
  const source = [
    "原创短剧：《生日》",
    "类型：家庭",
    "场景一：客厅",
    "林秀兰端着蛋糕。Alex站在门旁。",
    "林秀兰（不耐烦）：",
    "「今天不是你的生日吗？」",
    "Alex冷笑：你终于来了。",
    "旁白：",
    "「房间安静下来。」",
    "核心原则：保持连贯",
    "- 采用竖屏9:16构图。",
    "- 最后10秒：下一集悬念",
  ].join("\n");
  const data = reply();
  data.scenes = [{ ...data.scenes[0], startBlock: 1, endBlock: 12 }];
  vi.mocked(chatCompletion).mockResolvedValue(JSON.stringify(data));
  const result = await importProducerScript({ ...input, sourceText: source });
  expect(result.scenes[0].dialogue).toContain("林秀兰：今天不是你的生日吗？");
  expect(result.scenes[0].dialogue).toContain("Alex冷笑：你终于来了。");
  expect(result.scenes[0].narration).toBe("房间安静下来。");
  expect(result.worldview).toBe(source);
  expect(result.scenes[0].sourceEnd).toBe(source.length);
  expect(result.importAnalysis?.warnings.join(" ")).toContain("策划说明");
});
it("未知说话人的跨行台词仍阻止导入", async () => {
  const data = reply();
  data.scenes = [{ ...data.scenes[0], startBlock: 1, endBlock: 6 }];
  vi.mocked(chatCompletion).mockResolvedValue(JSON.stringify(data));
  expect(() =>
    validateImportedScriptResponse(JSON.stringify(data), {
      ...input,
      sourceText: sourceText + "\n陌生人：\n「不许走。」",
    })
  ).toThrow("陌生人");
});
it("跨镜的角色标注可接续台词，台词内冒号不误判成角色", async () => {
  const source = sourceText + "\n林秀兰：\n「他说：你来了。」";
  const data = reply();
  data.scenes[1].endBlock = 5;
  data.scenes.push({ ...data.scenes[1], startBlock: 6, endBlock: 6 });
  vi.mocked(chatCompletion).mockResolvedValue(JSON.stringify(data));
  const result = await importProducerScript({ ...input, sourceText: source });
  expect(result.scenes[2].dialogue).toBe("林秀兰：他说：你来了。");
});
it("保留模型明确填写的合法运镜，不用复合景别推断覆盖它", async () => {
  const data = reply();
  Object.assign(data.scenes[0], {
    shotType: "特写·急推",
    cameraMovement: "static",
  });
  vi.mocked(chatCompletion).mockResolvedValue(JSON.stringify(data));
  const result = await importProducerScript(input);
  expect(result.scenes[0].cameraMovement).toBe("static");
});
it("无效JSON提供可读报错", async () => {
  vi.mocked(chatCompletion).mockResolvedValue("invalid response");
  expect(() =>
    validateImportedScriptResponse("invalid response", input)
  ).toThrow("有效JSON");
});

it("简短且非空的画面描述保留原样并标记审阅，不因凑字数导致全篇失败", async () => {
  const data = reply();
  data.scenes[1].description = "Alex离开。";
  vi.mocked(chatCompletion).mockResolvedValue(JSON.stringify(data));
  const result = await importProducerScript(input);
  expect(result.scenes[1].description).toBe("Alex离开。");
  expect(result.importAnalysis?.warnings.join(" ")).toContain(
    "第2镜画面描述较简短"
  );
  expect(result.worldview).toBe(sourceText);
  const messages = vi.mocked(chatCompletion).mock.calls[0][0];
  expect(messages[0].content).toContain('"minLength":1');
  expect(messages[0].content).toContain('"maxLength":5000');
});
it.each([
  ["", "不能为空"],
  ["   ", "不能为空"],
  [null, "应为文本"],
  [undefined, "应为文本"],
  [{ private: "PRIVATE_CONTENT" }, "应为文本"],
  ["x".repeat(5001), "最多5000字"],
])(
  "无效描述拒绝并准确报原因，不再显示无关景别提示 %#",
  async (description, reason) => {
    const data = reply();
    Object.assign(data.scenes[1], { description });
    vi.mocked(chatCompletion).mockResolvedValue(JSON.stringify(data));
    const error = (() => {
      try {
        return validateImportedScriptResponse(JSON.stringify(data), input);
      } catch (e) {
        return e;
      }
    })();
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toContain(
      "第2镜的画面描述（description）"
    );
    expect((error as Error).message).toContain(reason);
    expect((error as Error).message).not.toContain("景别须为");
    expect(JSON.stringify(error)).not.toContain("PRIVATE_CONTENT");
    expect(error).toMatchObject({
      diagnostics: {
        version: 1,
        stage: "schema",
        issues: [expect.objectContaining({ path: "scenes.1.description" })],
      },
    });
    expect(chatCompletion).not.toHaveBeenCalled();
  }
);
it("schema错误诊断保存类型和长度，不保存模型内容", async () => {
  const data = reply();
  data.scenes[0].description = "  ";
  vi.mocked(chatCompletion).mockResolvedValue(JSON.stringify(data));
  const error = (() => {
    try {
      return validateImportedScriptResponse(JSON.stringify(data), input);
    } catch (e) {
      return e;
    }
  })();
  expect(error).toMatchObject({
    diagnostics: {
      issues: [
        {
          path: "scenes.0.description",
          code: "too_small",
          receivedType: "string",
          stringLength: 0,
          minimum: 1,
        },
      ],
    },
  });
});

const reviewed = (script = reply(), status = "approved") =>
  JSON.stringify({
    review: {
      status,
      summary: "已核对角色来源、画面和连续性",
      issues: status === "approved" ? [] : ["原稿仍有待确认情节"],
    },
    script,
  });
it("初稿描述缺失由审核员自动补全后重新校验，不抛给用户", async () => {
  const draft = reply();
  Object.assign(draft.scenes[1], { description: null });
  vi.mocked(chatCompletion)
    .mockResolvedValueOnce(JSON.stringify(draft))
    .mockResolvedValueOnce(reviewed());
  const artifact = await importProducerScript(input);
  expect(artifact.scenes[1].description).toBe(reply().scenes[1].description);
  expect(artifact.importAnalysis?.review).toMatchObject({
    status: "approved",
    rounds: 2,
    repaired: true,
  });
  expect(chatCompletion).toHaveBeenCalledTimes(2);
  expect(vi.mocked(chatCompletion).mock.calls[1][0][0].content).toContain(
    "独立"
  );
  expect(vi.mocked(chatCompletion).mock.calls[1][0][1].content).toContain(
    "应为文本"
  );
});
it("审核员新增无来源角色也必须修订，最多三次调用", async () => {
  const invalid = reply();
  invalid.characters[1].sourceQuote = "不存在的来源";
  vi.mocked(chatCompletion)
    .mockResolvedValueOnce(JSON.stringify(reply()))
    .mockResolvedValueOnce(reviewed(invalid))
    .mockResolvedValueOnce(reviewed());
  const artifact = await importProducerScript(input);
  expect(artifact.importAnalysis?.review).toMatchObject({
    status: "approved",
    rounds: 3,
  });
  expect(chatCompletion).toHaveBeenCalledTimes(3);
});
it("审核修订耗尽后保留待审阅稿，不伪造分镜或把内容问题当任务报错", async () => {
  const invalid = reply();
  Object.assign(invalid.scenes[1], { description: null });
  vi.mocked(chatCompletion)
    .mockResolvedValueOnce(JSON.stringify(invalid))
    .mockResolvedValue(reviewed(invalid));
  const artifact = await importProducerScript(input);
  expect(artifact.worldview).toBe(sourceText);
  expect(artifact.scenes).toEqual([]);
  expect(artifact.importAnalysis?.fidelityStatus).toBe("UNVERIFIED");
  expect(artifact.importAnalysis?.review).toMatchObject({
    status: "needs_review",
    rounds: 3,
  });
  expect(artifact.importAnalysis?.review?.rejectedDraft).toBeTruthy();
  expect(chatCompletion).toHaveBeenCalledTimes(3);
});
it("有效初稿仍须经过独立审核；待确认结论不会冒充通过", async () => {
  vi.mocked(chatCompletion)
    .mockResolvedValueOnce(JSON.stringify(reply()))
    .mockResolvedValueOnce(reviewed(reply(), "needs_review"));
  const artifact = await importProducerScript(input);
  expect(artifact.importAnalysis?.review?.status).toBe("needs_review");
  expect(artifact.scenes).toHaveLength(2);
  expect(chatCompletion).toHaveBeenCalledTimes(2);
});
it("审核员补全无冒号台词归属，必须引用邻近含角色名的原文", () => {
  const source = sourceText + "\n「我先走了。」";
  const data = {
    ...reply(),
    dialogueBindings: [
      { block: 5, character: "Alex", evidence: "Alex摇头，走出房间。" },
    ],
  };
  data.scenes[1].endBlock = 5;
  const artifact = validateImportedScriptResponse(JSON.stringify(data), {
    ...input,
    sourceText: source,
  });
  expect(artifact.scenes[1].dialogue).toBe("Alex：我先走了。");
  data.dialogueBindings[0].evidence = "凭空猜测";
  expect(() =>
    validateImportedScriptResponse(JSON.stringify(data), {
      ...input,
      sourceText: source,
    })
  ).toThrow("邻近原文依据");
});
it("字幕引号不当作角色台词或未归属口播", () => {
  const source = sourceText + "\n字幕：\n「下一集见。」";
  const data = reply();
  data.scenes[1].endBlock = 6;
  const artifact = validateImportedScriptResponse(JSON.stringify(data), {
    ...input,
    sourceText: source,
  });
  expect(artifact.importAnalysis?.warnings.join(" ")).not.toContain(
    "未标明说话人"
  );
  expect(artifact.scenes[1].dialogue).toBeNull();
});
it("亲属称谓可作为性别依据，无依据字段留空而不阻断整稿", () => {
  const source = "儿子Alex站在门旁。\nAlex：你好。";
  const data = reply();
  data.characters = [
    { ...data.characters[1], gender: "男", sourceQuote: "儿子Alex站在门旁。" },
  ];
  data.scenes = [
    { ...data.scenes[0], characters: ["Alex"], startBlock: 1, endBlock: 2 },
  ];
  expect(
    validateImportedScriptResponse(JSON.stringify(data), {
      ...input,
      sourceText: source,
    }).importAnalysis?.characters[0].gender
  ).toBe("男");
  data.characters[0].gender = "女";
  expect(
    validateImportedScriptResponse(JSON.stringify(data), {
      ...input,
      sourceText: source,
    }).importAnalysis?.characters[0].gender
  ).toBe("");
});
it("策划资料保留来源但不转成1秒占位镜头", () => {
  const source = "制作建议\n固定场景\n" + sourceText;
  const data = reply();
  data.scenes = data.scenes.map((s) => ({
    ...s,
    startBlock: s.startBlock + 2,
    endBlock: s.endBlock + 2,
  }));
  data.scenes.unshift({
    ...data.scenes[0],
    startBlock: 1,
    endBlock: 2,
    description: "策划参考资料，不是正片镜头。",
    characters: [],
    durationSec: 1,
    ...{ kind: "reference" },
  });
  const artifact = validateImportedScriptResponse(JSON.stringify(data), {
    ...input,
    sourceText: source,
  });
  expect(artifact.scenes).toHaveLength(2);
  expect(artifact.scenes[0].index).toBe(1);
  expect(artifact.durationSec).toBe(10);
  expect(artifact.importAnalysis?.sourceSections).toHaveLength(1);
  expect(artifact.worldview).toBe(source);
});
it("重新审核可沿用已保存候选，不重复生成初稿", async () => {
  vi.mocked(chatCompletion).mockResolvedValueOnce(reviewed());
  const artifact = await importProducerScript(input, undefined, {
    draftText: JSON.stringify(reply()),
  });
  expect(artifact.importAnalysis?.review).toMatchObject({
    status: "approved",
    rounds: 1,
  });
  expect(chatCompletion).toHaveBeenCalledTimes(1);
});
it("参考资料仅须来源范围与说明，不要求虚构景别和时长", () => {
  const source = "策划参考资料\n" + sourceText;
  const data = {
    ...reply(),
    scenes: [
      {
        kind: "reference",
        startBlock: 1,
        endBlock: 1,
        description: "原稿参考资料",
      },
      ...reply().scenes.map((s) => ({
        ...s,
        startBlock: s.startBlock + 1,
        endBlock: s.endBlock + 1,
      })),
    ],
  };
  const artifact = validateImportedScriptResponse(JSON.stringify(data), {
    ...input,
    sourceText: source,
  });
  expect(artifact.scenes).toHaveLength(2);
  expect(artifact.importAnalysis?.sourceSections).toHaveLength(1);
  expect(artifact.durationSec).toBe(10);
});
it("真实引用缺规范名时从原稿对齐，不能用编造引文绕过来源审核", () => {
  const data = reply();
  data.characters[1].sourceQuote = "林秀兰端着蛋糕";
  const artifact = validateImportedScriptResponse(JSON.stringify(data), input);
  expect(artifact.importAnalysis?.characters[1].sourceQuote).toContain("Alex");
  expect(sourceText).toContain(
    artifact.importAnalysis!.characters[1].sourceQuote
  );
  data.characters[1].sourceQuote = "编造的来源，不在原文";
  expect(() =>
    validateImportedScriptResponse(JSON.stringify(data), input)
  ).toThrow("Alex的来源引用不在原稿");
});
