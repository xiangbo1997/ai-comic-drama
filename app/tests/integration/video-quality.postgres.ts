import { afterAll, afterEach, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { prisma } from "@/lib/prisma";
import {
  repairShotIds,
  routeQuality,
  shotChecks,
} from "@/lib/video-quality-shots";
import {
  qualityGuidance,
  reviewFields,
  type QualityReview,
} from "@/lib/video-quality";
import { savePrivateDerivedFile } from "@/services/assets/derived-media";
import {
  adoptVideoBoardResult,
  undoReviewedAdoption,
} from "@/services/video-board-adoption";
import { saveVideoBoardWorkspace } from "@/services/video-board-store";
import { updateVideoEditTimeline } from "@/services/video-edit";
import { importVideoEditClip } from "@/services/video-edit-import";
import {
  assertTimelineQuality,
  evidenceFrame,
  readQuality,
  qualityCommand,
  runOneQualityReview,
  updateQuality,
} from "@/services/video-quality";
import { seedVideoBoardQa } from "./video-board-qa-fixture";

vi.mock("@/lib/auth", () => ({ auth: vi.fn() }));
const execute = promisify(execFile);
const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0))
    await rm(dir, { recursive: true, force: true });
});
afterAll(() => prisma.$disconnect());

async function fixture() {
  const sample = await seedVideoBoardQa();
  dirs.push(sample.directory);
  const { userId, projectId, results } = sample;
  const { groupId, id } = results[0];
  await prisma.$executeRaw`UPDATE "VideoBoardGeneration" SET snapshot=snapshot || '{"qualityPolicy":"v1"}'::jsonb WHERE id=${groupId}`;
  async function film(hz: number) {
    const path = join(sample.directory, `test-${hz}.mp4`);
    await execute(
      "ffmpeg",
      [
        "-v",
        "error",
        "-f",
        "lavfi",
        "-i",
        "testsrc2=size=360x640:rate=24:duration=1",
        "-f",
        "lavfi",
        "-i",
        `sine=frequency=${hz}:sample_rate=48000:duration=1`,
        "-c:v",
        "libx264",
        "-threads",
        "1",
        "-preset",
        "ultrafast",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "aac",
        "-shortest",
        "-y",
        path,
      ],
      { timeout: 15000 }
    );
    return path;
  }
  // 仅替代上游模型回调。文件存取、审核、事务、证据、时间线操作均走生产服务。
  async function candidate(ordinal: number) {
    const path = await film(440 + ordinal * 220);
    const media = await savePrivateDerivedFile(userId, path, "video/mp4");
    const resultId = randomUUID();
    await prisma.$executeRaw`INSERT INTO "VideoBoardCandidate" (id,"groupId",ordinal,status,"outputKey","contentHash","mimeType",duration,cost,charged) VALUES (${resultId},${groupId},${ordinal},'COMPLETED',${media.objectKey},${media.contentHash},'video/mp4',1,0,false)`;
    return { resultId, media };
  }
  const state = () => readQuality(userId, projectId);
  async function inspect(
    targetId: string,
    kind: "candidate" | "import" = "candidate"
  ) {
    const request = {
      action: "inspect" as const,
      operationId: randomUUID(),
      kind,
      targetId,
    };
    const queued = await updateQuality(userId, projectId, request);
    const row = queued.reviews.find(
      (r) => r.targetId === targetId && r.status === "queued"
    )!;
    expect(row?.decision).toBeNull();
    const replay = await updateQuality(userId, projectId, request);
    expect(
      replay.reviews
        .filter((r) => r.targetId === targetId && r.status === "queued")
        .map((r) => r.id)
    ).toEqual([row.id]);
    expect(await runOneQualityReview(projectId)).toBe(true);
    const reviewed = (await state()).reviews.find((r) => r.id === row.id)!;
    expect(reviewed.status).toBe("completed");
    expect(reviewed.report?.metrics.decodeStatus).toBe("passed");
    expect(reviewed.decision).toBeNull();
    return reviewed;
  }
  async function decide(review: QualityReview, fail?: string) {
    const updated = await updateQuality(userId, projectId, {
      action: "decide",
      reviewId: review.id,
      checks: reviewFields.map(({ key }) => ({ key, pass: key !== fail })),
      note: "合成测试素材，用于核对判定记录和版本边界",
      atMs: 250,
    });
    return updated.reviews.find((r) => r.id === review.id)!.decision!;
  }
  return { ...sample, blackId: id, film, candidate, inspect, decide, state };
}

it("导入竖屏视频后按真实摘要审片，证据限定归属和时间范围，素材移除后不能复用旧证据", async () => {
  const { userId, strangerId, projectId, film, inspect, decide } =
    await fixture();
  const bytes = await readFile(await film(550));
  const imported = await importVideoEditClip(
    userId,
    projectId,
    randomUUID(),
    "竖屏.mp4",
    new Request("http://localhost/test", {
      method: "POST",
      body: new Uint8Array(bytes),
    })
  );
  const review = await inspect(imported.clipId, "import");
  expect(review.contentHash).toBe(
    imported.timeline.clips[0].importedMedia?.contentHash
  );
  expect(review.report).toMatchObject({
    duration: 1,
    hasAudio: true,
    metrics: {
      width: 360,
      height: 640,
      frameRate: 24,
      sampleRate: 48000,
      integratedLufs: expect.any(Number),
    },
  });
  const frame = await evidenceFrame(userId, projectId, review.id, 250);
  expect(frame.headers.get("content-type")).toBe("image/jpeg");
  expect(frame.headers.get("cache-control")).toContain("no-store");
  expect([...new Uint8Array(await frame.arrayBuffer()).slice(0, 3)]).toEqual([
    255, 216, 255,
  ]);
  for (const at of [-1, 1000, 0.5])
    await expect(
      evidenceFrame(userId, projectId, review.id, at)
    ).rejects.toMatchObject({ status: 409 });
  await expect(
    evidenceFrame(strangerId, projectId, review.id, 250)
  ).rejects.toMatchObject({ status: 404 });
  await expect(readQuality(strangerId, projectId)).rejects.toMatchObject({
    status: 404,
  });
  await updateVideoEditTimeline(userId, projectId, {
    action: "remove",
    sceneId: imported.clipId,
    expectedVersion: imported.timeline.version,
  });
  await expect(
    evidenceFrame(userId, projectId, review.id, 250)
  ).rejects.toMatchObject({ status: 404 });
  await expect(decide(review)).rejects.toMatchObject({ status: 404 });
});

it("阻断黑屏、人工否决、过时审核和内容已修改的旧候选，未确认的任务不进入剪辑", async () => {
  const {
    userId,
    strangerId,
    projectId,
    blackId,
    board,
    inspect,
    decide,
    candidate,
    state,
  } = await fixture();
  const adopt = (resultId: string, reviewId?: string) =>
    adoptVideoBoardResult(userId, projectId, {
      operationId: randomUUID(),
      expectedTimelineVersion: 0,
      resultId,
      reviewId,
    });
  const black = await inspect(blackId);
  expect(black.report?.findings).toContainEqual(
    expect.objectContaining({
      code: "BLACK",
      severity: "P1",
      startMs: 0,
      endMs: expect.any(Number),
      issue_id: expect.stringContaining(black.id),
    })
  );
  expect((await decide(black)).approved).toBe(false);
  await expect(adopt(blackId, black.id)).rejects.toMatchObject({ status: 409 });
  const { resultId } = await candidate(1);
  await expect(
    updateQuality(strangerId, projectId, {
      action: "inspect",
      operationId: randomUUID(),
      kind: "candidate",
      targetId: resultId,
    })
  ).rejects.toMatchObject({ status: 404 });
  await expect(adopt(resultId)).rejects.toMatchObject({ status: 409 });
  const old = await inspect(resultId);
  const rejected = await inspect(resultId);
  await expect(decide(old)).rejects.toMatchObject({ status: 409 });
  expect(await decide(rejected, "action")).toMatchObject({
    score: 85,
    approved: false,
    atMs: 250,
  });
  await expect(decide(rejected)).rejects.toMatchObject({ status: 409 });
  await expect(adopt(resultId, rejected.id)).rejects.toMatchObject({
    status: 409,
  });
  const approved = await inspect(resultId);
  expect((await decide(approved)).approved).toBe(true);
  const latest = await inspect(resultId);
  await expect(adopt(resultId, approved.id)).rejects.toMatchObject({
    status: 409,
  });
  expect((await decide(latest)).approved).toBe(true);
  const document = structuredClone(board.document);
  document.cards[0].prompt += " 变更机位后重审。";
  await saveVideoBoardWorkspace(userId, projectId, {
    operationId: randomUUID(),
    expectedVersion: board.version,
    document,
  });
  await expect(adopt(resultId, latest.id)).rejects.toMatchObject({
    status: 409,
  });
  expect((await state()).timelineVersion).toBe(0);
});

it("复审后按原位替换同卡候选，保留裁点和速度，撤回采用后恢复整段并拒绝旧时间线", async () => {
  const { userId, projectId, strangerId, inspect, decide, candidate, state } =
    await fixture();
  const first = await candidate(1);
  const second = await candidate(2);
  const original = await inspect(first.resultId);
  expect(original.contentHash).toBe(first.media.contentHash);
  expect((await decide(original)).approved).toBe(true);
  const initial = {
    operationId: randomUUID(),
    expectedTimelineVersion: 0,
    resultId: first.resultId,
    reviewId: original.id,
  };
  const adopted = await adoptVideoBoardResult(userId, projectId, initial);
  if (!("clips" in adopted)) throw Error("时间线不应冲突");
  expect(adopted.clips).toHaveLength(1);
  await expect(
    assertTimelineQuality(userId, projectId, adopted.clips)
  ).resolves.toEqual([original.id]);
  await expect(
    assertTimelineQuality(strangerId, projectId, adopted.clips)
  ).rejects.toMatchObject({ status: 404 });
  await expect(
    adoptVideoBoardResult(userId, projectId, initial)
  ).resolves.toEqual(adopted);
  const sceneId = adopted.clips[0].sceneId;
  const trimmed = await updateVideoEditTimeline(userId, projectId, {
    action: "edit",
    sceneId,
    startMs: 100,
    endMs: 850,
    speed: 1.25,
    filter: "warm",
    expectedVersion: 1,
  });
  const revision = await inspect(second.resultId);
  expect(revision.contentHash).not.toBe(original.contentHash);
  expect((await decide(revision)).approved).toBe(true);
  const replace = {
    operationId: randomUUID(),
    resultId: second.resultId,
    reviewId: revision.id,
    expectedTimelineVersion: trimmed.version,
    replaceClipId: trimmed.clips[0].clipId,
  };
  await expect(
    adoptVideoBoardResult(userId, projectId, {
      ...replace,
      reviewId: original.id,
    })
  ).rejects.toMatchObject({ status: 409 });
  await expect(
    adoptVideoBoardResult(userId, projectId, {
      ...replace,
      expectedTimelineVersion: 1,
    })
  ).rejects.toMatchObject({ status: 409 });
  const updated = await adoptVideoBoardResult(userId, projectId, replace);
  if (!("clips" in updated)) throw Error("原位替换不应冲突");
  expect(updated.clips).toMatchObject([
    {
      resultId: second.resultId,
      sceneId,
      clipId: trimmed.clips[0].clipId,
      startMs: 100,
      endMs: 850,
      speed: 1.25,
      filter: "warm",
      hasEmbeddedAudio: true,
    },
  ]);
  await expect(
    assertTimelineQuality(userId, projectId, updated.clips)
  ).resolves.toEqual([revision.id]);
  expect((await state()).undo).toBe(replace.operationId);
  const undo = {
    action: "undo" as const,
    operationId: randomUUID(),
    adoptionId: replace.operationId,
    expectedTimelineVersion: updated.version,
  };
  await expect(
    undoReviewedAdoption(strangerId, projectId, undo)
  ).rejects.toMatchObject({ status: 404 });
  await expect(
    undoReviewedAdoption(userId, projectId, {
      ...undo,
      adoptionId: initial.operationId,
    })
  ).rejects.toMatchObject({ status: 409 });
  const restored = await undoReviewedAdoption(userId, projectId, undo);
  expect(restored).toEqual({
    version: updated.version + 1,
    clips: trimmed.clips,
  });
  await expect(undoReviewedAdoption(userId, projectId, undo)).resolves.toEqual(
    restored
  );
  await expect(
    undoReviewedAdoption(userId, projectId, {
      ...undo,
      operationId: randomUUID(),
    })
  ).rejects.toMatchObject({ status: 409 });
  expect((await state()).undo).toBeUndefined();
  await expect(
    assertTimelineQuality(userId, projectId, restored.clips)
  ).resolves.toEqual([original.id]);
  const again = await inspect(first.resultId);
  await expect(
    assertTimelineQuality(userId, projectId, restored.clips)
  ).rejects.toMatchObject({ status: 409 });
  await decide(again);
  await expect(
    assertTimelineQuality(userId, projectId, restored.clips)
  ).resolves.toEqual([again.id]);
});

it("同一候选并发提交只排一项，过期租约可重领，连续超时允许用户重新审片", async () => {
  const { userId, projectId, candidate, state } = await fixture();
  const { resultId } = await candidate(1);
  const queue = () =>
    updateQuality(userId, projectId, {
      action: "inspect",
      kind: "candidate",
      targetId: resultId,
      operationId: randomUUID(),
    });
  await Promise.all([queue(), queue()]);
  const { reviews } = await state();
  expect(reviews).toHaveLength(1);
  const first = reviews[0];
  expect(first.status).toBe("queued");
  await prisma.$executeRaw`UPDATE "VideoQualityReview" SET status='running', "leaseUntil"=now()-interval '1 minute',attempts=1 WHERE id=${first.id}`;
  const jobs = await Promise.all([
    runOneQualityReview(projectId),
    runOneQualityReview(projectId),
  ]);
  expect(jobs.filter(Boolean)).toHaveLength(1);
  expect((await state()).reviews[0].status).toBe("completed");
  const fresh = (await queue()).reviews.find((row) => row.status === "queued")!;
  await prisma.$executeRaw`UPDATE "VideoQualityReview" SET status='running',"leaseUntil"=now()-interval '1 minute',attempts=3 WHERE id=${fresh.id}`;
  expect(await runOneQualityReview(projectId)).toBe(false);
  expect(
    (await state()).reviews.find((row) => row.id === fresh.id)
  ).toMatchObject({ status: "failed", decision: null });
  expect(
    (await queue()).reviews.some(
      (row) => row.status === "queued" && row.id !== fresh.id
    )
  ).toBe(true);
  expect(await runOneQualityReview(projectId)).toBe(true);
});

it("按原片实测和导演计划分别审片，七项全过仍不能跳过问题镜头或重拍全卡", async () => {
  const { userId, projectId, results, candidate, inspect, decide, state } =
    await fixture();
  const sourceShots = ["病床01", "病床02"].map((shotId, i) => ({
    shotId,
    sceneId: "医院",
    episodeId: "一",
    segmentId: "seg",
    startMs: 9000 + i * 500,
    endMs: 9500 + i * 500,
  }));
  const card = {
    direction: { shots: [{ seconds: 0.5 }, { seconds: 0.5 }] },
    shotSources: sourceShots,
  };
  await prisma.$executeRaw`UPDATE "VideoBoardGeneration" SET snapshot=jsonb_set(snapshot, '{card}',(snapshot->'card')||${JSON.stringify(card)}::jsonb) WHERE id=${results[0].groupId}`;
  const { resultId } = await candidate(1);
  const first = await inspect(resultId);
  expect(first.report).toMatchObject({
    duration: 1,
    sampledAtMs: [0, 500],
    metrics: { visualCheck: "sampled" },
    plan: {
      shots: [
        { shotId: "病床01", startMs: 0, endMs: 500, sourceStartMs: 9000 },
        { shotId: "病床02", startMs: 500, endMs: 1000 },
      ],
    },
  });
  await expect(decide(first)).rejects.toMatchObject({ status: 409 });
  function submit(review: QualityReview, fault?: string) {
    return {
      action: "decide" as const,
      reviewId: review.id,
      atMs: 660,
      note: "实际切点位于 0.56 秒",
      checks: reviewFields.map(({ key }) => ({ key, pass: true })),
      shots: sourceShots.map(({ shotId }, i) => ({
        shotId,
        startMs: i ? 560 : 0,
        endMs: i ? 1000 : 560,
        stateBefore: "王秀兰站在病床右边",
        stateAfter: "王秀兰右手持单据",
        checks: shotChecks.map(({ key }) => ({
          key,
          pass: i === 0 || key !== fault,
        })),
      })),
    };
  }
  const invalid = submit(first);
  invalid.shots[1].checks[0] = invalid.shots[1].checks[1];
  expect(qualityCommand.safeParse(invalid).success).toBe(false);
  const stale = submit(first);
  stale.shots[1].startMs = 550;
  await expect(updateQuality(userId, projectId, stale)).rejects.toMatchObject({
    status: 409,
  });
  expect(
    (await state()).reviews.find((r) => r.id === first.id)?.decision
  ).toBeNull();
  for (const [fault, route] of [
    ["hands", "split"],
    ["speaker", "dub"],
    [undefined, "pass"],
  ] as const) {
    const review = fault === "hands" ? first : await inspect(resultId);
    const next = await updateQuality(
      userId,
      projectId,
      qualityCommand.parse(submit(review, fault))
    );
    const confirmed = next.reviews.find((row) => row.id === review.id)!;
    expect(confirmed.decision).toMatchObject({
      reviewerId: userId,
      approved: !fault,
      shots: [{ endMs: 560 }, { startMs: 560 }],
    });
    expect(confirmed.report?.plan?.shots[1].startMs).toBe(500);
    expect(routeQuality(confirmed)).toBe(route);
    expect(repairShotIds(confirmed)).toEqual(
      fault === "hands" ? ["病床02"] : []
    );
    expect(qualityGuidance(confirmed)).toBe("");
  }
  expect(
    (await state()).reviews.filter(
      (row) => row.targetId === resultId && row.decision
    )
  ).toHaveLength(3);
});
