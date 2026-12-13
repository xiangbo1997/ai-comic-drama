import { expect, it } from "vitest";
import { defaultWritingSettings } from "@/lib/screenplay/contracts";
import {
  writingCausalLinks,
  writingDependencyImpact,
} from "@/lib/screenplay/story-dependencies";
import {
  selectWritingStoryFacts,
  writingFactLedger,
} from "@/lib/screenplay/story-facts";
import type {
  WritingArtifactSnapshot,
  WritingSnapshot,
} from "@/lib/screenplay/types";

const character = {
  id: "c1",
  name: "林秋",
  aliases: [],
  description: "36 岁",
  goal: "开店",
  flaw: "拒绝求助",
  arc: "接纳合伙",
};
const units: WritingSnapshot["units"] = [1, 2, 3, 4].map((order) => ({
  id: `unit-${order}`,
  key: `e${order}`,
  title: `第${order}集`,
  order,
  unitType: "episode",
  parentKey: null,
  summary: "恢复营业",
}));
const event = (
  id: string,
  unitKey: string,
  actorId: string,
  causedByEventIds?: string[]
) => ({
  id,
  unitKey,
  causedByEventIds,
  actorId,
  characterIds: [actorId],
  action: "交出钥匙",
  object: "钥匙",
  outcome: "重开店门",
  props: ["钥匙"],
  evidence: "林秋交出钥匙。",
});
const artifact = (
  kind: WritingArtifactSnapshot["kind"],
  content: Record<string, unknown>,
  patch: Partial<WritingArtifactSnapshot> = {}
): WritingArtifactSnapshot => ({
  id: kind,
  revisionId: `${kind}-r2`,
  kind,
  content,
  unitKey: "global",
  version: 2,
  text: "林秋交出钥匙。",
  contentHash: `${kind}-hash`,
  dependenciesHash: "deps",
  locked: false,
  stale: false,
  confirmed: false,
  projectionStatus: "current",
  review: null,
  ...patch,
});

it("事实保留精确路径和版本，区分人工需求、已确认设定、待确认和过时稿", () => {
  const skeleton = artifact("skeleton", { characters: [false, character] });
  skeleton.confirmed = true;
  skeleton.review = {
    status: "pass",
    summary: "完成核对",
    dimensions: [],
    issues: [],
    contentHash: skeleton.contentHash,
    dependenciesHash: skeleton.dependenciesHash,
    readManifest: [],
    model: "fixture",
    createdAt: "2026-12-12T06:00:00Z",
  };
  const plan = artifact(
    "plan",
    {
      events: [event("a", "e1", "c1"), event("b", "e4", "c2")],
      continuityRecords: ["timeline", "finance", "prop"].map((kind, index) => ({
        id: `r${index}`,
        kind,
        unitKey: "e1",
        eventId: "a",
        change: "账本原条目",
      })),
    },
    { stale: true }
  );
  const idea = artifact("idea", {}, { text: "保留老餐馆背景" });
  const script = artifact(
    "script",
    { events: [event("a", "e1", "c1")] },
    {
      unitKey: "e1",
      text: "正文没有这个引文",
    }
  );
  const outline = artifact(
    "outline",
    { characterIds: ["c1"] },
    { unitKey: "e1" }
  );
  const artifacts = [idea, skeleton, plan, script, outline];
  const factLedger = writingFactLedger(
    { units, artifacts },
    new Map([
      [idea.revisionId, "human"],
      [script.revisionId, "ai"],
    ])
  );
  expect(
    factLedger.find((fact) => fact.source.artifactKind === "idea")
  ).toMatchObject({
    value: "保留老餐馆背景",
    status: "confirmed",
    source: { kind: "user_setting" },
  });
  expect(factLedger.find((fact) => fact.kind === "character")).toMatchObject({
    path: "characters.1",
    status: "confirmed",
    source: { kind: "confirmed_stage", revisionId: "skeleton-r2" },
  });
  expect(
    factLedger
      .filter((fact) => fact.source.revisionId === plan.revisionId)
      .map(({ kind, status }) => [kind, status])
  ).toEqual([
    ["event", "stale"],
    ["event", "stale"],
    ["timeline", "stale"],
    ["finance", "stale"],
    ["prop", "stale"],
  ]);
  const draftFact = factLedger.find(
    (fact) => fact.source.revisionId === script.revisionId
  );
  expect(draftFact).toMatchObject({
    status: "proposed",
    source: { kind: "ai_inference" },
  });
  expect(draftFact).not.toHaveProperty("evidence");
  const snapshot = {
    units,
    artifacts,
    factLedger,
    settings: defaultWritingSettings(),
  } as WritingSnapshot;
  expect(
    selectWritingStoryFacts(snapshot, "outline", "e1", outline.revisionId).map(
      (fact) => fact.kind
    )
  ).toEqual(["character"]);
  expect(selectWritingStoryFacts(snapshot, "outline", "e4")).toEqual([]);
});

it("因果关系仅使用显式有效前因，角色和事件差异定位跨集传递范围", () => {
  const original = { characters: [character] };
  const skeleton = artifact("skeleton", {
    characters: [{ ...character, description: "37 岁" }],
  });
  const events = [
    event("a", "e1", "c1", ["third"]),
    event("independent", "e2", "c2"),
    event("third", "e3", "c3", ["a", "a", "missing"]),
    event("fourth", "e4", "c4", ["third"]),
  ];
  const plan = artifact("plan", { events });
  expect(
    writingCausalLinks(
      plan,
      units.map(({ key }) => key)
    )
  ).toMatchObject([
    {
      causeEventId: "a",
      causeUnitKey: "e1",
      effectEventId: "third",
      effectUnitKey: "e3",
    },
    {
      causeEventId: "third",
      causeUnitKey: "e3",
      effectEventId: "fourth",
      effectUnitKey: "e4",
    },
  ]);
  expect(
    writingDependencyImpact(
      { units, artifacts: [skeleton, plan] },
      skeleton,
      original
    )
  ).toMatchObject({
    affectedUnitKeys: ["e1", "e3", "e4"],
    characterIds: ["c1"],
    eventIds: ["a", "fourth", "third"],
  });
  const after = { ...plan, content: { events: events.slice(1) } };
  expect(
    writingDependencyImpact(
      { units, artifacts: [skeleton, after] },
      after,
      plan.content
    )
  ).toMatchObject({
    affectedUnitKeys: ["e1", "e3", "e4"],
    eventIds: ["a", "fourth", "third"],
  });
});
