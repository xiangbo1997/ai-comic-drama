import type { Browser, BrowserContext, Locator } from "playwright-core";
import {
  safeCreatorUrl,
  parseIdentityResponse,
  parseSubmission,
  type BrowserIdentity,
  type BrowserSubmission,
  type BrowserVerificationView,
  type BrowserVerificationAction,
} from "@/lib/short-video/browser";
import { invariant, SvError } from "@/lib/short-video/errors";
export type BrowserStorage = Awaited<
  ReturnType<BrowserContext["storageState"]>
>;
export type BrowserCaption = {
  title: string;
  text: string;
  hashtags: string[];
  aiGenerated: boolean;
  commercial: boolean;
};
export type BrowserLookup =
  | { status: "published"; postId: string; url: string; publishedAt: string }
  | { status: "processing" | "rejected" };
export interface CreatorDriver {
  login(): Promise<void>;
  pollLogin(): Promise<{
    identity: BrowserIdentity | null;
    frame: Buffer | null;
    challenge: boolean;
    confirming?: boolean;
    verification?: BrowserVerificationView;
    frameIssue?: "timeout" | "unavailable";
  }>;
  verify(input: BrowserVerificationAction): Promise<void>;
  prepare(
    file: string,
    caption: BrowserCaption,
    expectedId: string
  ): Promise<void>;
  saveDraft(): Promise<void>;
  publish(beforeClick: () => Promise<void>): Promise<BrowserSubmission>;
  lookup(postId: string, expectedId: string): Promise<BrowserLookup>;
  storage(): Promise<BrowserStorage>;
  close(): Promise<void>;
}
type Options = {
  storage?: BrowserStorage;
  fixtureOrigin?: string;
  executablePath?: string;
  chromiumSandbox?: boolean;
};
export async function createCreatorDriver(
  options: Options = {}
): Promise<CreatorDriver> {
  const { chromium } = await import("playwright-core");
  const fixture = options.fixtureOrigin ? new URL(options.fixtureOrigin) : null;
  // 测试入口只允许本机模拟站点；生产调用从不接受前端传入URL。
  invariant(
    !fixture ||
      (fixture.protocol === "http:" &&
        ["127.0.0.1", "localhost"].includes(fixture.hostname)),
    500,
    "INVALID_FIXTURE",
    "模拟站点必须在本机"
  );
  let browser: Browser;
  try {
    browser = await chromium.launch({
      headless: true,
      executablePath:
        options.executablePath ||
        process.env.SHORT_VIDEO_BROWSER_EXECUTABLE_PATH ||
        undefined,
      chromiumSandbox:
        options.chromiumSandbox ??
        process.env.SHORT_VIDEO_BROWSER_NO_SANDBOX !== "true",
    });
  } catch {
    throw new SvError(
      503,
      "BROWSER_UNAVAILABLE",
      "专用浏览器未就绪，请检查Chromium安装及运行账号的沙箱权限"
    );
  }
  let context: BrowserContext;
  try {
    context = await browser.newContext({
      storageState: options.storage,
      viewport: { width: 1280, height: 900 },
      acceptDownloads: false,
      permissions: [],
    });
  } catch {
    await browser.close();
    throw new SvError(
      503,
      "BROWSER_STATE_INVALID",
      "登录状态无法恢复，请重新扫码"
    );
  }
  await context.route("**/*", async (route) => {
    const request = route.request();
    let u: URL;
    try {
      u = new URL(request.url());
    } catch {
      return route.abort();
    }
    const localFixture = !!fixture && u.origin === fixture.origin;
    const privateHost =
      /^(localhost|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|0\.|\[|metadata\.)/i.test(
        u.hostname
      );
    if (
      !localFixture &&
      (privateHost || !["https:", "data:", "blob:"].includes(u.protocol))
    )
      return route.abort();
    if (
      request.isNavigationRequest() &&
      request.frame() === request.frame().page().mainFrame() &&
      !localFixture &&
      !safeCreatorUrl(u.href)
    )
      return route.abort();
    return route.continue();
  });
  context.on("page", async (popup) => {
    if (context.pages().length > 1) await popup.close().catch(() => {});
  });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  page.setDefaultNavigationTimeout(25000);
  let identity: BrowserIdentity | null = null;
  let loginStartedAt = 0;
  let scanTabClicked = false;
  let qrShown = false;
  let platformVerificationRequired = false;
  let notifyIdentity: ((i: BrowserIdentity) => void) | null = null;
  page.on("response", (response) => {
    const url = new URL(response.url());
    const ownOrigin = fixture
      ? url.origin === fixture.origin
      : url.hostname === "creator.douyin.com";
    if (
      ownOrigin &&
      response.ok() &&
      url.pathname === "/passport/web/check_qrconnect/"
    ) {
      void (async () => {
        if (Number(response.headers()["content-length"] || 0) > 1048576) return;
        const text = await response.text();
        if (Buffer.byteLength(text) > 1048576) return;
        const value = JSON.parse(text);
        if (value?.data?.error_code === 2046)
          platformVerificationRequired = true;
      })().catch(() => {});
    }
    if (
      !ownOrigin ||
      !response.ok() ||
      // 只认当前登录创作者自己的身份接口，避免关联账号/其他用户响应覆盖身份。
      ![
        "/aweme/v1/creator/pc/user/info/",
        ...(fixture ? ["/api/user/info"] : []),
      ].includes(url.pathname)
    )
      return;
    void (async () => {
      const size = Number(response.headers()["content-length"] || 0);
      if (size > 1048576) return;
      const parsed = parseIdentityResponse(await response.text());
      if (parsed) {
        platformVerificationRequired = false;
        identity = parsed;
        notifyIdentity?.(parsed);
      }
    })().catch(() => {});
  });
  const target = (pathname: string) =>
    fixture
      ? new URL(pathname, fixture.origin).href
      : `https://creator.douyin.com${pathname}`;
  const visible = async (locator: Locator) =>
    (await locator.count()) === 1 && (await locator.isVisible());
  async function single(locator: Locator, code: string, message: string) {
    invariant((await locator.count()) === 1, 409, code, message);
    return locator;
  }
  async function challenge() {
    return (
      platformVerificationRequired ||
      (await page
        .getByText(/请完成安全验证|拖动滑块|请完成下方验证|账号存在异常/)
        .first()
        .isVisible()
        .catch(() => false))
    );
  }
  const verificationPanel = () =>
    page.locator('[class*="second_verify_panel"]').filter({ visible: true });
  const codeInput = () =>
    verificationPanel()
      .locator(
        'input[placeholder*="验证码"], input[autocomplete="one-time-code"]'
      )
      .filter({ visible: true });
  const smsChoice = () =>
    verificationPanel()
      .getByText("接收短信验证码", { exact: true })
      .filter({ visible: true });
  const smsRequest = () =>
    verificationPanel()
      .getByText(/^(获取验证码|重新发送|重新获取|发送验证码)$/, { exact: true })
      .filter({ visible: true });
  async function verificationView(): Promise<BrowserVerificationView> {
    return {
      smsSelectable:
        (await visible(smsChoice())) && !(await visible(codeInput())),
      canRequestCode:
        (await visible(smsRequest())) && (await smsRequest().isEnabled()),
      canSubmitCode: await visible(codeInput()),
    };
  }
  async function assertIdentity(expectedId: string) {
    if (!identity) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          new Promise<BrowserIdentity>((resolve) => {
            notifyIdentity = resolve;
          }),
          new Promise<void>((resolve) => {
            timer = setTimeout(resolve, 3000);
          }),
        ]);
      } finally {
        if (timer) clearTimeout(timer);
        notifyIdentity = null;
      }
    }
    invariant(
      !(await challenge()),
      409,
      "BROWSER_CHALLENGE",
      "抖音要求本人验证，请在手机端处理或重新扫码"
    );
    invariant(
      identity,
      409,
      "BROWSER_LOGIN_REQUIRED",
      "未取得账号身份凭证，请重新扫码"
    );
    invariant(
      identity.id === expectedId,
      409,
      "BROWSER_ACCOUNT_CHANGED",
      "扫码账号与原绑定账号不一致，已停止本次操作"
    );
  }
  async function navigateVerified(pathname: string, expectedId: string) {
    identity = null;
    await page.goto(target(pathname), { waitUntil: "domcontentloaded" });
    await assertIdentity(expectedId);
  }
  async function configureAi() {
    const checkbox = page.getByRole("checkbox", {
      name: /AI生成|人工智能生成/,
    });
    if ((await checkbox.count()) === 1) {
      await checkbox.check();
      invariant(await checkbox.isChecked());
      return;
    }
    const declaration = page.getByRole("button", { name: /自主声明|作品声明/ });
    invariant(
      await visible(declaration),
      409,
      "AI_DISCLOSURE_UNAVAILABLE",
      "页面的AI声明控件未识别，未发布；请先核对适配器"
    );
    await declaration.click();
    await (
      await single(
        page.getByText("内容由AI生成", { exact: true }),
        "AI_DISCLOSURE_UNAVAILABLE",
        "未识别AI声明选项"
      )
    ).click();
    invariant(
      await page.getByRole("button", { name: /内容由AI生成/ }).isVisible(),
      409,
      "AI_DISCLOSURE_UNCONFIRMED",
      "无法确认AI声明已生效，未发布"
    );
  }
  return {
    async login() {
      loginStartedAt = Date.now();
      scanTabClicked = false;
      qrShown = false;
      platformVerificationRequired = false;
      try {
        await page.goto(target("/creator-micro/home"), {
          waitUntil: "domcontentloaded",
        });
      } catch {
        throw new SvError(
          503,
          "BROWSER_LOGIN_LOAD_FAILED",
          "抖音登录页面加载超时或网络不可达，请刷新扫码登录；未提交账号信息"
        );
      }
    },
    async pollLogin() {
      if (identity) return { identity, frame: null, challenge: false };
      if (await challenge()) {
        const panel = verificationPanel();
        const verification = await verificationView();
        let frame: Buffer | null = null;
        let frameIssue: "timeout" | "unavailable" | undefined;
        if (await visible(panel)) {
          try {
            // 平台字体或动画未就绪时截图可能超时；预览不能中断本人短信验证。
            frame = await panel.screenshot({
              type: "png",
              animations: "disabled",
              timeout: 1500,
              mask: [panel.locator("input")],
            });
          } catch (error) {
            frameIssue =
              error instanceof Error && error.name === "TimeoutError"
                ? "timeout"
                : "unavailable";
          }
        }
        return {
          identity: null,
          challenge: true,
          frame,
          ...(frameIssue ? { frameIssue } : {}),
          verification,
        };
      }
      // 登录组件会在首页加载后异步注入；每轮检查到出现再切换，不把装饰canvas当二维码。
      const qrTab = page
        .getByText("扫码登录", { exact: true })
        .filter({ visible: true });
      if (!scanTabClicked && (await qrTab.count()) === 1) {
        await qrTab.click({ timeout: 5000 });
        scanTabClicked = true;
      }
      const container = page
        .locator("#douyin_login_comp_scan_code_qrcode")
        .filter({ visible: true });
      const qr =
        (await container.count()) === 1
          ? container
          : page
              .locator(
                '[data-testid="login-qrcode"], [class*="qrcode" i] canvas, img[alt*="二维码"], [class*="qrcode" i] img'
              )
              .filter({ visible: true });
      if ((await qr.count()) === 1) {
        // 稳定id容器初始只有中心logo，异步取得二维码后才插入哈希类名IMG。
        const ready = await qr.evaluate((n) => {
          const r = n.getBoundingClientRect();
          if (r.width < 80 || r.height < 80) return false;
          if (n.tagName === "IMG") {
            const img = n as HTMLImageElement;
            return img.complete && img.naturalWidth >= 80;
          }
          if (n.tagName === "CANVAS")
            return (n as HTMLCanvasElement).width >= 80;
          const images = [...n.querySelectorAll("img")].filter((img) => {
            const rect = img.getBoundingClientRect();
            return (
              rect.width >= 80 &&
              rect.height >= 80 &&
              img.complete &&
              img.naturalWidth >= 80
            );
          });
          if (images.length === 1) return true;
          return getComputedStyle(n).backgroundImage !== "none";
        });
        if (ready) {
          try {
            const frame = await qr.screenshot({
              type: "png",
              animations: "disabled",
              timeout: 1500,
            });
            qrShown = true;
            return { identity: null, frame, challenge: false };
          } catch {
            // 扫码时二维码会被移除；预览取图失败后继续读取身份和验证回执。
            if (
              qrShown ||
              !loginStartedAt ||
              Date.now() - loginStartedAt < 90000
            )
              return {
                identity: null,
                frame: null,
                challenge: false,
                confirming: qrShown,
              };
          }
        }
      }
      invariant(
        // 首次取码期限不适用于扫码后的跳转/身份请求；总登录期限由队列统一校验。
        qrShown || !loginStartedAt || Date.now() - loginStartedAt < 90000,
        503,
        "BROWSER_QR_UNAVAILABLE",
        "抖音登录组件未在90秒内返回可用二维码，可能是网络或页面变化；请刷新扫码登录"
      );
      return {
        identity: null,
        frame: null,
        challenge: false,
        confirming: qrShown,
      };
    },
    async verify(input) {
      invariant(
        !identity && (await visible(verificationPanel())),
        409,
        "BROWSER_VERIFICATION_CHANGED",
        "抖音验证窗口已变化，请重新查看状态"
      );
      if (input.action === "start_sms") {
        invariant(
          !(await visible(codeInput())),
          409,
          "BROWSER_VERIFICATION_CHANGED",
          "短信验证已打开，请直接填写验证码"
        );
        await (
          await single(
            smsChoice(),
            "BROWSER_VERIFICATION_CHANGED",
            "未识别接收短信验证入口"
          )
        ).click({ timeout: 5000 });
      } else if (input.action === "request_sms") {
        invariant(
          (await visible(smsRequest())) && (await smsRequest().isEnabled()),
          409,
          "BROWSER_VERIFICATION_CHANGED",
          "请等待抖音允许重新发送验证码"
        );
        await (
          await single(
            smsRequest(),
            "BROWSER_VERIFICATION_CHANGED",
            "请等待抖音允许重新发送验证码"
          )
        ).click({ timeout: 5000 });
      } else {
        invariant(
          input.action === "submit_sms" && /^\d{4,8}$/.test(input.code || ""),
          422,
          "INVALID_VERIFICATION_CODE",
          "请输入短信验证码"
        );
        const field = await single(
          codeInput(),
          "BROWSER_VERIFICATION_CHANGED",
          "未识别短信验证码输入框"
        );
        // 只填写官方短信验证面板，不接受密码、手机号或通用浏览器输入。
        const submit = await single(
          verificationPanel()
            .getByText(/^(验证|确认验证|验证并登录|确定|确认|下一步)$/, {
              exact: true,
            })
            .filter({ visible: true }),
          "BROWSER_VERIFICATION_CHANGED",
          "未识别抖音验证提交按钮"
        );
        await field.fill(input.code!, { timeout: 5000 });
        await submit.click({ timeout: 5000 });
      }
    },
    async prepare(file, caption, expectedId) {
      invariant(
        caption.aiGenerated && !caption.commercial,
        409,
        "BROWSER_PAYLOAD_UNSUPPORTED",
        "浏览器通道仅支持明确AI声明的非商业作品"
      );
      await navigateVerified("/creator-micro/content/upload", expectedId);
      const fileInput = await single(
        page.locator(
          'input[type="file"][accept*="video"], input[type="file"][accept*=".mp4"]'
        ),
        "UPLOAD_CONTROL_CHANGED",
        "视频上传控件已变化，请核对页面后重试草稿验证"
      );
      await fileInput.setInputFiles(file);
      await page
        .getByText(/上传成功|重新上传|更换视频/)
        .first()
        .waitFor({ state: "visible", timeout: 120000 });
      invariant(
        !(await challenge()),
        409,
        "BROWSER_CHALLENGE",
        "上传过程需要本人验证，未发布"
      );
      await (
        await single(
          page.locator('input[placeholder*="标题"], input[aria-label*="标题"]'),
          "TITLE_CONTROL_CHANGED",
          "未识别唯一的标题输入框"
        )
      ).fill(caption.title);
      const editor = await single(
        page.locator(
          '[contenteditable="true"][data-placeholder*="简介"], [contenteditable="true"][data-placeholder*="描述"], [contenteditable="true"][role="textbox"]'
        ),
        "CAPTION_CONTROL_CHANGED",
        "未识别唯一的简介编辑器"
      );
      await editor.fill(
        [
          caption.text,
          ...caption.hashtags.map((t) => `#${t.replace(/^#/, "")}`),
        ]
          .filter(Boolean)
          .join("\n")
      );
      await configureAi();
      const publicRadio = await single(
        page.getByRole("radio", { name: "公开", exact: true }),
        "VISIBILITY_UNCONFIRMED",
        "未识别公开可见设置，未发布"
      );
      await publicRadio.check();
      invariant(await publicRadio.isChecked());
    },
    async saveDraft() {
      await (
        await single(
          page.getByRole("button", { name: /^(存草稿|保存草稿|暂存草稿)$/ }),
          "DRAFT_CONTROL_CHANGED",
          "未识别保存草稿按钮，未公开发布"
        )
      ).click();
      await page
        .getByText(/草稿已保存|保存成功|存草稿成功/)
        .first()
        .waitFor({ state: "visible" });
    },
    async publish(beforeClick) {
      invariant(
        !(await challenge()),
        409,
        "BROWSER_CHALLENGE",
        "发布前需要本人验证，未点击发布"
      );
      const button = await single(
        page.getByRole("button", { name: "发布", exact: true }),
        "PUBLISH_CONTROL_CHANGED",
        "未识别唯一发布按钮"
      );
      invariant(
        await button.isEnabled(),
        409,
        "PUBLISH_NOT_READY",
        "平台尚未允许发布，请核对上传和必填内容"
      );
      await beforeClick();
      const response = page
        .waitForResponse(
          (r) => {
            const u = new URL(r.url());
            return (
              (fixture
                ? u.origin === fixture.origin
                : u.hostname === "creator.douyin.com") &&
              /\/aweme\/create\/?$/.test(u.pathname) &&
              r.request().method() === "POST"
            );
          },
          { timeout: 60000 }
        )
        .catch(() => null);
      try {
        await button.click({ timeout: 10000 });
      } catch {
        await response;
        return { status: "unknown" };
      }
      const result = await response;
      return result
        ? parseSubmission(await result.json().catch(() => null))
        : { status: "unknown" };
    },
    async lookup(postId, expectedId) {
      invariant(/^\d{5,40}$/.test(postId));
      await navigateVerified("/creator-micro/content/manage", expectedId);
      const link = page.locator(
        `a[href="https://www.douyin.com/video/${postId}"]`
      );
      if ((await link.count()) !== 1) return { status: "processing" };
      const card = link.locator(
        'xpath=ancestor::*[@data-post-id or contains(@class,"card")][1]'
      );
      if ((await card.count()) !== 1) return { status: "processing" };
      if (await card.getByText(/审核不通过|发布失败/).count())
        return { status: "rejected" };
      if (!(await card.getByText("已发布", { exact: true }).count()))
        return { status: "processing" };
      const date = await card
        .locator("time[datetime]")
        .getAttribute("datetime")
        .catch(() => null);
      if (
        !date ||
        !/^\d{4}-\d\d-\d\dT.*(Z|[+-]\d\d:\d\d)$/.test(date) ||
        !Number.isFinite(Date.parse(date)) ||
        Date.parse(date) > Date.now()
      )
        return { status: "processing" };
      return {
        status: "published",
        postId,
        url: `https://www.douyin.com/video/${postId}`,
        publishedAt: new Date(date).toISOString(),
      };
    },
    storage: () => context.storageState({ indexedDB: true }),
    close: () => browser.close(),
  };
}
