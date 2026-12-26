// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter } from "react-router";
import { App } from "../../App";
import { routes } from "../../router";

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

const routers: Array<{ dispose(): void }> = [];

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    media: "",
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  history.replaceState(null, "", "/ui/register");
});

afterEach(() => {
  cleanup();
  for (const router of routers.splice(0)) router.dispose();
  localStorage.clear();
  vi.unstubAllGlobals();
});

function renderApp(initialEntry = "/ui/register") {
  const router = createMemoryRouter(routes, {
    initialEntries: [initialEntry],
  });
  routers.push(router);
  render(<App router={router} />);
  return router;
}

function jobDetail() {
  return {
    job_id: "catalog-api",
    namespace: "dev",
    default_version: 1,
    version_count: 1,
    modify_index: 1,
  };
}

function versionSummary() {
  return {
    version: 1,
    label: "stable",
    registered_at: "2026-12-18T14:30:00Z",
    is_default: true,
  };
}

function versionDetail() {
  return {
    job_id: "catalog-api",
    namespace: "dev",
    version: 1,
    label: "stable",
    registered_at: "2026-12-18T14:30:00Z",
    is_default: true,
    dependencies: [],
  };
}

it("registers an uploaded jobspec, preserves its bytes and navigates to the new version", async () => {
  const user = userEvent.setup();
  let registered = false;
  const posts: unknown[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input), "http://localhost");
      if (url.pathname === "/v1/jobs/evaluate" && init?.method === "POST") {
        return Response.json({
          namespace: "dev",
          job_id: "catalog-api",
          region: "east",
        });
      }
      if (url.pathname === "/v1/jobs" && init?.method === "POST") {
        posts.push(JSON.parse(String(init.body)));
        registered = true;
        return Response.json(
          { job_id: "catalog-api", namespace: "dev", version: 1 },
          { status: 201 },
        );
      }
      if (
        url.pathname === "/v1/jobs" &&
        url.searchParams.get("namespace") === "dev"
      )
        return Response.json([]);
      if (url.pathname === "/v1/jobs/catalog-api") {
        if (!registered)
          return Response.json(
            { code: "job_not_found", message: "Job not found." },
            { status: 404 },
          );
        return Response.json(jobDetail());
      }
      if (url.pathname === "/v1/jobs/catalog-api/versions")
        return Response.json([versionSummary()]);
      if (url.pathname === "/v1/jobs/catalog-api/versions/1")
        return Response.json(versionDetail());
      return new Response("not found", { status: 404 });
    }),
  );
  const router = renderApp();
  const fileInput = screen.getByLabelText("Upload jobspec file");
  const jobspec = '\uFEFFjob "catalog-api" {\r\n  namespace = "dev"\r\n}\r\n';
  await user.upload(
    fileInput,
    new File([jobspec], "catalog.hcl", { type: "text/plain" }),
  );
  const preview = await screen.findByRole("textbox", {
    name: "Uploaded jobspec preview",
  });
  expect(preview.textContent).toContain('job "catalog-api"');
  const unload = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(unload);
  expect(unload.defaultPrevented).toBe(true);
  await user.click(
    screen.getByRole("button", { name: "Evaluate and continue" }),
  );
  const heading = await screen.findByRole("heading", { name: "New job" });
  expect(heading).toBeTruthy();
  expect(screen.getByText("dev / catalog-api")).toBeTruthy();
  expect(screen.getByText("Region east")).toBeTruthy();
  const makeDefault = screen.getByRole<HTMLInputElement>("checkbox", {
    name: "Make this version the default",
  });
  expect(makeDefault.checked).toBe(true);
  expect(makeDefault.disabled).toBe(true);
  await user.hover(
    screen.getByRole("button", { name: "About the default version" }),
  );
  expect((await screen.findByRole("tooltip")).textContent).toContain(
    "The first version of a job automatically becomes the default.",
  );
  await user.type(screen.getByLabelText("Version label"), "stable");
  await user.click(screen.getByRole("button", { name: "Register version" }));
  await waitFor(() =>
    expect(router.state.location.pathname).toBe(
      "/ui/jobs/catalog-api/versions/1",
    ),
  );
  expect(router.state.location.search).toBe("?namespace=dev");
  expect(posts).toEqual([
    {
      jobspec,
      label: "stable",
      dependencies: [],
      reviewed_target: {
        namespace: "dev",
        job_id: "catalog-api",
        region: "east",
      },
    },
  ]);
  expect(
    await screen.findByText(/Registered catalog-api v1 in namespace dev/),
  ).toBeTruthy();
  expect(
    screen.getByText(/No workloads were started\. Default version is v1\./),
  ).toBeTruthy();
});

it("rejects uploaded files that are not valid UTF-8", async () => {
  vi.stubGlobal("fetch", vi.fn());
  renderApp();
  const input = screen.getByLabelText("Upload jobspec file");
  const invalid = new File([new Uint8Array([0xff, 0xfe])], "bad.hcl");
  fireEvent.change(input, { target: { files: [invalid] } });
  expect(
    await screen.findByText(
      /That file is not valid UTF-8 text\. Choose a UTF-8 HCL jobspec file\./,
    ),
  ).toBeTruthy();
  expect(
    screen.queryByRole("textbox", { name: "Uploaded jobspec preview" }),
  ).toBeNull();
});
