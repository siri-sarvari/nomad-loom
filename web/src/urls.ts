export type Selection = { namespace: string; q?: string };
export type Job = Selection & { id: string };
export type Version = Job & { version: number };
export type Route =
  | { page: "redirect" }
  | { page: "register" }
  | { page: "jobs"; namespace: string; q: string }
  | { page: "overview"; namespace: string; q: string; id: string }
  | {
      page: "version";
      namespace: string;
      q: string;
      id: string;
      version: number;
    };

export function validNamespace(namespace: string) {
  return /^[a-zA-Z0-9-]{1,128}$/.test(namespace);
}
function validId(id: string) {
  return id && !/^\.{1,3}$/.test(id);
}
function validVersion(n: number) {
  return Number.isSafeInteger(n) && n > 0;
}

function link(path: string, { namespace, q }: Selection) {
  const query = new URLSearchParams({ namespace });
  if (q) query.set("q", q);
  return path + "?" + query;
}
function jobPath({ id }: Job) {
  if (!validId(id)) throw new Error("Invalid job ID");
  return "/ui/jobs/" + encodeURIComponent(id);
}
export const jobsUrl = (selection: Selection = { namespace: "default" }) =>
  link("/ui/jobs", selection);
export const jobUrl = (job: Job) => link(jobPath(job), job);
export function versionUrl(target: Version) {
  if (!validVersion(target.version)) throw new Error("Invalid version");
  return link(jobPath(target) + "/versions/" + target.version, target);
}
export const registerUrl = "/ui/register";

// Split before decoding. Router parameters can collapse literal escape text.
export function readRoute({
  pathname,
  search,
}: Pick<Location, "pathname" | "search">): Route | null {
  if (pathname === "/" || pathname === "/ui")
    return { page: "redirect" } as const;
  if (pathname === registerUrl) return { page: "register" } as const;
  const match = /^\/ui\/jobs(?:\/([^/]+)(?:\/versions\/([1-9]\d*))?)?$/.exec(
    pathname,
  );
  if (!match) return null;
  try {
    decodeURIComponent(search);
    const params = new URLSearchParams(search);
    const namespace = params.get("namespace") ?? "default";
    if (
      !validNamespace(namespace) ||
      params.getAll("namespace").length > 1 ||
      params.getAll("q").length > 1
    )
      return null;
    const selection = { namespace, q: params.get("q") ?? "" };
    if (!match[1]) return { page: "jobs", ...selection } as const;
    const id = decodeURIComponent(match[1]);
    if (!validId(id)) return null;
    if (!match[2]) return { page: "overview", ...selection, id } as const;
    const version = Number(match[2]);
    if (validVersion(version))
      return { page: "version", ...selection, id, version } as const;
  } catch {
    // Invalid percent encoding or UTF-8.
  }
  return null;
}
