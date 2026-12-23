// @vitest-environment jsdom
import { useState, type ReactElement } from "react";
import { afterEach, beforeEach, it, expect, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  createBrowserRouter,
  createMemoryRouter,
  type RouteObject,
} from "react-router";
import { App } from "./App";
import { routes } from "./router";
import { ConfirmDialog } from "./shared/ConfirmDialog";
import { VersionLink } from "./shared/VersionLink";

const routers: Array<{ dispose(): void }> = [];

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addListener: vi.fn(),
    removeListener: vi.fn(),
  }));
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request) => {
      const url = new URL(String(input), "http://localhost");
      if (url.pathname === "/v1/namespaces") return Response.json([]);
      if (url.pathname === "/v1/jobs") return Response.json([]);
      return Response.json(
        { code: "job_not_found", message: "Job not found." },
        { status: 404 },
      );
    }),
  );
  history.replaceState(null, "", "/");
});
afterEach(() => {
  cleanup();
  for (const router of routers.splice(0)) router.dispose();
  localStorage.clear();
  vi.unstubAllGlobals();
});

function probeRoutes(path: string, element: ReactElement): RouteObject[] {
  const root = routes[0] as {
    id: string;
    element: ReactElement;
    children: RouteObject[];
  };
  return [
    {
      id: root.id,
      element: root.element,
      children: [
        ...root.children,
        { id: "probe", path, Component: () => element },
      ],
    },
  ];
}

it("redirects, focuses headings and restores the exact selection on Back", async () => {
  const user = userEvent.setup();
  const router = createBrowserRouter(
    probeRoutes(
      "probe",
      <VersionLink
        target={{ id: "a%2F", namespace: "dev", version: 2, q: "cat" }}
      />,
    ),
  );
  routers.push(router);
  render(<App router={router} />);
  await waitFor(() =>
    expect(location.pathname + location.search).toBe(
      "/ui/jobs?namespace=default",
    ),
  );
  expect(document.activeElement).toBe(
    screen.getByRole("heading", { name: "Jobs" }),
  );
  await router.navigate("/probe");
  await user.click(await screen.findByRole("link", { name: "a%2F v2" }));
  await waitFor(() =>
    expect(document.activeElement).toBe(
      screen.getByRole("heading", { name: "a%2F v2" }),
    ),
  );
  expect(screen.getByRole("link", { name: "Jobs" }).getAttribute("href")).toBe(
    "/ui/jobs?namespace=dev&q=cat",
  );
  screen.getByRole("link", { name: "Register job" }).focus();
  await user.keyboard("{Enter}");
  const heading = await screen.findByRole("heading", {
    name: "Register job",
  });
  expect(document.activeElement).toBe(heading);
  const style = getComputedStyle(heading);
  expect(style.outlineStyle).toBe("solid");
  expect(Number.parseFloat(style.outlineWidth)).toBeGreaterThan(0);
  history.back();
  expect(await screen.findByRole("heading", { name: "a%2F v2" })).toBeTruthy();
});
it("starts with System and remembers an explicit choice", async () => {
  const router = createMemoryRouter(routes, {
    initialEntries: ["/ui/jobs?namespace=default"],
  });
  routers.push(router);
  const view = render(<App router={router} />);
  const picker = () =>
    screen.getByRole<HTMLSelectElement>("combobox", { name: /Appearance/ });
  expect(picker().value).toBe("system");
  await userEvent.selectOptions(picker(), "dark");
  view.unmount();
  const next = createMemoryRouter(routes, {
    initialEntries: ["/ui/jobs?namespace=default"],
  });
  routers.push(next);
  render(<App router={next} />);
  expect(picker().value).toBe("dark");
  expect(document.documentElement.classList.contains("dark")).toBe(true);
});
it("focuses Cancel and restores focus on Escape without confirming", async () => {
  const user = userEvent.setup();
  const confirm = vi.fn();
  function Example() {
    const [open, setOpen] = useState(false);
    return (
      <>
        <button onClick={() => setOpen(true)}>Open</button>
        <ConfirmDialog
          title="Remove job?"
          action="Remove"
          open={open}
          onCancel={() => setOpen(false)}
          onConfirm={confirm}
        >
          All versions will be removed.
        </ConfirmDialog>
      </>
    );
  }
  render(<Example />);
  const trigger = screen.getByRole("button");
  await user.click(trigger);
  expect(document.activeElement).toBe(
    screen.getByRole("button", { name: "Cancel" }),
  );
  await user.keyboard("{Escape}");
  await waitFor(() => expect(document.activeElement).toBe(trigger));
  expect(confirm).not.toHaveBeenCalled();
});
