import { formatDramaticBeat } from "./dramatic-beat";
import { stableHash } from "@/lib/stable-hash";
import { WritingEventZ, WritingPlanZ } from "./contracts";
import { writingPlanningImpact } from "./planning-impact";
import { storyRecords } from "./story-facts";
import type {
  WritingArtifactSnapshot,
  WritingCausalLink,
  WritingDependencyImpact,
  WritingSnapshot,
} from "./types";

export function formatWritingPlan(data: ReturnType<typeof WritingPlanZ.parse>) {
  return [
    `【全剧规划】${data.title}`,
    "【阶段】",
    ...data.parts.map((p) => `${p.start}—${p.end}：${p.title}\n${p.goal}`),
    "【故事线】",
    ...data.storylines.map(
      (l) =>
        `${l.kind === "main" ? "主线" : "副线"} ${l.title}\n起点：${l.start}\n转折：${l.turns.join("；")}\n终局：${l.ending}\n单元：${l.unitKeys.join("、")}`
    ),
    "【关系线】",
    ...data.relationships.map(
      (r) =>
        `${r.characterIds.join(" ↔ ")}：${r.start}\n${r.changes.map((c) => `${c.unitKey} ${c.change}`).join("；")}\n终点：${r.ending}`
    ),
    "【伏笔】",
    ...data.threads.map(
      (t) =>
        `${t.promise}：${t.plantedUnitKey} → ${t.payoffUnitKey ?? "保留"}；${t.reason}`
    ),
    "【分单元规划】",
    ...data.units.map(
      (u) =>
        `${u.order}. ${u.title} [${u.key}]\n${u.summary}${u.dramaticBeat ? "\n" + formatDramaticBeat(u.dramaticBeat, u.order === data.units.length) : ""}`
    ),
    `【终局】${data.ending}`,
  ].join("\n\n");
}

type WritingPlan = ReturnType<typeof WritingPlanZ.parse>;
const episodePlanCache = new WeakMap<
  WritingArtifactSnapshot,
  {
    plan: WritingPlan;
    inputs: Map<string, { content: WritingPlan; hash: string }>;
  } | null
>();

function completeEpisodePlan(artifact: WritingArtifactSnapshot) {
  const parsed = WritingPlanZ.safeParse(artifact.content);
  if (
    !parsed.success ||
    stableHash(parsed.data) !== stableHash(artifact.content)
  )
    return null;
  const plan = parsed.data;
  if (artifact.text !== formatWritingPlan(plan)) {
    try {
      if (stableHash(JSON.parse(artifact.text)) !== stableHash(plan))
        return null;
    } catch {
      return null;
    }
  }
  const keys = new Set(plan.units.map((unit) => unit.key));
  const eventUnits = new Set(plan.events.map((event) => event.unitKey));
  if (
    keys.size !== plan.units.length ||
    eventUnits.size !== keys.size ||
    [...eventUnits].some((key) => !keys.has(key)) ||
    new Set(plan.events.map((event) => event.id)).size !== plan.events.length ||
    plan.events.some((event) => !event.causedByEventIds)
  )
    return null;
  const links = writingCausalLinks(
    artifact,
    plan.units.map((unit) => unit.key)
  );
  const declaredLinks = plan.events.reduce(
    (count, event) => count + (event.causedByEventIds?.length ?? 0),
    0
  );
  return links.length === declaredLinks ? plan : null;
}

export function writingPlanEpisodeInput(
  artifact: WritingArtifactSnapshot | undefined,
  unitKey: string
) {
  if (
    !artifact?.revisionId ||
    artifact.stale ||
    artifact.projectionStatus !== "current"
  )
    return;
  if (!episodePlanCache.has(artifact)) {
    const plan = completeEpisodePlan(artifact);
    episodePlanCache.set(artifact, plan ? { plan, inputs: new Map() } : null);
  }
  const cached = episodePlanCache.get(artifact);
  if (!cached) return;
  const existing = cached.inputs.get(unitKey);
  if (existing) return existing;
  const { plan } = cached;
  if (!plan.units.some((unit) => unit.key === unitKey)) return;
  // 编剧需要同时看到铺垫和结果，沿显式因果双向读取相关事件。
  const neighbors = new Map<string, Set<string>>();
  for (const event of plan.events)
    neighbors.set(event.id, new Set(event.causedByEventIds));
  for (const event of plan.events)
    for (const predecessor of event.causedByEventIds ?? [])
      neighbors.get(predecessor)?.add(event.id);
  const relevant = new Set(
    plan.events
      .filter((event) => event.unitKey === unitKey)
      .map((event) => event.id)
  );
  for (const id of relevant)
    for (const related of neighbors.get(id) ?? []) relevant.add(related);
  const content = {
    ...plan,
    // 保留全剧分集摘要，只让因果链上相关事件的场面参与本集版本依赖。
    units: plan.units.map(({ dramaticBeat, ...u }) =>
      dramaticBeat && relevant.has(dramaticBeat.eventId)
        ? { ...u, dramaticBeat }
        : u
    ),
    events: plan.events.filter((event) => relevant.has(event.id)),
  };
  const scoped = { content, hash: stableHash({ unitKey, content }) };
  cached.inputs.set(unitKey, scoped);
  return scoped;
}

export function writingCausalLinks(
  plan: WritingArtifactSnapshot | undefined,
  unitKeys: string[]
): WritingCausalLink[] {
  if (!plan?.revisionId || plan.projectionStatus !== "current") return [];
  const unitOrder = new Map(unitKeys.map((key, index) => [key, index]));
  const events = storyRecords(plan.content.events).flatMap((row, index) => {
    const event = WritingEventZ.safeParse(row).data;
    if (!event) return [];
    const order = unitOrder.get(event.unitKey);
    return order === undefined ? [] : [{ ...event, order, index }];
  });
  const byId = new Map<string, (typeof events)[number] | undefined>();
  for (const event of events)
    byId.set(event.id, byId.has(event.id) ? undefined : event);

  return events.flatMap((effect) => {
    if (!byId.get(effect.id)) return [];
    return [...new Set(effect.causedByEventIds ?? [])].flatMap((id) => {
      const cause = byId.get(id);
      if (
        !cause ||
        cause.order > effect.order ||
        (cause.order === effect.order && cause.index >= effect.index)
      )
        return [];
      return [
        {
          causeEventId: cause.id,
          causeUnitKey: cause.unitKey,
          effectEventId: effect.id,
          effectUnitKey: effect.unitKey,
          revisionId: plan.revisionId,
        },
      ];
    });
  });
}

function changedRecords(before: unknown, after: unknown) {
  const oldRows = new Map(storyRecords(before).map((row) => [row.id, row]));
  const newRows = new Map(storyRecords(after).map((row) => [row.id, row]));
  const rows: Record<string, unknown>[] = [];
  for (const id of new Set([...oldRows.keys(), ...newRows.keys()])) {
    if (typeof id !== "string" || !id) continue;
    const left = oldRows.get(id);
    const right = newRows.get(id);
    if (left && right && stableHash(left) === stableHash(right)) continue;
    if (left) rows.push(left);
    if (right) rows.push(right);
  }
  return rows;
}

function stringIds(value: unknown) {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string" && !!item)
    : [];
}

export function writingDependencyImpact(
  snapshot: Pick<WritingSnapshot, "artifacts" | "units">,
  artifact: WritingArtifactSnapshot,
  previous: Record<string, unknown>
): WritingDependencyImpact | undefined {
  if (artifact.projectionStatus !== "current") return;
  const { content } = artifact;
  const unitKeys = snapshot.units.map((unit) => unit.key);
  const affectedUnits = new Set<string>();
  const characterIds = new Set<string>();
  const eventIds = new Set<string>();
  const plan = snapshot.artifacts.find((entry) => entry.kind === "plan");
  const previousPlan =
    artifact.kind === "plan" ? { ...artifact, content: previous } : undefined;

  if (artifact.kind === "skeleton") {
    const characterChanges = [
      ...changedRecords(previous.characters, content.characters).map(
        (row) => row.id
      ),
      ...changedRecords(previous.arcs, content.arcs).map(
        (row) => row.characterId
      ),
      ...changedRecords(previous.facts, content.facts).map(
        (row) => row.subjectId
      ),
      ...changedRecords(previous.relationships, content.relationships).flatMap(
        (row) => stringIds(row.characterIds)
      ),
    ];
    for (const id of stringIds(characterChanges)) characterIds.add(id);
  } else if (previousPlan) {
    const planImpact = writingPlanningImpact(previous, content);
    planImpact?.changedUnits.forEach((key) => affectedUnits.add(key));
    for (const row of [
      ...storyRecords(previous.units),
      ...storyRecords(content.units),
    ]) {
      if (typeof row.key !== "string" || !affectedUnits.has(row.key)) continue;
      const beat = storyRecords([row.dramaticBeat])[0];
      if (typeof beat?.eventId === "string") eventIds.add(beat.eventId);
    }
    changedRecords(previous.threads, content.threads).forEach((row) => {
      stringIds([row.plantedUnitKey, row.payoffUnitKey]).forEach((key) =>
        affectedUnits.add(key)
      );
      stringIds([row.payoffEventId]).forEach((id) => eventIds.add(id));
    });
    changedRecords(
      previous.continuityRecords,
      content.continuityRecords
    ).forEach((row) => {
      stringIds([row.unitKey]).forEach((key) => affectedUnits.add(key));
      stringIds([row.eventId]).forEach((id) => eventIds.add(id));
    });
  }

  for (const row of changedRecords(previous.events, content.events)) {
    const event = WritingEventZ.safeParse(row).data;
    if (!event) continue;
    const plannedEvent =
      previousPlan ||
      storyRecords(plan?.content.events).some(
        (entry) => entry.id === event.id && entry.unitKey === event.unitKey
      );
    if (plannedEvent) eventIds.add(event.id);
    affectedUnits.add(event.unitKey);
    [event.actorId, ...event.characterIds].forEach((id) =>
      characterIds.add(id)
    );
  }

  const characterChanges = artifact.kind === "skeleton";
  const eventRows = storyRecords(plan?.content.events);
  if (characterChanges) {
    for (const row of eventRows) {
      const event = WritingEventZ.safeParse(row).data;
      if (
        event &&
        [event.actorId, ...event.characterIds].some((id) =>
          characterIds.has(id)
        )
      )
        eventIds.add(event.id);
    }
    for (const entry of snapshot.artifacts) {
      if (entry.projectionStatus !== "current" || entry.unitKey === "global")
        continue;
      if (
        stringIds(entry.content.characterIds).some((id) => characterIds.has(id))
      )
        affectedUnits.add(entry.unitKey);
    }
  }

  // 沿作者写明的因果关系追踪后续影响，兼顾删除前存在的关联。
  const links = [
    ...writingCausalLinks(plan, unitKeys),
    ...writingCausalLinks(previousPlan, unitKeys),
  ];
  const byCause = new Map<string, WritingCausalLink[]>();
  for (const link of links) {
    const existing = byCause.get(link.causeEventId);
    if (existing) existing.push(link);
    else byCause.set(link.causeEventId, [link]);
  }
  for (const id of eventIds)
    for (const link of byCause.get(id) ?? []) eventIds.add(link.effectEventId);
  for (const row of [
    ...eventRows,
    ...storyRecords(previousPlan?.content.events),
  ])
    if (
      typeof row.id === "string" &&
      eventIds.has(row.id) &&
      typeof row.unitKey === "string"
    )
      affectedUnits.add(row.unitKey);

  if (!affectedUnits.size && !characterIds.size && !eventIds.size) return;
  return {
    artifactKind: artifact.kind,
    unitKey: artifact.unitKey,
    revisionId: artifact.revisionId,
    affectedUnitKeys: unitKeys.filter((key) => affectedUnits.has(key)),
    characterIds: [...characterIds].sort(),
    eventIds: [...eventIds].sort(),
  };
}
