import { describe, expect, it } from "vitest";
import {
  ScriptZ,
  MetricZ,
  PublicationPayloadZ,
  VideoListZ,
  RenderPlanZ,
} from "@/lib/short-video/contracts";
import { stableHash } from "@/lib/short-video/hash";
import { canonicalSource, platformPostUrl } from "@/lib/short-video/source";
import { canAccessShortVideo } from "@/lib/short-video/config";
import { publicationTransition, dueStatus } from "@/lib/short-video/state";

import { script } from "../fixtures/short-video";
describe("short video contracts", () => {
  const renderRequest = {
    requestId: "550e8400-e29b-41d4-a716-446655440000",
    scriptVersionId: "script",
    modelConfigIds: { image: "image" },
    maxCredits: 10,
    ttsEnabled: false,
  };
  it("accepts motion without video while preserving legacy request hashes", () => {
    expect(
      RenderPlanZ.parse({ ...renderRequest, renderMode: "motion" })
    ).toEqual({ ...renderRequest, renderMode: "motion" });
    const legacy = {
      ...renderRequest,
      modelConfigIds: { image: "image", video: "video" },
    };
    expect(RenderPlanZ.parse(legacy)).toEqual(legacy);
    expect(stableHash(RenderPlanZ.parse(legacy))).toBe(stableHash(legacy));
  });
  it("requires video for old or explicit video mode and rejects invalid modes", () => {
    expect(RenderPlanZ.safeParse(renderRequest).success).toBe(false);
    expect(
      RenderPlanZ.safeParse({ ...renderRequest, renderMode: "video" }).success
    ).toBe(false);
    expect(
      RenderPlanZ.safeParse({ ...renderRequest, renderMode: "unknown" }).success
    ).toBe(false);
    expect(
      RenderPlanZ.safeParse({
        ...renderRequest,
        renderMode: "motion",
        modelConfigIds: { video: "video" },
      }).success
    ).toBe(false);
  });
  it("validates workflow filters and trims user search while accepting pagination parameters", () => {
    expect(
      VideoListZ.parse({ q: " coffee ", status: "READY", limit: "2" })
    ).toEqual({
      q: "coffee",
      status: "READY",
    });
    expect(VideoListZ.safeParse({ status: "RUNNING" }).success).toBe(false);
    expect(VideoListZ.safeParse({ q: "x".repeat(201) }).success).toBe(false);
    expect(VideoListZ.parse({ q: "  " })).toEqual({ q: "" });
  });
  it("checks duration, unique shot keys and character references", () => {
    expect(ScriptZ.safeParse(script).success).toBe(true);
    expect(
      ScriptZ.safeParse({ ...script, targetDurationSec: 20 }).success
    ).toBe(false);
    expect(
      ScriptZ.safeParse({
        ...script,
        shots: [{ ...script.shots[0], characterKeys: ["other"] }],
      }).success
    ).toBe(false);
    expect(
      ScriptZ.safeParse({
        ...script,
        shots: [script.shots[0], script.shots[0]],
        targetDurationSec: 30,
      }).success
    ).toBe(false);
  });
  it("accepts eight directed comic frames and preserves legacy scripts exactly", () => {
    expect(ScriptZ.parse(script)).toEqual(script);
    const directed = {
      ...script,
      targetDurationSec: 24,
      trendContext: {
        topicTitle: "DJ炒饭",
        sourceUrl: "https://www.douyin.com/hot",
        evidenceKind: "PUBLIC_BOARD",
        observedAt: "2026-11-25T13:37:00Z",
        adaptation: "把订单当打碟指令，食客成为节拍器",
      },
      shots: Array.from({ length: 8 }, (_, i) => ({
        ...script.shots[0],
        key: `s${i}`,
        durationSec: 3,
        visualState: "一只猫举着锅铲的静态关键帧",
        beat: i === 0 ? "hook" : "escalation",
        shotSize: "closeup",
        motion: "zoomOut",
        impact: null,
      })),
    };
    expect(ScriptZ.parse(directed)).toEqual(directed);
    expect(
      ScriptZ.safeParse({
        ...directed,
        shots: directed.shots.map((s) => ({
          ...s,
          motion: "arbitrary_filter",
        })),
      }).success
    ).toBe(false);
  });
  it("hashes content independent of object insertion order", () => {
    expect(stableHash({ a: 1, b: { x: 2, y: 3 } })).toBe(
      stableHash({ b: { y: 3, x: 2 }, a: 1 })
    );
    expect(stableHash({ a: 2 })).not.toBe(stableHash({ a: 1 }));
  });
  it("deduplicates only known tracking parameters and preserves identity", () => {
    const a = canonicalSource(
      "DOUYIN",
      "https://www.douyin.com/video/123?utm_source=x&modal_id=123",
      "x"
    );
    const b = canonicalSource(
      "DOUYIN",
      "https://www.douyin.com/video/123?modal_id=123",
      "x"
    );
    expect(a.canonicalKey).toBe(b.canonicalKey);
    expect(a.canonicalUrl).toContain("modal_id=123");
    expect(
      canonicalSource("DOUYIN", "https://v.douyin.com/a/", "x").canonicalKey
    ).not.toBe(
      canonicalSource("DOUYIN", "https://v.douyin.com/b/", "x").canonicalKey
    );
  });
  it.each([
    "http://127.0.0.1/x",
    "https://169.254.169.254/x",
    "file:///etc/passwd",
    "https://user:pass@www.douyin.com/x",
    "https://www.douyin.com.evil.test/x",
  ])("rejects unsafe import %s", (url) => {
    expect(() => canonicalSource("DOUYIN", url, "x")).toThrow();
  });
  it("does not invent third party links and enforces target platform", () => {
    expect(canonicalSource("OTHER", undefined, "自创").canonicalUrl).toBeNull();
    expect(() =>
      platformPostUrl("DOUYIN", "https://www.kuaishou.com/short-video/123")
    ).toThrow();
  });
  it("gates access by feature, role and active account", () => {
    expect(
      canAccessShortVideo({ id: "a", role: "ADMIN", status: "ACTIVE" }, {})
    ).toBe(false);
    expect(
      canAccessShortVideo(
        { id: "a", role: "ADMIN", status: "ACTIVE" },
        { SHORT_VIDEO_ENABLED: "true" }
      )
    ).toBe(true);
    expect(
      canAccessShortVideo(
        { id: "a", role: "USER", status: "ACTIVE" },
        { SHORT_VIDEO_ENABLED: "true", SHORT_VIDEO_ALLOWED_USER_IDS: "a" }
      )
    ).toBe(true);
    expect(
      canAccessShortVideo(
        { id: "a", role: "ADMIN", status: "BANNED" },
        { SHORT_VIDEO_ENABLED: "true" }
      )
    ).toBe(false);
  });
  it("requires approval and treats late schedules as expired", () => {
    expect(publicationTransition("DRAFT", "approve")).toBe("APPROVED");
    expect(() => publicationTransition("DRAFT", "schedule")).toThrow();
    expect(() => publicationTransition("SUBMITTING", "cancel")).toThrow();
    expect(dueStatus(new Date(1000), new Date(700001), "MANUAL", 600)).toBe(
      "EXPIRED"
    );
    expect(dueStatus(new Date(1000), new Date(1000), "MANUAL", 600)).toBe(
      "AWAITING_MANUAL"
    );
    expect(dueStatus(new Date(2000), new Date(1000), "MANUAL", 600)).toBeNull();
  });
  it("preserves unknown metrics as null and rejects impossible rates", () => {
    expect(
      MetricZ.parse({
        observedAt: "2026-11-19T00:00:00Z",
        windowLabel: "H24",
        metrics: {},
      }).metrics.views
    ).toBeNull();
    expect(
      MetricZ.safeParse({
        observedAt: "2026-11-19T00:00:00Z",
        windowLabel: "H24",
        metrics: { completionRate: 1.1 },
      }).success
    ).toBe(false);
    expect(
      PublicationPayloadZ.safeParse({
        title: "x",
        text: "x",
        hashtags: [],
        aiGenerated: true,
        commercial: false,
        token: "secret",
      }).success
    ).toBe(false);
  });
});
