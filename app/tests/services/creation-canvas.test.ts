import { expect, it, vi } from "vitest";

// 这些用例只覆盖画布文档解析。为避免引入持久化适配器时要求真实数据库，
// 将未执行的写入依赖桩掉，数据库集成覆盖另行在 PostgreSQL 套件运行。
vi.mock("@/lib/prisma", () => ({ prisma: {} }));
import {
  readConversationDraft,
  parseCanvasDraft,
} from "@/services/creation-canvas";
import { parseDirectorDecision } from "@/services/creation-director-decision";

const script =
  "## 第一场 大雪\n\n站台尽头，售票员把车票塞回她口袋。\n她：留着吧，我等下一趟。\n\n### 片尾字幕\n列车驶离。";
const reply = [
  "本轮仅讨论，未改动作品或提交制作。",
  "# 《雪夜》",
  "## 剧本初稿",
  "| 剧集数量 | 单集完结 |",
  "| 预计时长 | 约3分钟 |",
  "| 美术风格 | 现实主义 |",
  "# 一、完整单集剧本",
  script,
  "---",
  "# 二、人物资产档案",
  "## R01｜售票员",
  "穿着制服。",
  "## R02｜她",
  "没有行李。",
  "# 三、场景资产档案",
  "## S01｜站台",
  "雨棚。",
  "### 机位",
  "| S01-A | 远景 |",
  "# 四、道具资产档案",
  "| 编号 | 道具 | 外观 |",
  "|---|---|---|",
  "| P01 | 车票 | 红色 |",
  "### P01｜票面",
  "字迹模糊。",
  "# 五、资产汇总",
  "| **合计** | **4项** |",
  "下一步做图片。",
].join("\n");

it("从完整讨论稿逐字取得正文、分区档案和道具补充，跳过机位表和后续建议", () => {
  const draft = readConversationDraft(reply);
  expect(draft?.text).toBe(script);
  expect(draft?.brief).toMatchObject({
    title: "雪夜",
    seconds: 180,
    episodeCount: 1,
    style: "现实主义",
  });
  expect(draft?.assets.map((a) => a.name)).toEqual([
    "售票员",
    "她",
    "站台",
    "车票",
  ]);
  expect(draft?.assets.at(-1)?.description).toContain("字迹模糊");
  expect(draft?.assets.at(-1)?.description).not.toContain("下一步");
});
it.each([
  reply.replace("4项", "6项"),
  reply.replace("单集完结", "共十集"),
  reply.replace("R02｜她", "R02｜售票员"),
  reply.replace("完整单集剧本", "分镜规划"),
  "讨论：我将写一个单集剧本。",
])("不为不完整、多集或不匹配的文本提供直接保存入口 %#", (text) => {
  expect(readConversationDraft(text)).toBeUndefined();
});
it("不丢失长风格，写剧本没有授权附带档案，缺失档案也不部分落库", () => {
  const style = "写实，" + "自然光。".repeat(28);
  const draft = {
    brief: {
      title: "雪夜",
      seconds: 180,
      requirements: "她想留住站台最后的一班车。",
      style,
    },
    text: script,
    assets: [],
  };
  expect(parseCanvasDraft(draft, "script").brief.requirements).toContain(style);
  expect(() => parseCanvasDraft(draft, "script_assets")).toThrow();
  expect(() =>
    parseCanvasDraft(
      {
        ...draft,
        assets: [{ kind: "prop", name: "车票", description: "有折痕" }],
      },
      "script"
    )
  ).toThrow();
});
it.each([
  { episodeCount: 3 },
  { confidence: 0.5 },
  { scope: "named", names: ["小张"] },
  { canvas: null },
])("单集文字保存不能接收模糊、多集或局部制作参数 %#", (extra) => {
  expect(
    parseDirectorDecision(
      JSON.stringify({
        intent: "compose_canvas",
        canvas: "script_assets",
        confidence: 0.99,
        ...extra,
      }),
      "照上面定的来"
    ).intent
  ).toBe("clarify");
});
