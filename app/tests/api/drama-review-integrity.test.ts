import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { PATCH } from "@/app/api/projects/[id]/drama-script/[scriptId]/route";

vi.mock("@/lib/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/prisma", () => ({
  prisma: { shortDramaScript: { findFirst: vi.fn(), update: vi.fn() } },
}));

const storedDoc = {
  filmTitle: "旧片名",
  worldview: "母亲重开老店",
  scenes: [{ index: 1, description: "母亲握着蛋糕盒" }],
  hookReview: { status: "PASS", pass: true, inputFingerprint: "client-hash" },
  marketResearch: { version: 1, analysis: { status: "READY" } },
};
const patch = (body: unknown) =>
  PATCH(
    new NextRequest("http://localhost/api/projects/p1/drama-script/s1", {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: "p1", scriptId: "s1" }) }
  );

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(auth).mockResolvedValue({ user: { id: "owner" } } as never);
  vi.mocked(prisma.shortDramaScript.findFirst).mockResolvedValue({
    id: "s1",
    scriptDoc: storedDoc,
  } as never);
  vi.mocked(prisma.shortDramaScript.update).mockResolvedValue({
    id: "s1",
  } as never);
});

describe("短剧编辑派生报告完整性独立回归", () => {
  it("客户端修改正文时不能写入自报PASS或伪造研究快照", async () => {
    expect((await patch({ scriptDoc: storedDoc })).status).toBe(200);
    const data = vi.mocked(prisma.shortDramaScript.update).mock.calls[0][0]
      .data;
    expect(data.scriptDoc).toEqual({
      filmTitle: storedDoc.filmTitle,
      worldview: storedDoc.worldview,
      scenes: storedDoc.scenes,
    });
    expect(data.version).toEqual({ increment: 1 });
  });

  it("只改元信息也清除旧报告，且实际正文同步新元信息", async () => {
    expect(
      (await patch({ filmTitle: "新片名", worldview: "母亲夺回经营权" })).status
    ).toBe(200);
    const data = vi.mocked(prisma.shortDramaScript.update).mock.calls[0][0]
      .data;
    expect(data.scriptDoc).toEqual({
      filmTitle: "新片名",
      worldview: "母亲夺回经营权",
      scenes: storedDoc.scenes,
    });
    expect(storedDoc.hookReview.pass).toBe(true);
    expect(storedDoc.filmTitle).toBe("旧片名");
  });

  it("元信息与正文一起提交也不能夹带派生通过结论", async () => {
    expect(
      (await patch({ genre: "家庭逆袭", scriptDoc: storedDoc })).status
    ).toBe(200);
    const data = vi.mocked(prisma.shortDramaScript.update).mock.calls[0][0]
      .data;
    expect(data.scriptDoc).toMatchObject({ genre: "家庭逆袭" });
    expect(data.scriptDoc).not.toHaveProperty("hookReview");
    expect(data.scriptDoc).not.toHaveProperty("marketResearch");
  });

  it("无权或未登录的请求不能修改稿件或派生报告", async () => {
    vi.mocked(prisma.shortDramaScript.findFirst).mockResolvedValue(null);
    expect((await patch({ scriptDoc: storedDoc })).status).toBe(404);
    expect(prisma.shortDramaScript.update).not.toHaveBeenCalled();
    vi.mocked(auth).mockResolvedValue(null as never);
    expect((await patch({ scriptDoc: storedDoc })).status).toBe(401);
    expect(prisma.shortDramaScript.update).not.toHaveBeenCalled();
  });
});
