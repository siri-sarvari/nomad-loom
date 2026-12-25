import { RegistryError } from "./api";

export type Read<T> =
  | { resource: string; status: "ready"; value: T }
  | {
      resource: string;
      status: "failed";
      message: string;
      error: unknown;
    };

export function failureCode(read: Read<unknown>) {
  if (read.status !== "failed") return undefined;
  return read.error instanceof RegistryError ? read.error.code : undefined;
}

export class ReadSuperseded extends Error {
  constructor() {
    super("Registry read was superseded.");
    this.name = "ReadSuperseded";
  }
}

export function resourceKey(...parts: readonly (string | number)[]) {
  return JSON.stringify(parts);
}

export function failedRead<T>(resource: string, error: unknown): Read<T> {
  return {
    resource,
    status: "failed",
    message:
      error instanceof Error && error.message
        ? error.message
        : "Registry request failed.",
    error,
  };
}

// Individual reads settle independently; route revalidation refreshes all
// reads of a route, and the router keeps the previous snapshot while loading.
export async function readResource<T>(
  resource: string,
  signal: AbortSignal | undefined,
  load: (signal: AbortSignal | undefined) => Promise<T>,
): Promise<Read<T>> {
  if (signal?.aborted) throw new ReadSuperseded();
  try {
    const value = await load(signal);
    if (signal?.aborted) throw new ReadSuperseded();
    return { resource, status: "ready", value };
  } catch (error) {
    if (error instanceof ReadSuperseded || signal?.aborted)
      throw new ReadSuperseded();
    return failedRead(resource, error);
  }
}
