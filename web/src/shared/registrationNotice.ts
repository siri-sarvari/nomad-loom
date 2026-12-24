export type RegistrationNotice = {
  jobId: string;
  namespace: string;
  version: number;
  defaultVersion: number | null;
  defaultUnconfirmed: boolean;
};

function isSafeCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

export function readRegistrationNotice(
  state: unknown,
): RegistrationNotice | null {
  if (typeof state !== "object" || state === null) return null;
  const value = (state as { registrationNotice?: unknown }).registrationNotice;
  if (typeof value !== "object" || value === null) return null;
  const notice = value as Record<string, unknown>;
  if (
    typeof notice.jobId !== "string" ||
    !notice.jobId ||
    typeof notice.namespace !== "string" ||
    !notice.namespace ||
    !isSafeCount(notice.version) ||
    (notice.defaultVersion !== null && !isSafeCount(notice.defaultVersion)) ||
    typeof notice.defaultUnconfirmed !== "boolean"
  )
    return null;
  return {
    jobId: notice.jobId,
    namespace: notice.namespace,
    version: notice.version,
    defaultVersion: notice.defaultVersion,
    defaultUnconfirmed: notice.defaultUnconfirmed,
  };
}

export function formatRegistrationNotice(notice: RegistrationNotice) {
  const registered = `Registered ${notice.jobId} v${notice.version} in namespace ${notice.namespace}. No workloads were started.`;
  if (notice.defaultVersion !== null)
    return `${registered} Default version is v${notice.defaultVersion}.`;
  if (notice.defaultUnconfirmed)
    return `${registered} Could not confirm the current default; check version history.`;
  return registered;
}
