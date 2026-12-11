import { generateMinimaxVideoToFile } from "@/services/ai/providers/minimax2api";
import { describe, expect, it, vi } from "vitest";
import {
  resolveAssetVideoModel,
  generatePrivateShotVideo,
} from "@/services/assets/shot-video";
import { flow2apiVideo } from "@/services/ai/providers/flow2api-video";
import { readPrivateAssetImage } from "@/services/assets/private-media";
import { savePrivateDerivedFile } from "@/services/assets/derived-media";
import { downloadFile } from "@/services/video-synthesis/ffmpeg-run";
import { generateMuseVideoToFile } from "@/services/ai/providers/muse2api";
import {
  getMediaDuration,
  trimVideoToDuration,
} from "@/services/video-synthesis";

vi.mock("@/services/ai/providers/minimax2api", () => ({
  generateMinimaxVideoToFile: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("@/services/ai/providers/muse2api", () => ({
  generateMuseVideoToFile: vi.fn(),
}));
vi.mock("@/services/assets/private-media", () => ({
  readPrivateAssetImage: vi.fn(),
}));
vi.mock("@/services/assets/derived-media", () => ({
  savePrivateDerivedFile: vi.fn(),
}));
vi.mock("@/services/video-synthesis/ffmpeg-run", () => ({
  downloadFile: vi.fn(),
  runFFmpeg: vi.fn(),
}));
vi.mock("@/services/video-synthesis", () => ({
  getMediaDuration: vi.fn(),
  trimVideoToDuration: vi.fn(),
}));
vi.mock("@/services/ai/providers/flow2api-video", async (actual) => ({
  ...(await actual<object>()),
  flow2apiVideo: { generateVideo: vi.fn() },
}));

describe("asset shot video", () => {
  it("MiniMax私有图片保持所属读取、原请求正文与实测时长", async () => {
    vi.mocked(readPrivateAssetImage).mockResolvedValue(
      Buffer.from("verified-png")
    );
    vi.mocked(getMediaDuration).mockResolvedValue(6);
    vi.mocked(savePrivateDerivedFile).mockResolvedValue({
      objectKey: "minimax-private",
      contentHash: "h",
      mimeType: "video/mp4",
      byteSize: 10,
    });
    const result = await generatePrivateShotVideo({
      userId: "owner",
      config: {
        protocol: "minimax2api",
        model: "minimax-h3-max",
        apiKey: "fixture",
        baseUrl: "https://minimax.example/v1",
      },
      image: {
        outputKey: "private-image",
        outputHash: "sha",
        mimeType: "image/png",
      },
      prompt: "图1为起画，人物开门。",
      duration: 6,
      aspectRatio: "9:16",
      trim: false,
    });
    expect(readPrivateAssetImage).toHaveBeenCalledWith(
      "owner",
      "private-image",
      "sha"
    );
    expect(generateMinimaxVideoToFile).toHaveBeenCalledWith(
      expect.objectContaining({
        imageUrl:
          "data:image/png;base64," +
          Buffer.from("verified-png").toString("base64"),
        prompt: "图1为起画，人物开门。",
        referenceImages: [],
        duration: 6,
      }),
      expect.objectContaining({ protocol: "minimax2api" }),
      expect.any(String)
    );
    expect(result.duration).toBe(6);
  });

  it("画板已编译的图片用途正文与附件原样送出，不重复追加或改图号", async () => {
    vi.mocked(readPrivateAssetImage).mockResolvedValue(
      Buffer.from("verified-png")
    );
    vi.mocked(getMediaDuration).mockResolvedValue(5);
    vi.mocked(savePrivateDerivedFile).mockResolvedValue({
      objectKey: "output",
      contentHash: "hash",
      mimeType: "video/mp4",
      byteSize: 10,
    });
    const prompt = '[图1]停下。\n[图1] 角色参考："秀兰"；用途："正脸特写"。';
    await generatePrivateShotVideo({
      userId: "owner",
      config: {
        protocol: "muse2api",
        model: "muse-video",
        apiKey: "test",
        baseUrl: "https://provider.example",
      },
      prompt,
      duration: 5,
      trim: false,
      referencePromptCompiled: true,
      references: [
        {
          id: "face",
          assetId: "character",
          name: "秀兰",
          kind: "character",
          instanceId: "instance",
          variantId: "front",
          revisionId: "revision",
          outputKey: "face-image",
          outputHash: "face-hash",
          mimeType: "image/png",
        },
      ],
    });
    expect(generateMuseVideoToFile).toHaveBeenCalledWith(
      expect.objectContaining({
        prompt,
        referenceImages: [
          "data:image/png;base64," +
            Buffer.from("verified-png").toString("base64"),
        ],
      }),
      expect.anything(),
      expect.any(String)
    );
  });
  it("即梦仅允许具备原任务续查的视频画板普通参考图，不伪装首尾帧", () => {
    vi.stubEnv("JIMENG_CLI_OWNER_USER_ID", "owner");
    try {
      const cli = {
        protocol: "jimeng-cli" as const,
        model: "seedance2.0_fast_vision",
        apiKey: "",
        baseUrl: "",
        configOwnerId: "owner",
      };
      const refs = { mode: "asset-references" as const, references: [] };
      expect(() => resolveAssetVideoModel(cli, "9:16", refs)).toThrow(
        "视频画板"
      );
      expect(resolveAssetVideoModel(cli, "9:16", refs, "video-board")).toBe(
        cli
      );
      expect(() =>
        resolveAssetVideoModel(
          cli,
          "9:16",
          { ...refs, mode: "image-to-video" },
          "video-board"
        )
      ).toThrow("固定首帧");
    } finally {
      vi.unstubAllEnvs();
    }
  });
  const config = {
    protocol: "flow2api" as const,
    model: "",
    apiKey: "test",
    baseUrl: "https://provider.example",
  };
  it("pins an I2V model and rejects models that would ignore or reassign the first frame", () => {
    expect(resolveAssetVideoModel(config, "9:16").model).toBe(
      "veo_3_1_i2v_s_portrait"
    );
    for (const model of [
      "veo_3_1_t2v_fast",
      "veo_3_1_r2v_fast",
      "veo_3_1_i2v_s_fast_fl",
    ]) {
      expect(() =>
        resolveAssetVideoModel({ ...config, model }, "16:9")
      ).toThrow("图生视频");
    }
  });

  it("allows approved Seedance origin and model for a private starting frame", () => {
    const seedance = {
      ...config,
      baseUrl: "https://cn-vapi.chuangxiangai.asia/v1/",
      protocol: "openai" as const,
      model: "sd11-seedance-2.0-fast",
    };
    expect(resolveAssetVideoModel(seedance, "9:16")).toBe(seedance);
    expect(() =>
      resolveAssetVideoModel(
        { ...seedance, baseUrl: "https://unsupported.example" },
        "9:16"
      )
    ).toThrow("Seedance");
    expect(() =>
      resolveAssetVideoModel(seedance, "9:16", {
        mode: "asset-references",
        references: [],
      })
    ).toThrow("Muse");
  });
  it("passes verified image bytes to the provider and keeps the output in private storage", async () => {
    vi.mocked(readPrivateAssetImage).mockResolvedValue(Buffer.from("image"));
    vi.mocked(flow2apiVideo.generateVideo).mockResolvedValue(
      "https://provider.example/video.mp4"
    );
    vi.mocked(downloadFile).mockResolvedValue("/tmp/provider.mp4");
    vi.mocked(getMediaDuration)
      .mockResolvedValueOnce(8)
      .mockResolvedValueOnce(5);
    vi.mocked(trimVideoToDuration).mockImplementation(async (bytes) => bytes);
    vi.mocked(savePrivateDerivedFile).mockResolvedValue({
      objectKey: "private-object",
      contentHash: "video-hash",
      mimeType: "video/mp4",
      byteSize: 400,
    });
    await expect(
      generatePrivateShotVideo({
        userId: "owner",
        image: {
          outputKey: "private-image",
          outputHash: "image-hash",
          mimeType: "image/png",
        },
        config: resolveAssetVideoModel(config, "9:16"),
        prompt: "角色取出钥匙",
        duration: 5,
        aspectRatio: "9:16",
        trim: false,
      })
    ).resolves.toMatchObject({
      duration: 8,
      media: { contentHash: "video-hash" },
    });
    expect(readPrivateAssetImage).toHaveBeenCalledWith(
      "owner",
      "private-image",
      "image-hash"
    );
    expect(flow2apiVideo.generateVideo).toHaveBeenCalledWith(
      expect.objectContaining({
        imageUrl: "data:image/png;base64,aW1hZ2U=",
        prompt: "角色取出钥匙",
        config: expect.objectContaining({ model: "veo_3_1_i2v_s_portrait" }),
      }),
      expect.anything()
    );
    expect(savePrivateDerivedFile).toHaveBeenCalledWith(
      "owner",
      "/tmp/provider.mp4",
      "video/mp4"
    );
  });
});
