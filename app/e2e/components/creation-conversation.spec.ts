import { expect, test } from "@playwright/test";
import type { CreationConversation } from "../../src/lib/creation-conversation";

for (const width of [375, 1440]) {
  test(`${width}px 恢复对话、后台状态和产物定位`, async ({ page }) => {
    await page.setViewportSize({ width, height: 860 });
    let failed = false;
    let submitted = false;
    let done = false;
    let releaseSubmit!: () => void;
    const submitDelay = new Promise<void>((resolve) => {
      releaseSubmit = resolve;
    });
    const data: CreationConversation = {
      run: null,
      turns: [],
      projects: [],
      nodes: [
        { id: "script", title: "完整剧本", type: "script" },
        {
          id: "storyboard:9",
          title: "第 9 集故事板",
          type: "storyboard",
          dependsOn: ["script"],
        },
      ],
    };
    await page.route("**/api/creation-agent/conversation**", async (route) => {
      if (route.request().method() === "POST") {
        const body = route.request().postDataJSON() as {
          requestId: string;
          message: string;
        };
        if (!failed) {
          failed = true;
          return route.fulfill({
            status: 503,
            json: { error: "暂时无法发送" },
          });
        }
        await submitDelay;
        submitted = true;
        data.turns = [
          { id: body.requestId, message: body.message, status: "processing" },
        ];
        return route.fulfill({ status: 202, json: { id: body.requestId } });
      }
      if (submitted && done)
        data.turns[0] = {
          ...data.turns[0],
          status: "ready",
          receipt: { text: "第 9 集分镜已保存。", nodeId: "storyboard:9" },
        };
      return route.fulfill({ json: data });
    });
    await page.goto("/creation-conversation.html");
    const panel = page.getByRole("region", { name: "Agent 对话" });
    const input = page.getByRole("textbox", { name: "输入制作指令" });
    if (width > 1000) {
      const handle = page.getByLabel("拖动对话窗口");
      const start = (await handle.boundingBox())!;
      const before = (await panel.boundingBox())!;
      await page.mouse.move(start.x + 20, start.y + 15);
      await page.mouse.down();
      await page.mouse.move(start.x - 175, start.y + 65, { steps: 6 });
      await page.mouse.up();
      expect((await panel.boundingBox())!.x).toBeLessThan(before.x - 120);
      await panel.getByRole("button", { name: "停靠到右侧" }).click();
      await expect(
        panel.getByRole("button", { name: "取消停靠" })
      ).toBeVisible();
    }
    await input.fill("第9集分镜");
    await panel.getByRole("button", { name: "发送", exact: true }).click();
    await expect(panel.getByRole("alert")).toContainText("暂时无法发送");
    await expect(input).toHaveValue("第9集分镜");
    await panel.getByRole("button", { name: "发送", exact: true }).click();
    await expect(
      panel.getByRole("button", { name: "正在发送…" })
    ).toBeDisabled();
    await input.fill("10集");
    releaseSubmit();
    await expect(
      panel.getByRole("button", { name: "正在处理…" })
    ).toBeDisabled();
    await expect(input).toHaveValue("10集");
    await panel.getByRole("button", { name: "收起对话" }).click();
    await expect(panel).toBeHidden();
    await page.reload();
    await expect(panel.getByText("第9集分镜")).toBeVisible();
    done = true;
    await expect(panel.getByText("第 9 集分镜已保存。")).toBeVisible();
    await panel.getByRole("button", { name: "在画布查看" }).click();
    await expect(
      page.getByRole("button", { name: "第 9 集故事板" })
    ).toHaveAttribute("aria-pressed", "true");
    if (width < 768) await expect(panel).toBeHidden();
  });
}
