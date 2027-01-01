import { afterAll, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { join } from "node:path";
import { prisma } from "@/lib/prisma";
import {
  adoptVideoBoardResult,
  pickVideoBoardResult,
} from "@/services/video-board-adoption";
import {
  readVideoBoardWorkspace,
  saveVideoBoardWorkspace,
} from "@/services/video-board-store";
import { runOneQualityReview } from "@/services/video-quality";
import { downloadVideoBoardResults } from "@/services/video-board-download";
import {
  snapshotAssetDownstream,
  createAssetMediaDownloader,
} from "@/services/assets/downstream";
import { privateDerivedFilePath } from "@/services/assets/derived-media";
import { seedVideoBoardQa } from "./video-board-qa-fixture";
vi.mock("@/lib/auth", () => ({ auth: vi.fn() }));
afterAll(() => prisma.$disconnect());
const execute = promisify(execFile);
it("真实PG与模拟编码视频：采用幂等、重叠选择、CAS、权限、私有下载及ZIP清单", async () => {
  const fixture = await seedVideoBoardQa();
  const { userId, strangerId, projectId, results } = fixture;
  const request = {
    operationId: randomUUID(),
    resultId: results[0].id,
    expectedTimelineVersion: 0,
  };
  const adopted = await adoptVideoBoardResult(userId, projectId, request);
  expect(adopted).toMatchObject({
    version: 1,
    clips: [
      {
        resultId: results[0].id,
        sourceDurationMs: 1000,
        sourceSceneIds: [fixture.sceneId],
      },
    ],
  });
  await expect(
    adoptVideoBoardResult(userId, projectId, request)
  ).resolves.toEqual(adopted);
  await expect(
    adoptVideoBoardResult(userId, projectId, {
      ...request,
      resultId: results[1].id,
    })
  ).rejects.toMatchObject({ status: 409 });
  const overlap = await adoptVideoBoardResult(userId, projectId, {
    operationId: randomUUID(),
    resultId: results[1].id,
    expectedTimelineVersion: 1,
  });
  expect(overlap).toMatchObject({
    conflict: true,
    overlapClipIds: [`card:${results[0].id}`],
  });
  const appended = await adoptVideoBoardResult(userId, projectId, {
    operationId: randomUUID(),
    resultId: results[1].id,
    expectedTimelineVersion: 1,
    overlap: "append",
  });
  expect(appended).toMatchObject({ version: 2 });
  expect("clips" in appended && appended.clips).toHaveLength(2);
  await expect(
    adoptVideoBoardResult(userId, projectId, {
      operationId: randomUUID(),
      resultId: results[2].id,
      expectedTimelineVersion: 1,
      overlap: "replace",
    })
  ).rejects.toMatchObject({ status: 409 });
  const replaced = await adoptVideoBoardResult(userId, projectId, {
    operationId: randomUUID(),
    resultId: results[2].id,
    expectedTimelineVersion: 2,
    overlap: "replace",
  });
  expect(replaced).toMatchObject({
    version: 3,
    clips: [{ resultId: results[2].id }],
  });
  expect("clips" in replaced && replaced.clips).toHaveLength(1);
  await expect(
    adoptVideoBoardResult(strangerId, projectId, {
      operationId: randomUUID(),
      resultId: results[0].id,
      expectedTimelineVersion: 3,
    })
  ).rejects.toMatchObject({ status: 404 });
  const url = `/api/video-board-results/${results[2].id}/content`;
  const snapshot = await snapshotAssetDownstream(
    userId,
    projectId,
    { qa: true },
    [url]
  );
  expect(snapshot.parents).toHaveLength(1);
  const downloaded = await createAssetMediaDownloader(userId, snapshot)(
    url,
    "downloaded.mp4",
    fixture.directory
  );
  expect(
    createHash("sha256")
      .update(await readFile(downloaded))
      .digest("hex")
  ).toBe(fixture.media.contentHash);
  await expect(
    snapshotAssetDownstream(strangerId, projectId, {}, [url])
  ).rejects.toMatchObject({ status: 404 });
  const archive = await downloadVideoBoardResults(userId, projectId, [
    results[0].id,
    results[2].id,
    results[0].id,
  ]);
  const artifactId = archive.url.split("/")[3];
  const rows = await prisma.$queryRaw<
    Array<{ objectKey: string; contentHash: string }>
  >`SELECT "objectKey","contentHash" FROM "VideoBoardArtifact" WHERE id=${artifactId}`;
  const zip = await privateDerivedFilePath(
    userId,
    rows[0].objectKey,
    rows[0].contentHash
  );
  const { stdout } = await execute("python3", [
    "-c",
    "import zipfile,json,sys; z=zipfile.ZipFile(sys.argv[1]); print(json.dumps({'names':z.namelist(),'manifest':json.loads(z.read('manifest.json')),'bad':z.testzip()}))",
    zip.file,
  ]);
  const unpacked = JSON.parse(stdout);
  expect(unpacked.bad).toBeNull();
  expect(
    unpacked.names.filter((name: string) => name.endsWith(".mp4"))
  ).toHaveLength(2);
  expect(
    unpacked.manifest.map((item: { resultId: string }) => item.resultId)
  ).toEqual([results[0].id, results[2].id]);
  await expect(
    downloadVideoBoardResults(strangerId, projectId, [results[0].id])
  ).rejects.toMatchObject({ status: 404 });
  expect(join(fixture.directory, "downloaded.mp4")).toBe(downloaded);
}, 60_000);

it("改过内容以后，作者还能选用以前拍的那一条", async () => {
  const { userId, projectId, results } = await seedVideoBoardQa();
  const resultId = results[0].id;
  const board = await readVideoBoardWorkspace(userId, projectId);
  await saveVideoBoardWorkspace(userId, projectId, {
    operationId: randomUUID(),
    expectedVersion: board.version,
    document: {
      ...board.document,
      cards: board.document.cards.map((card) => ({
        ...card,
        prompt: card.prompt + "她回头看了一眼。",
      })),
    },
  });
  expect(await pickVideoBoardResult(userId, projectId, resultId)).toEqual({
    state: "checking",
  });
  expect(await runOneQualityReview(projectId)).toBe(true);
  expect(await pickVideoBoardResult(userId, projectId, resultId)).toMatchObject(
    { state: "used" }
  );
  const row = await prisma.videoEditTimeline.findUniqueOrThrow({
    where: { projectId },
  });
  expect(JSON.stringify(row)).toContain(resultId);
}, 60_000);
