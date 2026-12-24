export type RemovalNotice = {
  jobId: string;
  namespace: string;
};

function nonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

export function readRemovalNotice(state: unknown): RemovalNotice | null {
  if (typeof state !== "object" || state === null) return null;
  const value = (state as { removalNotice?: unknown }).removalNotice;
  if (typeof value !== "object" || value === null) return null;
  const notice = value as Record<string, unknown>;
  if (!nonEmptyString(notice.jobId) || !nonEmptyString(notice.namespace))
    return null;
  return { jobId: notice.jobId, namespace: notice.namespace };
}

export function formatRemovalNotice(notice: RemovalNotice) {
  return `${notice.jobId} was removed from namespace ${notice.namespace}. Every registered version and its original inputs were deleted. Workloads were not stopped.`;
}
