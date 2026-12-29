import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  raw: vi.fn<
    (strings: TemplateStringsArray, ...values: unknown[]) => Promise<unknown[]>
  >(),
  execute: vi.fn(),
  generate: vi.fn(),
  lock: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    $queryRaw: mocks.raw,
    $executeRaw: mocks.execute,
    $transaction: (work: (db: unknown) => unknown) =>
      work({ $queryRaw: mocks.raw, $executeRaw: mocks.lock }),
  },
}));
vi.mock("@/lib/ai-config", () => ({ getUserVideoConfig: vi.fn() }));
vi.mock("@/lib/credits", () => ({
  chargeCredits: vi.fn(),
  refundCredits: vi.fn(),
}));
vi.mock("@/lib/content-safety", () => ({
  contentSafetyMiddleware: vi.fn(),
}));
vi.mock("@/lib/system-config", () => ({ getVideoTierCosts: vi.fn() }));
vi.mock("@/services/assets/shot-video", () => ({
  generatePrivateShotVideo: mocks.generate,
  resolveAssetVideoModel: vi.fn(),
}));
vi.mock("@/services/video-board-store", () => ({
  lockVideoBoard: vi.fn(),
  readVideoBoardRow: vi.fn(),
  requireVideoBoardProject: vi.fn(),
  validateVideoBoardReferences: vi.fn(),
}));
vi.mock("@/services/video-board-media", () => ({
  resolveVideoBoardImage: vi.fn(),
}));
import { runOneVideoBoardGeneration } from "@/services/video-board-generation";

function claimQuery() {
  const calls = mocks.raw.mock.calls.filter(([strings]) =>
    strings.join("?").includes("SET status='PROCESSING'")
  );
  expect(calls).toHaveLength(1);
  const [strings, ...values] = calls[0];
  return { sql: strings.join("?"), values };
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.raw.mockResolvedValue([]);
});

describe("视频画板按项目领取候选", () => {
  it.each([undefined, {}])("未传项目时兼容全局领取：%j", async (options) => {
    expect(await runOneVideoBoardGeneration(options)).toBe(false);
    const { sql, values } = claimQuery();
    expect(sql).toContain(
      "WHERE c.status='QUEUED' AND COALESCE(a.running,0)<2"
    );
    expect(sql).toContain(
      "ORDER BY COALESCE(a.running,0),a.recent NULLS FIRST"
    );
    expect(sql).toContain("FOR UPDATE OF c SKIP LOCKED LIMIT 1");
    expect(mocks.lock).toHaveBeenCalledTimes(1);
    expect(values).toEqual([expect.any(String), null, null]);
    expect(mocks.generate).not.toHaveBeenCalled();
  });

  it.each(["project-target", "", "project' OR 1=1 --"])(
    "项目过滤在原子领取中绑定参数，不能退回其他项目：%j",
    async (projectId) => {
      expect(await runOneVideoBoardGeneration({ projectId })).toBe(false);
      const { sql, values } = claimQuery();
      expect(sql).toContain(
        'JOIN "VideoBoardGeneration" g ON g.id=c."groupId"'
      );
      expect(sql).toContain('(?::text IS NULL OR g."projectId"=?)');
      expect(values).toEqual([expect.any(String), projectId, projectId]);
      expect(sql).toContain("FOR UPDATE OF c SKIP LOCKED LIMIT 1");
      expect(mocks.lock).toHaveBeenCalledTimes(1);
      expect(sql).toContain(`"leaseUntil"=now()+interval '90 seconds'`);
      expect(sql).toContain(`AND status='QUEUED' RETURNING *`);
      expect(mocks.generate).not.toHaveBeenCalled();
      expect(mocks.execute).not.toHaveBeenCalled();
    }
  );

  it("定向执行的过期清理、退款选择和依赖解锁均不扫描其他项目", async () => {
    await runOneVideoBoardGeneration({ projectId: "project-target" });
    const queries = mocks.raw.mock.calls.map(([strings, ...values]) => ({
      sql: strings.join("?"),
      values,
    }));
    const [expired, refund, waiting] = queries;
    expect(expired.sql).toContain(
      'SELECT id FROM "VideoBoardGeneration" WHERE "projectId"=?'
    );
    expect(expired.values).toEqual(["project-target"]);
    expect(refund.sql).toContain(`AND g."projectId"=?`);
    expect(refund.values).toEqual(["project-target"]);
    expect(waiting.sql).toContain(`WHERE g."projectId"=? AND EXISTS`);
    expect(waiting.values).toEqual(["project-target"]);
    expect(mocks.execute).not.toHaveBeenCalled();
    expect(mocks.generate).not.toHaveBeenCalled();
  });
});
