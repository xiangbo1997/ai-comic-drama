export interface SourceSnapshot {
  sourceRevisionId: string;
  sourceHash: string;
  dependenciesHash: string;
  schemaVersion: number;
  inputManifest: Record<string, unknown>;
}

export interface WritingRevisionSnapshotInput {
  id: string;
  contentHash: string;
  dependenciesHash: string;
  inputManifest?: unknown;
}

export interface AssetRevisionSnapshotInput {
  id: string;
  contentHash: string;
}

export interface CompositionSnapshotInput {
  revisionId: string;
  inputHash: string;
  manifest?: unknown;
}

function objectManifest(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return { ...(value as Record<string, unknown>) };
}

export function sourceSnapshotFromWritingRevision(
  input: WritingRevisionSnapshotInput
): SourceSnapshot {
  return {
    sourceRevisionId: input.id,
    sourceHash: input.contentHash,
    dependenciesHash: input.dependenciesHash,
    schemaVersion: 1,
    inputManifest: objectManifest(input.inputManifest),
  };
}

export function sourceSnapshotFromAssetRevision(
  input: AssetRevisionSnapshotInput
): SourceSnapshot {
  return {
    sourceRevisionId: input.id,
    sourceHash: input.contentHash,
    dependenciesHash: input.contentHash,
    schemaVersion: 1,
    inputManifest: {},
  };
}

export function sourceSnapshotFromComposition(
  input: CompositionSnapshotInput
): SourceSnapshot {
  return {
    sourceRevisionId: input.revisionId,
    sourceHash: input.inputHash,
    dependenciesHash: input.inputHash,
    schemaVersion: 1,
    inputManifest: objectManifest(input.manifest),
  };
}
