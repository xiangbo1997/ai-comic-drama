import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  saveCreationClipLimit: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ auth: mocks.auth }));
vi.mock("@/services/creation-conversation", () => ({
  saveCreationClipLimit: mocks.saveCreationClipLimit,
  readCreationConversation: vi.fn(),
  submitCreationTurn: vi.fn(),
  submitTaskMessage: vi.fn(),
}));

import { PATCH, POST } from "@/app/api/creation-agent/conversation/route";

const request = (body: unknown, method = "PATCH") =>
  new NextRequest("http://localhost/api/creation-agent/conversation", {
    method,
    body: JSON.stringify(body),
  });

beforeEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
  mocks.auth.mockResolvedValue({ user: { id: "owner", status: "ACTIVE" } });
  mocks.saveCreationClipLimit.mockResolvedValue(true);
});

describe("creation-agent conversation PATCH", () => {
  it("未登录返回 401", async () => {
    mocks.auth.mockResolvedValue(null);
    const response = await PATCH(
      request({ runId: "run", clipSec: 15, previous: 15 })
    );
    expect(response.status).toBe(401);
    expect(mocks.saveCreationClipLimit).not.toHaveBeenCalled();
  });

  it("参数不合法返回 400", async () => {
    const response = await PATCH(
      request({ runId: "run", clipSec: 31, previous: 15 })
    );
    expect(response.status).toBe(400);
    expect(mocks.saveCreationClipLimit).not.toHaveBeenCalled();
  });

  it("保存成功返回新的段长", async () => {
    const response = await PATCH(
      request({ runId: "run", clipSec: 20, previous: 15 })
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ clipSec: 20 });
    expect(mocks.saveCreationClipLimit).toHaveBeenCalledWith(
      "owner",
      "run",
      20,
      15
    );
  });

  it("版本冲突返回 409", async () => {
    mocks.saveCreationClipLimit.mockResolvedValue(false);
    const response = await PATCH(
      request({ runId: "run", clipSec: 20, previous: 15 })
    );
    expect(response.status).toBe(409);
  });

  it("保存服务异常返回结构化 503，便于前端重试", async () => {
    mocks.saveCreationClipLimit.mockRejectedValue(
      new Error("database unavailable")
    );
    const response = await PATCH(
      request({ runId: "run", clipSec: 20, previous: 15 })
    );
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      error: "暂时无法保存段长设置，请刷新后重试。",
    });
  });

  it("创作 Agent 关闭时拒绝新消息但不影响历史读取", async () => {
    vi.stubEnv("CREATION_AGENT_ENABLED", "0");
    const response = await POST(
      request(
        {
          thread: "new",
          requestId: "00000000-0000-4000-8000-000000000001",
          message: "继续",
        },
        "POST"
      )
    );
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "创作 Agent 已关闭" });
  });
});

it("消息保存失败对作者隐藏数据库异常", async () => {
  const { submitCreationTurn } =
    await import("@/services/creation-conversation");
  vi.mocked(submitCreationTurn).mockRejectedValueOnce(
    Error("Prisma: database error secret")
  );
  const response = await POST(
    request(
      { thread: "new", message: "写吧", requestId: crypto.randomUUID() },
      "POST"
    )
  );
  expect(response.status).toBe(409);
  expect(await response.text()).not.toContain("secret");
});

it("任务中消息按独立协议接收，拒绝夹带操作、改模型及超过上限的补充", async () => {
  mocks.auth.mockResolvedValue({ user: { id: "current", status: "ACTIVE" } });
  const { submitTaskMessage, submitCreationTurn } =
    await import("@/services/creation-conversation");
  const data = {
    thread: "new",
    sessionId: crypto.randomUUID(),
    message: "保留逆光",
    requestId: crypto.randomUUID(),
    during: { turnId: crypto.randomUUID(), mode: "supplement" },
  };
  vi.mocked(submitTaskMessage).mockResolvedValue({ id: "received" });
  expect((await POST(request(data, "POST"))).status).toBe(202);
  expect(submitTaskMessage).toHaveBeenCalledWith("current", data);
  for (const other of [
    { control: "confirm_quote" },
    { modelId: "custom" },
    { message: "长".repeat(601) },
  ]) {
    expect((await POST(request({ ...data, ...other }, "POST"))).status).toBe(
      400
    );
  }
  expect(submitTaskMessage).toHaveBeenCalledTimes(1);
  expect(submitCreationTurn).not.toHaveBeenCalled();
});

it("分镜委托和问答各自限流，作者可以继续补充但不能无限发送", async () => {
  const { submitTaskMessage, submitCreationTurn } =
    await import("@/services/creation-conversation");
  mocks.auth.mockResolvedValue({ user: { id: "live", status: "ACTIVE" } });
  vi.mocked(submitCreationTurn).mockResolvedValue({ id: "started" });
  vi.mocked(submitTaskMessage).mockResolvedValue({ id: "received" });
  const turnId = crypto.randomUUID();
  const send = (mode?: string) =>
    POST(
      request(
        {
          thread: "new",
          requestId: crypto.randomUUID(),
          message: "场景",
          ...(mode && { during: { mode, turnId } }),
        },
        "POST"
      )
    );
  for (const mode of [undefined, "ask", "supplement"]) {
    for (let i = 0; i < 3; i++) expect((await send(mode)).status).toBe(202);
    expect((await send(mode)).status).toBe(429);
  }
  expect(submitCreationTurn).toHaveBeenCalledTimes(3);
  expect(submitTaskMessage).toHaveBeenCalledTimes(6);
});
