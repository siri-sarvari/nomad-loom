// @vitest-environment jsdom
import { useState } from "react";
import { afterEach, beforeEach, it, expect, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { BrowserRouter } from "react-router";
import { App } from "./App";
import { ConfirmDialog } from "./shared/ConfirmDialog";
import { VersionLink } from "./shared/VersionLink";

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addListener: vi.fn(),
    removeListener: vi.fn(),
  }));
  history.replaceState(null, "", "/");
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
});

it("redirects, focuses headings and restores the exact selection on Back", async () => {
  const user = userEvent.setup();
  render(
    <BrowserRouter>
      <App />
      <VersionLink
        target={{ id: "a%2F", namespace: "dev", version: 2, q: "cat" }}
      />
    </BrowserRouter>,
  );
  await waitFor(() =>
    expect(location.pathname + location.search).toBe(
      "/ui/jobs?namespace=default",
    ),
  );
  await user.click(screen.getByRole("link", { name: "a%2F v2" }));
  expect(document.activeElement).toBe(
    screen.getByRole("heading", { name: "a%2F v2" }),
  );
  expect(screen.getByRole("link", { name: "Jobs" }).getAttribute("href")).toBe(
    "/ui/jobs?namespace=dev&q=cat",
  );
  screen.getByRole("link", { name: "Register job" }).focus();
  await user.keyboard("{Enter}");
  const heading = screen.getByRole("heading", { name: "Register job" });
  expect(document.activeElement).toBe(heading);
  const style = getComputedStyle(heading);
  expect(style.outlineStyle).toBe("solid");
  expect(Number.parseFloat(style.outlineWidth)).toBeGreaterThan(0);
  history.back();
  expect(await screen.findByRole("heading", { name: "a%2F v2" })).toBeTruthy();
});
it("starts with System and remembers an explicit choice", async () => {
  const app = (
    <BrowserRouter>
      <App />
    </BrowserRouter>
  );
  const view = render(app);
  const picker = () =>
    screen.getByRole<HTMLSelectElement>("combobox", { name: /Appearance/ });
  expect(picker().value).toBe("system");
  await userEvent.selectOptions(picker(), "dark");
  view.unmount();
  render(app);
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
