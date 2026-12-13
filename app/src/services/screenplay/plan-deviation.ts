import { WritingPlanZ } from "@/lib/screenplay/contracts";
import { readWritingPlanDeviations } from "@/lib/screenplay/plan-deviation";
import {
  editWritingArtifact,
  readWritingWorkspace,
  WritingStoreError,
} from "./store";

export async function acceptWritingPlanDeviation(
  userId: string,
  workspaceId: string,
  input: {
    unitKey: string;
    candidateRevisionId: string;
    eventId: string;
    expectedVersion: number;
  }
) {
  const snapshot = await readWritingWorkspace(userId, workspaceId);
  const script = snapshot.artifacts.find(
    ({ kind, unitKey }) => kind === "script" && unitKey === input.unitKey
  );
  const plan = snapshot.artifacts.find(
    ({ kind, unitKey }) => kind === "plan" && unitKey === "global"
  );
  if (
    snapshot.version !== input.expectedVersion ||
    script?.candidate?.revisionId !== input.candidateRevisionId ||
    !plan?.confirmed ||
    plan.stale
  ) {
    throw new WritingStoreError("候选或规划版本已变化，请重新核对偏差", 409);
  }
  const choices = readWritingPlanDeviations(script.candidate).filter(
    (item) =>
      item.planRevisionId === plan.revisionId &&
      item.unitKey === input.unitKey &&
      item.eventId === input.eventId
  );
  const current = WritingPlanZ.safeParse(plan.content).data;
  const original = current?.events.find(
    ({ id, unitKey }) => id === input.eventId && unitKey === input.unitKey
  );
  if (
    !choices.length ||
    !current ||
    !original ||
    choices.some((choice) => original[choice.field] !== choice.before)
  ) {
    throw new WritingStoreError("未找到当前规划可确认的事件偏差", 409);
  }
  const updated = {
    ...original,
    ...Object.fromEntries(choices.map(({ field, after }) => [field, after])),
  };
  const content = {
    ...plan.content,
    events: (plan.content.events as unknown[]).map((event, index) =>
      current.events[index]?.id === original.id ? updated : event
    ),
  };
  return editWritingArtifact(userId, workspaceId, {
    artifactId: plan.id,
    expectedVersion: input.expectedVersion,
    content,
    text: JSON.stringify(content, null, 2),
    planningEventId: original.id,
    approvedDeviationRevisionId: input.candidateRevisionId,
  });
}
