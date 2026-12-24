// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { sourceFilename, SourceViewer } from "./SourceViewer";

if (!Range.prototype.getClientRects) {
  Range.prototype.getClientRects = function () {
    return {
      length: 0,
      item: () => null,
      [Symbol.iterator]: function* () {
        // Empty list.
      },
    } as unknown as DOMRectList;
  };
}
if (!Range.prototype.getBoundingClientRect) {
  Range.prototype.getBoundingClientRect = () =>
    ({
      x: 0,
      y: 0,
      width: 0,
      height: 0,
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
      toJSON: () => ({}),
    }) as DOMRect;
}

const originalCreateObjectURL = URL.createObjectURL;
const originalRevokeObjectURL = URL.revokeObjectURL;

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    media: "",
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
});

afterEach(() => {
  cleanup();
  if (originalCreateObjectURL) URL.createObjectURL = originalCreateObjectURL;
  else delete (URL as Partial<typeof URL>).createObjectURL;
  if (originalRevokeObjectURL) URL.revokeObjectURL = originalRevokeObjectURL;
  else delete (URL as Partial<typeof URL>).revokeObjectURL;
  localStorage.clear();
  sessionStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const target = { namespace: "production", id: "catalog-api" };
const version = 3;
const jobspec =
  '\uFEFF# café 雪 sentinel-secret\r\nvariable "serial" { type = number }\r\njob "catalog-api" {\r\n  namespace = "production"\r\n  task "app" { driver = "docker" }\r\n}\r\n';
const variables = '{"serial":9007199254740993,"ratio":0.10000000000000001}';

function sourceResponse(jobspec: string, variablesJson: string) {
  return new Response(
    `{"jobspec":${JSON.stringify(jobspec)},"variables":${variablesJson}}`,
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
}

function captureDownloads() {
  const blobs = new Map<string, Blob>();
  const anchors: Array<{ download: string; href: string }> = [];
  let count = 0;
  const createObjectURL = vi.fn((blob: Blob) => {
    const url = `blob:source-${++count}`;
    blobs.set(url, blob);
    return url;
  });
  const revokeObjectURL = vi.fn();
  URL.createObjectURL = createObjectURL;
  URL.revokeObjectURL = revokeObjectURL;
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    anchors.push({
      download: this.download,
      href: this.getAttribute("href") ?? "",
    });
  });
  return { blobs, anchors, createObjectURL, revokeObjectURL };
}

async function blobBytes(blob: Blob) {
  const buffer = await new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
  return new Uint8Array(buffer);
}

it("escapes unsafe filename characters and literal escape markers distinctly", () => {
  expect(
    sourceFilename(
      { namespace: "production", id: "catalog-api", version: 3 },
      "jobspec",
    ),
  ).toBe("production_catalog-api_v3.nomad");
  expect(
    sourceFilename(
      { namespace: "production", id: "catalog-api", version: 3 },
      "variables",
    ),
  ).toBe("production_catalog-api_v3.variables.json");
  expect(
    sourceFilename(
      { namespace: "dev space", id: "a/b%2F雪?#!(x)", version: 7 },
      "jobspec",
    ),
  ).toBe("dev~20space_a~2Fb~252F~E9~9B~AA~3F~23~21~28x~29_v7.nomad");
  expect(
    sourceFilename(
      { namespace: "production", id: "a/b", version: 1 },
      "jobspec",
    ),
  ).toBe("production_a~2Fb_v1.nomad");
  expect(
    sourceFilename(
      { namespace: "production", id: "a_2Fb", version: 1 },
      "jobspec",
    ),
  ).toBe("production_a~5F2Fb_v1.nomad");
  expect(
    sourceFilename(
      { namespace: "production", id: "a%2Fb", version: 1 },
      "jobspec",
    ),
  ).toBe("production_a~252Fb_v1.nomad");
  expect(
    sourceFilename(
      { namespace: "production", id: "a_252Fb", version: 1 },
      "jobspec",
    ),
  ).toBe("production_a~5F252Fb_v1.nomad");
  expect(
    sourceFilename(
      { namespace: "production", id: "a~2Fb", version: 1 },
      "jobspec",
    ),
  ).toBe("production_a~7E2Fb_v1.nomad");
  expect(
    sourceFilename({ namespace: "a_b", id: "c", version: 1 }, "jobspec"),
  ).toBe("a~5Fb_c_v1.nomad");
  expect(
    sourceFilename({ namespace: "a", id: "b_c", version: 1 }, "jobspec"),
  ).toBe("a_b~5Fc_v1.nomad");
});

it("fetches source only on request and downloads exact inputs separately", async () => {
  const user = userEvent.setup();
  const downloads = captureDownloads();
  const logs = [
    vi.spyOn(console, "log").mockImplementation(() => {}),
    vi.spyOn(console, "warn").mockImplementation(() => {}),
    vi.spyOn(console, "error").mockImplementation(() => {}),
  ];
  const send = vi.fn(async () => sourceResponse(jobspec, variables));
  vi.stubGlobal("fetch", send);
  const { unmount } = render(
    <SourceViewer target={target} version={version} />,
  );

  expect(
    screen.getByText("Namespace: production · Job: catalog-api · Version: 3"),
  ).toBeTruthy();
  expect(
    screen.getByText("Original inputs may contain unmasked sensitive values."),
  ).toBeTruthy();
  expect(screen.getByRole("button", { name: "View source" })).toBeTruthy();
  expect(send).not.toHaveBeenCalled();

  await user.click(screen.getByRole("button", { name: "View source" }));
  const sourceRegion = await screen.findByRole("region", {
    name: "Source for production / catalog-api v3",
  });
  expect(send).toHaveBeenCalledTimes(1);
  expect(send).toHaveBeenCalledWith(
    "/v1/jobs/catalog-api/versions/3/source?namespace=production",
    expect.objectContaining({ method: "GET", cache: "no-store" }),
  );
  await waitFor(() => expect(document.activeElement).toBe(sourceRegion));
  expect(
    screen.getByRole("tab", { name: "Jobspec" }).getAttribute("aria-selected"),
  ).toBe("true");
  const jobspecEditor = await screen.findByRole("textbox", {
    name: "Original jobspec HCL",
  });
  expect(jobspecEditor.textContent).toContain("café 雪 sentinel-secret");

  await user.click(screen.getByRole("button", { name: "Download jobspec" }));
  expect(downloads.anchors.at(-1)).toEqual({
    download: "production_catalog-api_v3.nomad",
    href: "blob:source-1",
  });
  const jobspecBlob = downloads.blobs.get("blob:source-1")!;
  expect(Array.from(await blobBytes(jobspecBlob))).toEqual(
    Array.from(new TextEncoder().encode(jobspec)),
  );

  await user.click(screen.getByRole("tab", { name: "Variables" }));
  const variablesEditor = await screen.findByRole("textbox", {
    name: "Variable values JSON",
  });
  expect(variablesEditor.textContent).toContain("9007199254740993");
  await user.click(screen.getByRole("button", { name: "Download variables" }));
  expect(downloads.anchors.at(-1)).toEqual({
    download: "production_catalog-api_v3.variables.json",
    href: "blob:source-2",
  });
  const variablesBlob = downloads.blobs.get("blob:source-2")!;
  expect(new TextDecoder().decode(await blobBytes(variablesBlob))).toBe(
    variables,
  );
  expect(send).toHaveBeenCalledTimes(1);

  expect(location.href).not.toContain("sentinel-secret");
  expect(location.href).not.toContain("9007199254740993");
  expect(JSON.stringify(localStorage)).not.toContain("sentinel-secret");
  expect(JSON.stringify(sessionStorage)).not.toContain("sentinel-secret");
  for (const log of logs) {
    expect(JSON.stringify(log.mock.calls)).not.toContain("sentinel-secret");
    expect(JSON.stringify(log.mock.calls)).not.toContain("9007199254740993");
  }

  await user.click(screen.getByRole("button", { name: "Hide source" }));
  expect(
    screen.queryByRole("region", {
      name: "Source for production / catalog-api v3",
    }),
  ).toBeNull();
  expect(
    screen.queryByRole("textbox", { name: "Original jobspec HCL" }),
  ).toBeNull();
  expect(downloads.revokeObjectURL.mock.calls).toEqual([
    ["blob:source-1"],
    ["blob:source-2"],
  ]);
  expect(screen.getByRole("button", { name: "View source" })).toBeTruthy();

  await user.click(screen.getByRole("button", { name: "View source" }));
  await screen.findByRole("region", {
    name: "Source for production / catalog-api v3",
  });
  expect(send).toHaveBeenCalledTimes(2);
  expect(
    screen.getByRole("tab", { name: "Jobspec" }).getAttribute("aria-selected"),
  ).toBe("true");
  await user.click(screen.getByRole("button", { name: "Download jobspec" }));
  expect(downloads.createObjectURL).toHaveBeenCalledTimes(3);
  unmount();
  expect(downloads.revokeObjectURL.mock.calls).toEqual([
    ["blob:source-1"],
    ["blob:source-2"],
    ["blob:source-3"],
  ]);
  expect(localStorage.length).toBe(0);
  expect(sessionStorage.length).toBe(0);
});

it("explains omitted variables and offers {} for download", async () => {
  const user = userEvent.setup();
  const downloads = captureDownloads();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      sourceResponse(
        'job "catalog-api" {\n  namespace = "production"\n}\n',
        "{}",
      ),
    ),
  );
  render(<SourceViewer target={target} version={version} />);

  await user.click(screen.getByRole("button", { name: "View source" }));
  await screen.findByRole("textbox", { name: "Original jobspec HCL" });
  await user.click(screen.getByRole("tab", { name: "Variables" }));
  expect(
    await screen.findByText(/No separate variable values were supplied\./),
  ).toBeTruthy();
  expect(
    screen.getByText(/Defaults declared in HCL stay in the jobspec\./),
  ).toBeTruthy();
  expect(screen.getByText(/no resolved jobspec is exported\./)).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Download {}" }));
  expect(downloads.anchors.at(-1)).toEqual({
    download: "production_catalog-api_v3.variables.json",
    href: "blob:source-1",
  });
  expect(
    new TextDecoder().decode(
      await blobBytes(downloads.blobs.get("blob:source-1")!),
    ),
  ).toBe("{}");
});

it("reports source failures locally and retries without reloading automatically", async () => {
  const user = userEvent.setup();
  let calls = 0;
  const send = vi.fn(async () => {
    calls += 1;
    if (calls === 1)
      return Response.json(
        { code: "internal_error", message: "Source unavailable." },
        { status: 500 },
      );
    return sourceResponse(jobspec, variables);
  });
  vi.stubGlobal("fetch", send);
  render(<SourceViewer target={target} version={version} />);

  await user.click(screen.getByRole("button", { name: "View source" }));
  const message = await screen.findByText(
    "Could not load source. Source unavailable.",
  );
  const alert = message.closest('[role="alert"]');
  expect(alert).toBeTruthy();
  expect(screen.getByRole("button", { name: "Hide source" })).toBeTruthy();
  expect(send).toHaveBeenCalledTimes(1);
  await waitFor(() => expect(document.activeElement).toBe(alert));

  await user.click(screen.getByRole("button", { name: "Retry source" }));
  await screen.findByRole("textbox", { name: "Original jobspec HCL" });
  expect(send).toHaveBeenCalledTimes(2);
  expect(
    screen.queryByText("Could not load source. Source unavailable."),
  ).toBeNull();
});

it("aborts a pending source request on hide and discards a late response", async () => {
  const user = userEvent.setup();
  let signal: AbortSignal | null | undefined;
  let resolveFetch!: (response: Response) => void;
  const send = vi.fn((_input: string | URL | Request, init?: RequestInit) => {
    signal = init?.signal;
    return new Promise<Response>((resolve) => {
      resolveFetch = resolve;
    });
  });
  vi.stubGlobal("fetch", send);
  render(<SourceViewer target={target} version={version} />);

  await user.click(screen.getByRole("button", { name: "View source" }));
  expect(await screen.findByText("Loading source…")).toBeTruthy();
  expect(send).toHaveBeenCalledTimes(1);
  await user.click(screen.getByRole("button", { name: "Hide source" }));
  expect(signal?.aborted).toBe(true);
  expect(screen.queryByText("Loading source…")).toBeNull();
  await act(async () => {
    resolveFetch(sourceResponse(jobspec, variables));
    await Promise.resolve();
  });
  expect(
    screen.queryByRole("textbox", { name: "Original jobspec HCL" }),
  ).toBeNull();
  expect(screen.getByRole("button", { name: "View source" })).toBeTruthy();
});

it("aborts a pending source request when unmounted", async () => {
  const user = userEvent.setup();
  let signal: AbortSignal | null | undefined;
  let resolveFetch!: (response: Response) => void;
  const send = vi.fn((_input: string | URL | Request, init?: RequestInit) => {
    signal = init?.signal;
    return new Promise<Response>((resolve) => {
      resolveFetch = resolve;
    });
  });
  vi.stubGlobal("fetch", send);
  const { unmount } = render(
    <SourceViewer target={target} version={version} />,
  );

  await user.click(screen.getByRole("button", { name: "View source" }));
  expect(await screen.findByText("Loading source…")).toBeTruthy();
  unmount();
  expect(signal?.aborted).toBe(true);
  await act(async () => {
    resolveFetch(sourceResponse(jobspec, variables));
    await Promise.resolve();
  });
  expect(
    screen.queryByRole("textbox", { name: "Original jobspec HCL" }),
  ).toBeNull();
});
