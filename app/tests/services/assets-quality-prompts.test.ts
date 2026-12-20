import { expect, it, vi } from "vitest";
import { buildAssetVisualPrompt } from "@/services/assets/generation";

vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("@/lib/ai-config", () => ({ getUserImageConfig: vi.fn() }));
vi.mock("@/lib/system-config", () => ({ getSystemConfigs: vi.fn() }));

it("独立复核：道具主图保持单物件，不混入手和人物", () => {
  const prompt = buildAssetVisualPrompt(
    "prop",
    "唯一钥匙",
    { material: "黄铜" },
    "主参考",
    {},
    false
  );
  expect(prompt).toContain("单物件");
  expect(prompt).toContain("没有手、没有人物");
  expect(prompt).toContain("准确文字由后期排版");
});

it.each([
  ["手机", "体检预约成功"],
  ["体检预约单", "到院时间：周五上午九点"],
])("道具 %s 的主参考把明确文字放在朝向镜头的可见面上", (name, displayText) => {
  const prompt = buildAssetVisualPrompt(
    "prop",
    name,
    { displayText },
    "主参考",
    {},
    false,
    "完整物件"
  );
  expect(prompt).toContain("带文字的可见面正对镜头");
  expect(prompt).toContain(`道具可见文字：${JSON.stringify(displayText)}`);
  expect(prompt).toContain("不添加原文之外的文字");
  expect(prompt).toContain("没有手、没有人物");
  expect(prompt).not.toContain("准确文字由后期排版");
});

it("角色及派生道具不套用主参考的可见文字专用指令", () => {
  const character = buildAssetVisualPrompt(
    "character",
    "林秀兰",
    { displayText: "体检预约成功" },
    "主参考",
    {},
    false
  );
  const derived = buildAssetVisualPrompt(
    "prop",
    "手机",
    { displayText: "体检预约成功" },
    "侧面细节",
    { intent: "prop-view", view: "侧面按键" },
    true
  );
  expect(character).toContain("默认造型主参考");
  expect(character).not.toContain("带文字的可见面正对镜头");
  expect(derived).toContain("侧面按键");
  expect(derived).not.toContain("带文字的可见面正对镜头");
});
it("独立复核：持握尺度衍生允许明确接触，且不再同时要求无手", () => {
  const prompt = buildAssetVisualPrompt(
    "prop",
    "唯一钥匙",
    { material: "黄铜" },
    "持握尺度",
    { axis: "持握尺度", description: "左手拇指和食指握住钥匙柄" },
    true
  );
  expect(prompt).toContain("左右手");
  expect(prompt).toContain("接触点");
  expect(prompt).not.toContain("没有手、没有人物");
  expect(prompt).toContain("没有人物参考时");
  expect(prompt).toContain("不虚构已确认的人物身份");
});
it("独立复核：普通破损道具变体不会自动放开人物输入", () => {
  const prompt = buildAssetVisualPrompt(
    "prop",
    "唯一钥匙",
    {},
    "折断状态",
    { condition: "折断" },
    true
  );
  expect(prompt).toContain("没有手、没有人物");
  expect(prompt).toContain("只改变指定的变体轴");
});

it("历史创作资产中的道具说明不作为应绘制的文字，单独填写的文字原样保留", () => {
  const description = "剧情道具：账本";
  const prompt = (displayText: string) =>
    buildAssetVisualPrompt(
      "prop",
      "账本",
      { source: "creation_agent", description, displayText },
      "主参考",
      {},
      false
    );
  expect(prompt(description)).toContain(description);
  expect(prompt(description)).not.toContain("displayText");
  expect(prompt(description)).not.toContain("道具可见文字：");
  expect(prompt("收款人 林建平")).toContain('道具可见文字："收款人 林建平"');
});
