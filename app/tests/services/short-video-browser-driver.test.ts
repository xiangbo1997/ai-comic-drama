import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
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
let scanned = false;
let smsRequests = 0;
let smsSubmissions = 0;
const blockedFonts = new Set<import("node:http").ServerResponse>();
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
    if (req.url === "/pending-font.woff2") {
      res.setHeader("content-type", "font/woff2");
      blockedFonts.add(res);
      res.on("close", () => blockedFonts.delete(res));
      return;
    }
    if (req.url === "/passport/web/check_qrconnect/") {
      res.setHeader("content-type", "application/json");
      return res.end(JSON.stringify({ data: { error_code: 2046 } }));
    }
    if (req.url === "/api/sms/request") {
      smsRequests++;
      return res.end("ok");
    }
    if (req.url === "/api/sms/verify") {
      let text = "";
      for await (const part of req) text += part;
      smsSubmissions++;
      loggedIn = text === "12345";
      return res.end("ok");
    }
    if (req.url === "/scanned") {
      res.setHeader("content-type", "application/json");
      return res.end(JSON.stringify(scanned));
    }
    if (
      ["/api/user/info", "/aweme/v1/creator/pc/user/info/"].includes(
        req.url || ""
      )
    ) {
      res.setHeader("content-type", "application/json");
      if (mode === "creator-identity")
        return res.end(
          loggedIn
            ? '{"status_code":0,"uid":7291234567890123456,"user_profile":{"nick_name":"当前创作者"}}'
            : "{}"
        );
      return res.end(JSON.stringify(loggedIn ? identity : {}));
    }
    if (req.url === "/api/account/info") {
      res.setHeader("content-type", "application/json");
      return res.end(
        JSON.stringify({ uid: "987654", nickname: "关联账号不作为本人身份" })
      );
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
    if (mode === "missing-qr" && !loggedIn)
      return res.end(
        '<div id="douyin_login_comp_scan_code_qrcode" style="width:140px;height:140px"><span>logo</span></div>'
      );
    if (["sms-verification", "sms-blocked-font"].includes(mode) && !loggedIn)
      return res.end(`${mode === "sms-blocked-font" ? "<style>@font-face{font-family:Delayed;src:url(/pending-font.woff2)}.second_verify_panel-fixture{font-family:Delayed}</style>" : ""}<div class="second_verify_panel-fixture" style="width:320px;height:220px;background:white">身份验证<button id="choice">接收短信验证码</button></div><input type="password" placeholder="不允许填写的密码"/><script>
        fetch('/passport/web/check_qrconnect/');
        document.querySelector('#choice').onclick=()=>{document.querySelector('.second_verify_panel-fixture').innerHTML='<h2>接收短信验证码</h2><input placeholder="请输入验证码" maxlength="5"/><button id="submit">验证</button><button id="resend">重新发送</button>';fetch('/api/sms/request',{method:'POST'});document.querySelector('#resend').onclick=()=>fetch('/api/sms/request',{method:'POST'});document.querySelector('#submit').onclick=()=>fetch('/api/sms/verify',{method:'POST',body:document.querySelector('.second_verify_panel-fixture input').value}).then(()=>fetch('/api/user/info'));};
      </script>`);
    if (["late-qr", "native-qr"].includes(mode) && !loggedIn)
      return res.end(`<html><body><canvas class="particles" width="120" height="120"></canvas><canvas class="qrcode" hidden width="120" height="120"></canvas><div id="login"></div><script>
      setTimeout(()=>{const b=document.createElement('button');b.textContent='扫码登录';b.onclick=()=>{const q=document.createElement('div');q.id='douyin_login_comp_scan_code_qrcode';q.style.cssText='width:140px;height:140px;${mode === "native-qr" ? "" : "background-image:url(data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6ZWQAAAAASUVORK5CYII=)"}';b.replaceWith(q);${mode === "native-qr" ? `setTimeout(()=>{const img=document.createElement('img');img.className='RhjdbXj8';img.width=140;img.height=140;img.src='data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%22140%22 height=%22140%22%3E%3Crect width=%22140%22 height=%22140%22/%3E%3C/svg%3E';q.append(img)},100);` : ""}};document.querySelector('#login').append(b)},100);
      </script></body></html>`);
    return res.end(`<html lang="zh-CN"><body>
      ${mode === "qr-blocked-font" ? "<style>@font-face{font-family:Delayed;src:url(/pending-font.woff2)}body{font-family:Delayed}</style><span>字体加载中</span>" : ""}
      ${mode === "challenge" ? "<p>请完成安全验证</p>" : ""}
      ${!loggedIn ? '<canvas data-testid="login-qrcode" width="120" height="120"></canvas>' : ""}
      <input type="file" accept="video/mp4" onchange="document.querySelector('#uploaded').hidden=false"/><p id="uploaded" hidden>上传成功</p>
      <input placeholder="请输入标题"/><div contenteditable="true" role="textbox" data-placeholder="添加作品简介"></div>
      ${mode !== "no-ai" ? '<label><input type="checkbox"/>内容由AI生成</label>' : ""}
      <label><input type="radio" name="visibility"/>公开</label>
      <button onclick="fetch('/api/draft',{method:'POST'}).then(()=>document.querySelector('#saved').hidden=false)">保存草稿</button><p hidden id="saved">草稿已保存</p>
      <button onclick="fetch('/api/aweme/create',{method:'POST'})">发布</button>
      <script>const identityPath='${mode === "creator-identity" ? "/aweme/v1/creator/pc/user/info/" : "/api/user/info"}';fetch(identityPath);${!loggedIn ? "setInterval(()=>fetch(identityPath),100)" : ""}${mode === "creator-identity" ? ";setInterval(()=>fetch('/api/account/info'),100)" : ""}</script>
      ${mode === "confirming-login" ? "<script>setInterval(()=>fetch('/scanned').then(r=>r.json()).then(v=>{if(v)document.querySelector('canvas')?.remove()}),50)</script>" : ""}
    </body></html>`);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
afterAll(async () => {
  for (const response of blockedFonts) response.destroy();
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
  it("二维码预览超时时仍继续轮询身份，不丢弃正在完成的扫码", async () => {
    loggedIn = false;
    mode = "qr-blocked-font";
    await using(async (d) => {
      await d.login();
      const state = await d.pollLogin();
      expect(state.identity).toBeNull();
      expect(state.frame).toBeNull();
      loggedIn = true;
      await expect
        .poll(async () => (await d.pollLogin()).identity?.id, {
          timeout: 20000,
        })
        .toBe("123456");
    });
  }, 30000);
  it("验证面板字体未加载导致截图超时也保留验证控件和同一浏览器", async () => {
    loggedIn = false;
    mode = "sms-blocked-font";
    smsRequests = 0;
    smsSubmissions = 0;
    await using(async (d) => {
      await d.login();
      await expect
        .poll(async () => (await d.pollLogin()).challenge, { timeout: 12000 })
        .toBe(true);
      const state = await d.pollLogin();
      expect(state.frame).toBeNull();
      expect(state.frameIssue).toBe("timeout");
      expect(state.verification?.smsSelectable).toBe(true);
      expect(smsRequests).toBe(0);
      await d.verify({ action: "start_sms" });
      await expect.poll(() => smsRequests).toBe(1);
      await d.verify({ action: "submit_sms", code: "12345" });
      await expect
        .poll(async () => (await d.pollLogin()).identity?.id)
        .toBe("123456");
    });
  }, 30000);
  it("2046即使没有安全提示文字也显示官方验证面板，只有明确本人动作才发送并提交短信", async () => {
    loggedIn = false;
    mode = "sms-verification";
    smsRequests = 0;
    smsSubmissions = 0;
    await using(async (d) => {
      await d.login();
      await expect.poll(async () => (await d.pollLogin()).challenge).toBe(true);
      const view = await d.pollLogin();
      expect(view.frame?.length).toBeGreaterThan(10);
      expect(view.verification?.smsSelectable).toBe(true);
      expect(smsRequests).toBe(0);
      await d.verify({ action: "start_sms" });
      await expect.poll(() => smsRequests).toBe(1);
      expect((await d.pollLogin()).verification?.canSubmitCode).toBe(true);
      expect((await d.pollLogin()).verification?.smsSelectable).toBe(false);
      await expect(
        d.verify({ action: "submit_sms", code: "password" })
      ).rejects.toMatchObject({ code: "INVALID_VERIFICATION_CODE" });
      expect(smsSubmissions).toBe(0);
      await d.verify({ action: "submit_sms", code: "12345" });
      await expect
        .poll(async () => (await d.pollLogin()).identity?.id)
        .toBe("123456");
      expect(smsSubmissions).toBe(1);
    });
  });
  it("登录控件延迟出现时仍能切换扫码，忽略隐藏二维码与装饰canvas", async () => {
    loggedIn = false;
    mode = "late-qr";
    await using(async (d) => {
      await d.login();
      await expect
        .poll(async () => (await d.pollLogin()).frame?.length, {
          timeout: 10000,
        })
        .toBeGreaterThan(10);
    });
  });
  it("真实登录组件的哈希类名码图加载后截图，插入前不把中心logo当二维码", async () => {
    loggedIn = false;
    mode = "native-qr";
    await using(async (d) => {
      await d.login();
      await expect
        .poll(async () => (await d.pollLogin()).frame?.length)
        .toBeGreaterThan(10);
    });
  });
  it("登录组件迟迟没有真实码图时返回明确超时原因", async () => {
    loggedIn = false;
    mode = "missing-qr";
    await using(async (d) => {
      await d.login();
      expect((await d.pollLogin()).frame).toBeNull();
      const time = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 91000);
      try {
        await expect(d.pollLogin()).rejects.toMatchObject({
          code: "BROWSER_QR_UNAVAILABLE",
        });
      } finally {
        time.mockRestore();
      }
    });
  });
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
  it("当前官方创作者回执结构在手机确认后识别且长ID不失真", async () => {
    loggedIn = false;
    mode = "creator-identity";
    await using(async (d) => {
      await d.login();
      expect((await d.pollLogin()).frame?.length).toBeGreaterThan(10);
      loggedIn = true;
      await expect
        .poll(async () => (await d.pollLogin()).identity)
        .toEqual({
          id: "7291234567890123456",
          name: "当前创作者",
        });
    });
  });
  it("二维码已出现超过90秒后扫码，等待身份期间不误判组件加载超时", async () => {
    loggedIn = false;
    scanned = false;
    mode = "confirming-login";
    await using(async (d) => {
      await d.login();
      expect((await d.pollLogin()).frame?.length).toBeGreaterThan(10);
      scanned = true;
      const time = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 120000);
      try {
        await expect.poll(async () => (await d.pollLogin()).frame).toBeNull();
        loggedIn = true;
        await expect
          .poll(async () => (await d.pollLogin()).identity?.id)
          .toBe("123456");
      } finally {
        time.mockRestore();
      }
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
