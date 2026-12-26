// @vitest-environment jsdom
import { useState } from "react";
import { afterEach, beforeEach, it, expect, vi } from "vitest";
import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createBrowserRouter, createMemoryRouter } from "react-router";
import { App } from "./App";
import { routes } from "./router";
import { ConfirmDialog } from "./shared/ConfirmDialog";
import { versionUrl } from "./urls";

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

it("redirects, focuses headings and restores the exact selection on Back", async () => {
  const user = userEvent.setup();
  const router = createBrowserRouter(routes);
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
  expect(
    screen.getByRole("link", { name: "Nomad Loom" }).getAttribute("href"),
  ).toBe("/ui/jobs?namespace=default");
  expect(
    within(screen.getByRole("navigation", { name: "Main" }))
      .getByRole("link", { name: "Jobs" })
      .getAttribute("aria-current"),
  ).toBe("page");
  await act(async () => {
    await router.navigate(
      versionUrl({ id: "a%2F", namespace: "dev", version: 2, q: "cat" }),
    );
  });
  await waitFor(() =>
    expect(document.activeElement).toBe(
      screen.getByRole("heading", { name: "a%2F" }),
    ),
  );
  expect(
    within(screen.getByRole("navigation", { name: "Main" }))
      .getByRole("link", { name: "Jobs" })
      .getAttribute("href"),
  ).toBe("/ui/jobs?namespace=dev&q=cat");
  screen.getByRole("link", { name: "Register job" }).focus();
  await user.keyboard("{Enter}");
  const heading = await screen.findByRole("heading", {
    name: "Register job",
  });
  expect(document.activeElement).toBe(heading);
  expect(getComputedStyle(heading).outlineStyle).toBe("none");
  history.back();
  expect(await screen.findByRole("heading", { name: "a%2F" })).toBeTruthy();
});
it("starts with System and remembers an explicit choice", async () => {
  const router = createMemoryRouter(routes, {
    initialEntries: ["/ui/jobs?namespace=default"],
  });
  routers.push(router);
  const view = render(<App router={router} />);
  const picker = () =>
    screen.getByRole<HTMLSelectElement>("combobox", { name: /Appearance/ });
  expect(screen.queryByText("Appearance")).toBeNull();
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
