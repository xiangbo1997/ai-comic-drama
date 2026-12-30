import { stableHash } from "@/lib/stable-hash";
import { WritingPlanZ } from "./contracts";
import type { WritingArtifactSnapshot } from "./types";

export function writingPlanningImpact(
  previous: unknown,
  current: unknown
): WritingArtifactSnapshot["planningImpact"] {
  const before = WritingPlanZ.safeParse(previous);
  const after = WritingPlanZ.safeParse(current);
  if (!before.success || !after.success) return undefined;
  const left = before.data;
  const right = after.data;

  const changed = <T>(oldRows: T[], newRows: T[], key: (row: T) => string) => {
    const oldById = new Map(
      oldRows.map((row) => [key(row), JSON.stringify(row)])
    );
    const newById = new Map(
      newRows.map((row) => [key(row), JSON.stringify(row)])
    );
    return new Set(
      [...oldById.keys(), ...newById.keys()].filter(
        (id) => oldById.get(id) !== newById.get(id)
      )
    );
  };
  const unitKeys = changed(left.units, right.units, (row) => row.key);
  const eventIds = changed(left.events, right.events, (row) => row.id);
  for (const unit of [...left.units, ...right.units])
    if (unitKeys.has(unit.key) && unit.dramaticBeat)
      eventIds.add(unit.dramaticBeat.eventId);
  const changes = [...left.events, ...right.events].filter((event) =>
    eventIds.has(event.id)
  );
  changes.forEach((event) => unitKeys.add(event.unitKey));
  const nextUnits = new Set(
    right.units
      .filter((unit) =>
        right.units.some(
          (previousUnit) =>
            previousUnit.order === unit.order - 1 &&
            unitKeys.has(previousUnit.key)
        )
      )
      .map((unit) => unit.key)
  );
  const characters = new Set(
    changes.flatMap((event) => [event.actorId, ...event.characterIds])
  );
  const storylines = changed(
    left.storylines,
    right.storylines,
    (row) => row.id
  );
  const relationships = changed(
    left.relationships,
    right.relationships,
    (row) => row.id
  );
  const threads = changed(left.threads, right.threads, (row) => row.id);
  const continuity = changed(
    left.continuityRecords ?? [],
    right.continuityRecords ?? [],
    (row) => row.id
  );
  for (const line of [...left.storylines, ...right.storylines])
    if (
      line.eventIds.some((id) => eventIds.has(id)) ||
      line.unitKeys.some((key) => unitKeys.has(key))
    )
      storylines.add(line.id);
  for (const relation of [...left.relationships, ...right.relationships])
    if (
      relation.changes.some(
        (change) => eventIds.has(change.eventId) || unitKeys.has(change.unitKey)
      ) ||
      relation.characterIds.some((id) => characters.has(id))
    )
      relationships.add(relation.id);
  for (const thread of [...left.threads, ...right.threads])
    if (
      unitKeys.has(thread.plantedUnitKey) ||
      (thread.payoffUnitKey && unitKeys.has(thread.payoffUnitKey)) ||
      (thread.payoffEventId && eventIds.has(thread.payoffEventId))
    )
      threads.add(thread.id);
  for (const record of [
    ...(left.continuityRecords ?? []),
    ...(right.continuityRecords ?? []),
  ])
    if (eventIds.has(record.eventId) || unitKeys.has(record.unitKey))
      continuity.add(record.id);
  return {
    changedUnits: [...unitKeys],
    nextUnits: [...nextUnits].filter((key) => !unitKeys.has(key)),
    characters: [...characters],
    storylines: [...storylines],
    relationships: [...relationships],
    threads: [...threads],
    continuity: [...continuity],
  };
}

export function isScopedPlanningEventEdit(
  previous: Record<string, unknown>,
  current: Record<string, unknown>,
  eventId: string,
  characters: unknown
) {
  const before = WritingPlanZ.safeParse(previous);
  const after = WritingPlanZ.safeParse(current);
  if (!before.success || !after.success || !Array.isArray(characters))
    return false;
  const events = current.events as unknown[];
  const oldEvents = previous.events as unknown[];
  const index = before.data.events.findIndex((event) => event.id === eventId);
  const original = before.data.events[index];
  const edited = after.data.events[index];
  const known = new Set(characters.map((character) => character?.id));
  const originalUnit = before.data.units.find(
    (u) => u.key === original?.unitKey
  );
  const replacement = after.data.units.find((u) => u.key === original?.unitKey);
  const changedBeat =
    stableHash(originalUnit?.dramaticBeat) !==
    stableHash(replacement?.dramaticBeat);
  // 只允许随所选事件修改已绑定的场面。还原该场面和事件后，其他字段须和父版本一致。
  if (
    changedBeat &&
    (originalUnit?.dramaticBeat?.eventId !== eventId ||
      replacement?.dramaticBeat?.eventId !== eventId)
  )
    return false;
  const units = current.units as Record<string, unknown>[];
  if (
    changedBeat &&
    stableHash(replacement?.dramaticBeat) !==
      stableHash(units.find((u) => u.key === original.unitKey)?.dramaticBeat)
  )
    return false;
  return (
    !!original &&
    edited?.id === eventId &&
    original.unitKey === edited.unitKey &&
    before.data.events.filter((event) => event.id === eventId).length === 1 &&
    [edited.actorId, ...edited.characterIds].every((id) => known.has(id)) &&
    stableHash(edited) === stableHash(events[index]) &&
    (changedBeat || stableHash(original) !== stableHash(edited)) &&
    stableHash({
      ...current,
      units: changedBeat
        ? units.map((u) =>
            u.key === original.unitKey
              ? { ...u, dramaticBeat: originalUnit?.dramaticBeat }
              : u
          )
        : units,
      events: events.map((event, at) =>
        at === index ? oldEvents[index] : event
      ),
    }) === stableHash(previous)
  );
}
