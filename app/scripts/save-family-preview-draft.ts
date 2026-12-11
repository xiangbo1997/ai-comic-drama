/** 固定项目的63.6秒预览草稿保存；不生成、不完成项目、不写完整时间线。 */
import { createHash } from "node:crypto";
import { readFile, realpath, writeFile } from "node:fs/promises";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { assetHash } from "@/lib/assets/contracts";
import { getLimitsEnv, DEFAULT_PG_POOL_MAX } from "@/lib/env";
import {
  snapshotAssetDownstream,
  saveAssetDerivedResult,
} from "@/services/assets/downstream";
import { privateDerivedFilePath } from "@/services/assets/derived-media";
import { readPrivateAssetImage } from "@/services/assets/private-media";

const PROJECT = "cmxhrnnlb0000ya320a27qs5l";
const ROOT = path.resolve(
  process.cwd(),
  "../docs/productions/family-ethics-20261210"
);
const MANIFEST = "generation-receipts/preview-native-draft-manifest.json";
const RECEIPT = "generation-receipts/preview-native-draft-receipt.json";
const CARDS = ["C01", "C02", "C03", "C04", "C06", "C08", "C09"];
const MISSING = ["C05", "C07", "C10"];
const sha = (bytes: Buffer | string) =>
  createHash("sha256").update(bytes).digest("hex");
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const file = z.object({ path: z.string().min(1), sha256: hash }).strict();
const schema = z
  .object({
    schema: z.literal("family-preview-native-draft-v1"),
    revision: z.literal("v6"),
    projectId: z.literal(PROJECT),
    selection: file,
    video: file.extend({ durationMs: z.literal(63600) }).strict(),
    cover: file,
    reviews: z
      .array(
        z
          .object({
            role: z.enum(["A", "B"]),
            reviewer: z.string().min(1),
            independent: z.literal(true),
            decision: z.enum(["pass", "pass_with_limits"]),
            openP1: z.array(z.string()).length(0),
            videoSha256: hash,
            coverSha256: hash,
            evidence: file,
            fullSubjectiveListening: z.literal("unknown"),
            limitations: z.array(z.string()).min(1),
          })
          .strict()
      )
      .length(2),
  })
  .strict();
const selectionSchema = z
  .object({
    scope: z.literal("preview"),
    completeEpisode: z.literal(false),
    missingCards: z.array(z.string()),
    targetDurationSeconds: z.literal(63.6),
    transitionOverlapSeconds: z.literal(0),
    sources: z
      .array(
        z
          .object({
            id: z.string(),
            candidateId: z.string().regex(/^[A-Za-z0-9_-]+$/),
            file: z.string(),
            sha256: hash,
            trimStartSeconds: z.number().nonnegative(),
            trimEndSeconds: z.number().positive(),
          })
          .passthrough()
      )
      .length(7),
  })
  .passthrough();
function assert(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}
async function verified(spec: z.infer<typeof file>) {
  assert(!path.isAbsolute(spec.path), "证据路径须相对制作目录");
  const root = await realpath(ROOT),
    absolute = await realpath(path.resolve(ROOT, spec.path));
  assert(absolute.startsWith(root + path.sep), "证据路径超出制作目录");
  const bytes = await readFile(absolute);
  assert(sha(bytes) === spec.sha256, `文件哈希不匹配：${spec.path}`);
  return { absolute, bytes };
}
type Artifact = {
  id: string;
  objectKey: string;
  contentHash: string;
  mimeType: string;
  inputSnapshot: unknown;
};
async function verifyStored(
  userId: string,
  item: Artifact,
  expectedHash: string
) {
  assert(
    item.contentHash === expectedHash,
    "私有artifact的实际哈希与审核文件不一致"
  );
  if (item.objectKey.startsWith("derived/"))
    await privateDerivedFilePath(userId, item.objectKey, expectedHash);
  else await readPrivateAssetImage(userId, item.objectKey, expectedHash);
  return {
    id: item.id,
    url: `/api/video-board-artifacts/${item.id}/content`,
    sha256: expectedHash,
    mimeType: item.mimeType,
  };
}
async function verifyAccess(
  artifacts: Array<{ url: string; sha256: string; mimeType: string }>
) {
  const origin = new URL(
    process.env.PREVIEW_APP_ORIGIN || "http://127.0.0.1:3000"
  );
  assert(
    ["127.0.0.1", "localhost", "[::1]"].includes(origin.hostname),
    "访问验证仅允许本机原生服务"
  );
  const cookie = process.env.PREVIEW_AUTH_COOKIE;
  assert(cookie, "请由主执行在内存中提供PREVIEW_AUTH_COOKIE，不写入文件或日志");
  for (const artifact of artifacts) {
    const target = new URL(artifact.url, origin);
    const anonymous = await fetch(target, {
      method: "HEAD",
      redirect: "manual",
    });
    assert(
      [401, 403, 404].includes(anonymous.status),
      "匿名访问未被原生鉴权阻止"
    );
    const authenticated = await fetch(target, {
      headers: { Cookie: cookie },
      redirect: "manual",
    });
    assert(
      authenticated.status === 200 &&
        authenticated.headers
          .get("content-type")
          ?.startsWith(artifact.mimeType),
      "已登录私有访问失败"
    );
    assert(
      sha(Buffer.from(await authenticated.arrayBuffer())) === artifact.sha256,
      "鉴权下载内容与双审哈希不一致"
    );
    if (artifact.mimeType === "video/mp4") {
      const ranged = await fetch(target, {
        headers: { Cookie: cookie, Range: "bytes=0-1023" },
        redirect: "manual",
      });
      assert(
        ranged.status === 206 &&
          ranged.headers.get("content-range")?.startsWith("bytes 0-1023/"),
        "MP4原生Range读取失败"
      );
      assert(
        (await ranged.arrayBuffer()).byteLength === 1024,
        "MP4 Range长度错误"
      );
    }
  }
  return {
    anonymousDenied: true,
    authenticatedHashMatched: true,
    videoRangeReadable: true,
    subjectivePlayback: "unknown",
    note: "仅鉴权传输和Range技术验证；不构成完整观看或主观听审",
  };
}
async function main() {
  const mode = process.argv[2];
  assert(
    process.argv.length === 3 &&
      ["--check", "--apply", "--verify-access"].includes(mode),
    "用法：pnpm exec tsx scripts/save-family-preview-draft.ts --check|--apply|--verify-access"
  );
  assert(path.basename(process.cwd()) === "app", "须从仓库app目录执行");
  const manifestBytes = await readFile(path.join(ROOT, MANIFEST));
  const manifest = schema.parse(JSON.parse(manifestBytes.toString()));
  assert(
    manifest.selection.path === "selected-preview-manifest.json" &&
      manifest.video.path === "out/E01-preview-63s.mp4" &&
      manifest.cover.path === "out/E01-preview-cover.jpg",
    "只允许固定预览来源和输出路径"
  );
  const selectionFile = await verified(manifest.selection);
  const selection = selectionSchema.parse(
    JSON.parse(selectionFile.bytes.toString())
  );
  assert(
    JSON.stringify(selection.sources.map((source) => source.id)) ===
      JSON.stringify(CARDS) &&
      JSON.stringify(selection.missingCards) === JSON.stringify(MISSING),
    "七个实际来源或三段缺口不一致"
  );
  assert(
    new Set(selection.sources.map((source) => source.candidateId)).size === 7,
    "真实来源候选重复"
  );
  const seconds = selection.sources.reduce(
    (sum, source) => sum + source.trimEndSeconds - source.trimStartSeconds,
    0
  );
  assert(
    Math.abs(seconds - 63.6) < 0.001 &&
      selection.sources.every((s) => s.trimEndSeconds > s.trimStartSeconds),
    "来源裁切长度与63.6秒预览不一致"
  );
  assert(
    new Set(manifest.reviews.map((r) => r.role)).size === 2 &&
      new Set(manifest.reviews.map((r) => r.reviewer)).size === 2,
    "需要两名不同复核者的A/B独立审核"
  );
  for (const review of manifest.reviews) {
    assert(
      review.videoSha256 === manifest.video.sha256 &&
        review.coverSha256 === manifest.cover.sha256,
      "双审未绑定本轮MP4/封面"
    );
    const evidence = await verified(review.evidence);
    assert(
      evidence.bytes.toString().includes(manifest.video.sha256) &&
        evidence.bytes.toString().includes(manifest.cover.sha256),
      "双审Markdown缺少本轮视频或封面哈希"
    );
  }
  const video = await verified(manifest.video),
    cover = await verified(manifest.cover);
  for (const source of selection.sources)
    await verified({ path: source.file, sha256: source.sha256 });
  const { stdout } = await promisify(execFile)(
    "ffprobe",
    [
      "-v",
      "error",
      "-show_entries",
      "format=duration:stream=codec_type,duration,width,height",
      "-of",
      "json",
      video.absolute,
    ],
    { timeout: 30_000 }
  );
  const probe = JSON.parse(stdout) as {
    format?: { duration?: string };
    streams?: Array<{ codec_type: string }>;
  };
  const durationMs = Math.round(Number(probe.format?.duration) * 1000);
  assert(
    Math.abs(durationMs - manifest.video.durationMs) <= 100 &&
      probe.streams?.some((s) => s.codec_type === "video") &&
      probe.streams.some((s) => s.codec_type === "audio"),
    "实际预览时长或音视频轨待核对"
  );
  const project = await prisma.project.findUnique({
    where: { id: PROJECT },
    select: { userId: true },
  });
  assert(project, "原项目不存在");
  const userId = project.userId;
  const inputs = {
    domain: "family-preview-native-draft-v1",
    kind: "draft",
    scope: "preview",
    revision: manifest.revision,
    completeEpisode: false,
    missingCards: MISSING,
    fullSubjectiveListening: "unknown",
    manifest: { path: MANIFEST, sha256: sha(manifestBytes) },
    selection,
    reviews: manifest.reviews,
    output: {
      video: manifest.video,
      cover: manifest.cover,
      actualDurationMs: durationMs,
      probe,
    },
  };
  const urls = selection.sources.map(
    (source) => `/api/video-board-results/${source.candidateId}/content`
  );
  const snapshot = await snapshotAssetDownstream(userId, PROJECT, inputs, urls);
  assert(
    snapshot.parents.length === 7 &&
      snapshot.parents.every(
        (parent, index) =>
          parent.id === selection.sources[index].candidateId &&
          parent.outputHash === selection.sources[index].sha256 &&
          parent.bindingId.startsWith("board:")
      ),
    "七个站内真实来源的权限或哈希不一致"
  );
  for (const parent of snapshot.parents)
    await privateDerivedFilePath(userId, parent.outputKey, parent.outputHash);
  if (mode === "--check") {
    console.log(
      JSON.stringify(
        {
          mode,
          scope: "preview",
          completeEpisode: false,
          missingCards: MISSING,
          sourceCount: 7,
          inputHash: snapshot.inputHash,
          fullSubjectiveListening: "unknown",
          writes: false,
        },
        null,
        2
      )
    );
    return;
  }
  // 原生helper使用全局连接写artifact；事务连接只负责幂等锁，至少需两条连接。
  assert(
    (getLimitsEnv().PG_POOL_MAX ?? DEFAULT_PG_POOL_MAX) >= 2,
    "保存helper及幂等锁需要PG_POOL_MAX至少2，停止以免单连接等待"
  );
  const artifacts = await prisma.$transaction(
    async (db) => {
      await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`family-preview-draft:${PROJECT}`},0))`;
      const result = [];
      for (const role of ["video", "cover"] as const) {
        const spec = manifest[role],
          mimeType = role === "video" ? "video/mp4" : "image/jpeg";
        const roleSnapshot = await snapshotAssetDownstream(
          userId,
          PROJECT,
          { ...inputs, artifactRole: role },
          urls
        );
        assert(
          roleSnapshot.parents.every(
            (parent, index) =>
              parent.outputHash === snapshot.parents[index].outputHash
          ),
          "保存前来源发生变化"
        );
        const rows = await db.$queryRaw<
          Artifact[]
        >`SELECT id,"objectKey","contentHash","mimeType","inputSnapshot" FROM "VideoBoardArtifact" WHERE "userId"=${userId} AND "projectId"=${PROJECT} AND "inputSnapshot"->>'inputHash'=${roleSnapshot.inputHash} ORDER BY "createdAt" ASC`;
        assert(rows.length <= 1, "发现重复artifact，须保留原记录并人工核对");
        let item = rows[0];
        if (!item) {
          assert(
            mode === "--apply",
            "尚无已保存预览；verify-access不创建artifact"
          );
          // 已有成片的本地文件保存，不调用生成、EXPORT任务或Project完成写入。
          await verified(spec);
          const saved = await saveAssetDerivedResult(
            userId,
            roleSnapshot,
            role === "video"
              ? { kind: "draft", path: video.absolute, mimeType }
              : { kind: "draft", bytes: cover.bytes, mimeType }
          );
          const created = await db.$queryRaw<
            Artifact[]
          >`SELECT id,"objectKey","contentHash","mimeType","inputSnapshot" FROM "VideoBoardArtifact" WHERE id=${saved.renderId} AND "userId"=${userId} AND "projectId"=${PROJECT}`;
          item = created[0];
        }
        assert(
          item &&
            item.mimeType === mimeType &&
            assetHash(item.inputSnapshot) === assetHash(roleSnapshot),
          "artifact来源快照不一致"
        );
        result.push({
          role,
          ...(await verifyStored(userId, item, spec.sha256)),
        });
      }
      return result;
    },
    { timeout: 60_000 }
  );
  const access =
    mode === "--verify-access" ? await verifyAccess(artifacts) : undefined;
  const receipt = {
    schema: "family-preview-native-draft-receipt-v1",
    projectId: PROJECT,
    scope: "preview",
    kind: "draft",
    revision: manifest.revision,
    completeEpisode: false,
    missingCards: MISSING,
    inputHash: snapshot.inputHash,
    manifestSha256: sha(manifestBytes),
    fullSubjectiveListening: "unknown",
    artifacts,
    access,
  };
  if (mode === "--apply")
    await writeFile(
      path.join(ROOT, RECEIPT),
      JSON.stringify(receipt, null, 2) + "\n",
      { mode: 0o600 }
    );
  console.log(JSON.stringify(receipt, null, 2));
}
main()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : "预览草稿保存失败");
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
