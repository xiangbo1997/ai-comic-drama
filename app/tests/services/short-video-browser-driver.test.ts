import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  createCreatorDriver,
  type CreatorDriver,
} from "@/services/short-video/browser/driver";
let server: Server;
let origin: string;
let root: string;
let file: string;
let loggedIn = false;
let mode = "normal";
let submitted = 0;
let drafted = 0;
const identity = {
  data: { user: { uid: "123456", nickname: "隔离测试个人号" } },
};
const caption = {
  title: "原创测试",
  text: "下班了",
  hashtags: ["原创"],
  aiGenerated: true,
  commercial: false,
};
beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), "comic-browser-driver-"));
  file = path.join(root, "video.mp4");
  await writeFile(file, "local-fixture-only");
  server = createServer(async (req, res) => {
    res.setHeader("content-type", "text/html;charset=utf-8");
    if (req.url === "/api/user/info") {
      res.setHeader("content-type", "application/json");
      return res.end(JSON.stringify(loggedIn ? identity : {}));
    }
    if (req.url === "/api/aweme/create") {
      submitted++;
      res.setHeader("content-type", "application/json");
      return res.end(
        JSON.stringify({
          status_code: 0,
          data: { aweme: { aweme_id: "123456789" } },
        })
      );
    }
    if (req.url === "/api/draft") {
      drafted++;
      return res.end("ok");
    }
    if (req.url?.includes("/manage"))
      return res.end(
        `<article data-post-id="123456789"><a href="https://www.douyin.com/video/123456789">作品</a><span>${mode === "review" ? "审核中" : "已发布"}</span><time datetime="2026-11-23T12:00:00Z"></time></article><script>fetch('/api/user/info')</script>`
      );
    return res.end(`<html lang="zh-CN"><body>
      ${mode === "challenge" ? "<p>请完成安全验证</p>" : ""}
      ${!loggedIn ? '<canvas data-testid="login-qrcode" width="120" height="120"></canvas>' : ""}
      <input type="file" accept="video/mp4" onchange="document.querySelector('#uploaded').hidden=false"/><p id="uploaded" hidden>上传成功</p>
      <input placeholder="请输入标题"/><div contenteditable="true" role="textbox" data-placeholder="添加作品简介"></div>
      ${mode !== "no-ai" ? '<label><input type="checkbox"/>内容由AI生成</label>' : ""}
      <label><input type="radio" name="visibility"/>公开</label>
      <button onclick="fetch('/api/draft',{method:'POST'}).then(()=>document.querySelector('#saved').hidden=false)">保存草稿</button><p hidden id="saved">草稿已保存</p>
      <button onclick="fetch('/api/aweme/create',{method:'POST'})">发布</button>
      <script>fetch('/api/user/info');${!loggedIn ? "setInterval(()=>fetch('/api/user/info'),100)" : ""}</script>
    </body></html>`);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
afterAll(async () => {
  await new Promise<void>((r) => server.close(() => r()));
  await rm(root, { recursive: true, force: true });
});
async function driver() {
  return createCreatorDriver({
    fixtureOrigin: origin,
    executablePath:
      process.env.COMIC_TEST_BROWSER_EXECUTABLE ||
      "/root/.cache/ms-playwright/chromium_headless_shell-1228/chrome-headless-shell-linux64/chrome-headless-shell",
    chromiumSandbox: false,
  });
}
async function using(fn: (d: CreatorDriver) => Promise<void>) {
  const d = await driver();
  try {
    await fn(d);
  } finally {
    await d.close();
  }
}
describe("真实浏览器与本地模拟创作者站点", () => {
  it("扫码截图只返回二维码，收到明确身份后完成连接；支持加密前的状态快照", async () => {
    loggedIn = false;
    mode = "normal";
    await using(async (d) => {
      await d.login();
      expect((await d.pollLogin()).frame?.length).toBeGreaterThan(10);
      loggedIn = true;
      await expect
        .poll(async () => (await d.pollLogin()).identity?.id)
        .toBe("123456");
      expect((await d.pollLogin()).frame).toBeNull();
      expect(await d.storage()).toMatchObject({ cookies: [], origins: [] });
    });
  });
  it("上传与AI声明检查后只保存草稿，不点击发布", async () => {
    loggedIn = true;
    mode = "normal";
    drafted = 0;
    submitted = 0;
    await using(async (d) => {
      await d.prepare(file, caption, "123456");
      await d.saveDraft();
    });
    expect(drafted).toBe(1);
    expect(submitted).toBe(0);
  });
  it("不同账号和验证码均拒绝上传/发布；缺失AI声明停止", async () => {
    loggedIn = true;
    mode = "normal";
    submitted = 0;
    await using(async (d) => {
      await expect(d.prepare(file, caption, "999999")).rejects.toMatchObject({
        code: "BROWSER_ACCOUNT_CHANGED",
      });
    });
    mode = "challenge";
    await using(async (d) => {
      await d.login();
      expect((await d.pollLogin()).challenge).toBe(true);
      await expect(d.prepare(file, caption, "123456")).rejects.toMatchObject({
        code: "BROWSER_CHALLENGE",
      });
    });
    mode = "no-ai";
    await using(async (d) => {
      await expect(d.prepare(file, caption, "123456")).rejects.toMatchObject({
        code: "AI_DISCLOSURE_UNAVAILABLE",
      });
    });
    expect(submitted).toBe(0);
  });
  it("发布前回调可阻断点击；受理后仍需精确作品状态和发布时间才能公开确认", async () => {
    loggedIn = true;
    mode = "normal";
    submitted = 0;
    await using(async (d) => {
      await d.prepare(file, caption, "123456");
      await expect(
        d.publish(async () => {
          throw new Error("paused");
        })
      ).rejects.toThrow("paused");
      expect(submitted).toBe(0);
      let intent = false;
      expect(
        await d.publish(async () => {
          intent = true;
        })
      ).toEqual({ status: "accepted", postId: "123456789" });
      expect(intent).toBe(true);
      expect(submitted).toBe(1);
      mode = "review";
      expect(await d.lookup("123456789", "123456")).toEqual({
        status: "processing",
      });
      mode = "normal";
      expect(await d.lookup("123456789", "123456")).toMatchObject({
        status: "published",
        postId: "123456789",
        publishedAt: "2026-11-23T12:00:00.000Z",
      });
      expect(await d.lookup("999999", "123456")).toEqual({
        status: "processing",
      });
    });
  });
});
