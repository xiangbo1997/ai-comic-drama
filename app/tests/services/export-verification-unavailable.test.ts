import { execFile } from "node:child_process";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("node:child_process", () => ({ execFile: vi.fn() }));
import {
  consumeVerifiedExport,
  verifyEncodedExport,
} from "@/services/export-verification";
const dirs: string[] = [];
afterEach(async () => {
  vi.clearAllMocks();
  await Promise.all(
    dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true }))
  );
});
describe("媒体工具不可用或超时保持未知", () => {
  it.each([{ code: "ENOENT" }, { code: 1, killed: true }])(
    "工具状态%j不冒充成功或确定损坏",
    async (error) => {
      const dir = await mkdtemp(path.join(os.tmpdir(), "encoded-unavailable-"));
      dirs.push(dir);
      const file = path.join(dir, "candidate.mp4");
      await writeFile(file, "local draft");
      vi.mocked(execFile).mockImplementation((...args: unknown[]) => {
        const callback = args.at(-1) as (
          err: unknown,
          stdout: string,
          stderr: string
        ) => void;
        callback(error, "", "");
        return {} as never;
      });
      expect(
        (
          await verifyEncodedExport(file, {
            width: 480,
            height: 480,
            requireAudio: true,
          })
        ).technicalStatus
      ).toBe("unknown");
      const result = await consumeVerifiedExport(
        file,
        { width: 480, height: 480, requireAudio: true },
        async () => ({ url: "/draft.mp4" })
      );
      expect(result.verification).toMatchObject({
        technicalStatus: "unknown",
        deliveryStatus: "needs_review",
        metrics: null,
        findings: [],
        checks: expect.arrayContaining([
          expect.objectContaining({ key: "media_audit", status: "unknown" }),
        ]),
      });
    }
  );
});
