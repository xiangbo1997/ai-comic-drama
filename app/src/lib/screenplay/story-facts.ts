import { confirmedSuggestion } from "./requirements-suggestions";
import {
  currentReview,
  WritingCharacterZ,
  WritingEventZ,
  WritingFactZ,
  WritingPlanZ,
  WritingSkeletonZ,
  WritingStoryBriefZ,
  writingUpstreamKinds,
} from "./contracts";
import { screenplayBody, selectWritingContinuity } from "./continuity";
import type {
  WritingArtifactKind,
  WritingArtifactSnapshot,
  WritingSnapshot,
  WritingStoryFact,
} from "./types";

function storyRecordEntries(
  value: unknown
): Array<[number, Record<string, unknown>]> {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item, index) =>
    item && typeof item === "object" && !Array.isArray(item)
      ? [[index, item]]
      : []
  );
}

export function storyRecords(value: unknown): Record<string, unknown>[] {
  return storyRecordEntries(value).map(([, record]) => record);
}

const continuityKinds = {
  timeline: "timeline",
  knowledge: "character",
  prop: "prop",
  finance: "finance",
  fact: "setting",
} satisfies Record<string, WritingStoryFact["kind"]>;

function artifactFacts(
  artifact: WritingArtifactSnapshot,
  revisionSource: string | undefined,
  activeUnitKeys: Set<string>
): WritingStoryFact[] {
  if (!artifact.revisionId || artifact.projectionStatus !== "current")
    return [];
  const { content, revisionId, contentHash, unitKey } = artifact;
  const userSetting = artifact.kind === "idea" && revisionSource === "human";
  const confirmed =
    userSetting || (currentReview(artifact) && artifact.confirmed);
  const source: WritingStoryFact["source"] = {
    artifactKind: artifact.kind,
    revisionId,
    contentHash,
    kind: userSetting
      ? "user_setting"
      : artifact.confirmed
        ? "confirmed_stage"
        : revisionSource === "ai"
          ? "ai_inference"
          : "pending_confirmation",
  };
  const status = artifact.stale
    ? "stale"
    : confirmed
      ? "confirmed"
      : "proposed";
  const facts: WritingStoryFact[] = [];
  const prose =
    artifact.kind === "script" ? screenplayBody(artifact.text) : artifact.text;
  const add = (
    kind: WritingStoryFact["kind"],
    path: string,
    value: WritingStoryFact["value"],
    key = unitKey,
    quote?: string
  ) => {
    if (key !== "global" && !activeUnitKeys.has(key)) return;
    facts.push({
      id: `${revisionId}:${path}`,
      kind,
      unitKey: key,
      path,
      value,
      ...(quote?.trim() && prose.includes(quote) ? { evidence: quote } : {}),
      source,
      status,
    });
  };
  if (artifact.kind === "idea") {
    if (artifact.text.trim()) add("setting", "text", artifact.text);
    const baseline = content.storyRequirements;
    if (baseline && typeof baseline === "object" && "ending" in baseline) {
      const addRequirement = (path: string, value: WritingStoryFact["value"]) =>
        facts.push({
          id: `${revisionId}:${path}`,
          kind: "setting",
          unitKey: "global",
          path,
          value,
          source: { ...source, kind: "user_setting" },
          // 早先采用的建议会带着“待确认”存下来，不能显示成已确认。
          status: artifact.stale
            ? "stale"
            : typeof value === "string" && confirmedSuggestion(value) !== value
              ? "proposed"
              : "confirmed",
        });
      if ("brief" in baseline) {
        const brief = WritingStoryBriefZ.safeParse(baseline.brief).data;
        for (const [field, value] of Object.entries(brief ?? {}))
          addRequirement(`storyRequirements.brief.${field}`, value);
      }
      const ending = baseline.ending;
      if (ending && typeof ending === "object" && "status" in ending) {
        const decision =
          ending.status === "undecided"
            ? { status: "undecided" }
            : ending.status === "decided" &&
                "direction" in ending &&
                typeof ending.direction === "string"
              ? { status: "decided", direction: ending.direction }
              : undefined;
        if (decision) addRequirement("storyRequirements.ending", decision);
      }
    }
    return facts;
  }
  if (artifact.kind === "skeleton") {
    if (typeof content.ending === "string" && content.ending.trim())
      add("setting", "ending", content.ending);
    storyRecordEntries(content.characters).forEach(([i, row]) => {
      const character = WritingCharacterZ.safeParse(row).data;
      if (character) add("character", `characters.${i}`, character);
    });
    storyRecordEntries(content.relationships).forEach(([i, row]) => {
      const relationship = WritingSkeletonZ.shape.relationships.safeParse([row])
        .data?.[0];
      if (relationship) add("character", `relationships.${i}`, relationship);
    });
  }
  storyRecordEntries(content.facts).forEach(([i, row]) => {
    const fact = WritingFactZ.safeParse(row).data;
    if (!fact) return;
    const { evidence, ...value } = fact;
    add(
      "setting",
      `facts.${i}`,
      value,
      fact.establishedUnitKey || unitKey,
      evidence
    );
  });
  storyRecordEntries(content.events).forEach(([i, row]) => {
    const event = WritingEventZ.safeParse(row).data;
    if (!event || (unitKey !== "global" && event.unitKey !== unitKey)) return;
    const { evidence, ...value } = event;
    add("event", `events.${i}`, value, event.unitKey, evidence);
  });
  if (artifact.kind === "plan") {
    const events = new Map(
      storyRecords(content.events).map((row) => [row.id, row])
    );
    storyRecordEntries(content.continuityRecords).forEach(([i, row]) => {
      const record = WritingPlanZ.shape.continuityRecords.safeParse([row])
        .data?.[0];
      if (!record) return;
      const event = WritingEventZ.safeParse(events.get(record.eventId)).data;
      if (!event || event.unitKey !== record.unitKey) return;
      add(
        continuityKinds[record.kind],
        `continuityRecords.${i}`,
        record,
        record.unitKey
      );
    });
  }
  return facts;
}

export function writingFactLedger(
  snapshot: Pick<WritingSnapshot, "artifacts" | "units">,
  revisionSources: ReadonlyMap<string, string>
): WritingStoryFact[] {
  const activeUnitKeys = new Set(snapshot.units.map((unit) => unit.key));
  return snapshot.artifacts.flatMap((artifact) =>
    artifactFacts(
      artifact,
      revisionSources.get(artifact.revisionId),
      activeUnitKeys
    )
  );
}

export function selectWritingStoryFacts(
  snapshot: WritingSnapshot,
  kind: WritingArtifactKind,
  unitKey: string,
  targetRevisionId?: string
): WritingStoryFact[] {
  if (!snapshot.factLedger?.length || kind === "idea") return [];
  const upstream = writingUpstreamKinds(kind);
  const prior =
    unitKey === "global" ? [] : selectWritingContinuity(snapshot, unitKey);
  const priorEvents = new Set(
    prior.map((event) => `${event.revisionId}:${event.eventId}`)
  );
  const plannedEvents = storyRecords(
    snapshot.artifacts.find((item) => item.kind === "plan" && !item.stale)
      ?.content.events
  )
    .filter((event) => event.unitKey === unitKey)
    .flatMap((event) => WritingEventZ.safeParse(event).data ?? []);
  const plannedEventIds = new Set(plannedEvents.map((event) => event.id));
  const causalEvents = new Set(
    snapshot.causalLinks
      ?.filter((link) => plannedEventIds.has(link.effectEventId))
      .map((link) => `${link.revisionId}:${link.causeEventId}`)
  );
  const targetCharacters = new Set([
    ...plannedEvents.flatMap((event) => [event.actorId, ...event.characterIds]),
    ...snapshot.artifacts
      .filter(
        (artifact) =>
          artifact.unitKey === unitKey &&
          !artifact.stale &&
          artifact.projectionStatus === "current" &&
          (artifact.revisionId === targetRevisionId ||
            upstream.includes(artifact.kind))
      )
      .flatMap((artifact) =>
        Array.isArray(artifact.content.characterIds)
          ? artifact.content.characterIds
          : []
      ),
  ]);
  const relevant = snapshot.factLedger.filter((fact) => {
    if (fact.status !== "confirmed" || fact.source.artifactKind === "idea")
      return false;
    if (
      fact.kind === "event" &&
      typeof fact.value === "object" &&
      priorEvents.has(`${fact.source.revisionId}:${fact.value.id}`)
    )
      return true;
    if (
      fact.source.revisionId !== targetRevisionId &&
      !upstream.includes(fact.source.artifactKind)
    )
      return false;
    if (
      fact.kind === "event" &&
      typeof fact.value === "object" &&
      causalEvents.has(`${fact.source.revisionId}:${fact.value.id}`)
    )
      return true;
    if (unitKey === "global") return fact.unitKey === "global";
    if (fact.unitKey === unitKey) return true;
    if (fact.unitKey !== "global") return false;
    if (fact.kind !== "character" || typeof fact.value !== "object")
      return true;
    return (
      targetCharacters.has(fact.value.id) ||
      targetCharacters.has(fact.value.subjectId) ||
      (Array.isArray(fact.value.characterIds) &&
        fact.value.characterIds.some((id) => targetCharacters.has(id)))
    );
  });
  // 工作区账本保留完整事实，模型只读取与本轮相关的有界资料。
  const ordered = [
    ...relevant.filter((fact) => fact.unitKey === unitKey),
    ...relevant.filter((fact) => fact.unitKey !== unitKey),
  ];
  const selected: WritingStoryFact[] = [];
  let length = 0;
  for (const fact of ordered) {
    const size = JSON.stringify(fact).length;
    if (length + size > 14_000) continue;
    selected.push(fact);
    length += size;
    if (selected.length === 24) break;
  }
  return selected;
}

const shown = (value: unknown) =>
  typeof value === "string" ? value.trim() : "";

/** 把一条记录写成作者能读的话。编号换成人名，认不出的编号不显示。 */
export function storyFactText(
  fact: WritingStoryFact,
  names: ReadonlyMap<string, string>
): string {
  const { value } = fact;
  if (typeof value === "string") return value;
  if (fact.path === "storyRequirements.ending")
    return value.status === "decided"
      ? `结局：${shown(value.direction)}`
      : "结局还没定";
  const name = (id: unknown) => names.get(shown(id)) ?? "";
  const lines = (...rows: [string, unknown][]) =>
    rows
      .filter(([, text]) => shown(text))
      .map(([label, text]) => label + shown(text))
      .join("\n");
  if (Array.isArray(value.characterIds) && shown(value.development))
    return lines([
      value.characterIds.map(name).filter(Boolean).join("和") + "：",
      value.development,
    ]);
  if (shown(value.name))
    return lines(
      [`${shown(value.name)}：`, value.description],
      ["想要：", value.goal],
      ["弱点：", value.flaw],
      ["变化：", value.arc]
    );
  if (shown(value.value)) {
    const subject = name(value.subjectId);
    return `${subject && subject + "："}${shown(value.value)}${shown(value.unit)}`;
  }
  if (shown(value.action)) {
    const outcome = shown(value.outcome);
    return `${name(value.actorId)}${shown(value.action)}${outcome && `，${outcome}`}`;
  }
  return shown(value.change);
}

/** 骨架里的人物编号对应的名字。 */
export function storyCharacterNames(
  snapshot: Pick<WritingSnapshot, "artifacts">
) {
  return new Map(
    snapshot.artifacts.flatMap(({ content }) =>
      storyRecords(content.characters).flatMap((row) =>
        shown(row.id) && shown(row.name)
          ? [[shown(row.id), shown(row.name)] as const]
          : []
      )
    )
  );
}
