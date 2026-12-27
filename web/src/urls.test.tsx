// @vitest-environment jsdom
import { it, expect, afterEach } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { BrowserRouter, Link, useLocation } from "react-router";
import { readRoute, versionUrl, jobUrl } from "./urls";
afterEach(cleanup);

function Probe({ to }: { to: string }) {
  const route = readRoute(useLocation());
  return (
    <>
      <Link to={to}>Follow</Link>
      <output>{JSON.stringify(route)}</output>
    </>
  );
}
it.each([
  "a%2Fversions",
  "a%252Fversions",
  "catalog%2Eapi",
  "catalog.api",
  "雪?#",
  "register",
  "a\\b",
])("preserves %s across links and reloads", async (id) => {
  history.replaceState(null, "", "/ui/jobs");
  const target = { namespace: "dev", q: "a+b &", id, version: 2 };
  const to = versionUrl(target);
  const app = (
    <BrowserRouter useTransitions={false}>
      <Probe to={to} />
    </BrowserRouter>
  );
  const view = render(app);
  await userEvent.click(screen.getByRole("link"));
  expect(location.pathname + location.search).toBe(to);
  expect(JSON.parse(screen.getByRole("status").textContent!)).toEqual({
    page: "version",
    ...target,
  });
  view.unmount();
  render(app);
  expect(JSON.parse(screen.getByRole("status").textContent!)).toEqual({
    page: "version",
    ...target,
  });
});
it.each([
  "%",
  "%FF",
  "...",
  "a/b",
  "a%2Fb",
  "a%2Fversions",
  "a/versions/0",
  "a/versions/9007199254740992",
  "a?namespace=x&namespace=y",
  "a?q=%",
])("rejects %s", (suffix) => {
  expect(readRoute(new URL("http://localhost/ui/jobs/" + suffix))).toBeNull();
});
it("decodes one path segment once and keeps escaped identities distinct", () => {
  expect(
    readRoute(new URL("http://localhost/ui/jobs/a%252Fb?namespace=dev")),
  ).toMatchObject({ page: "overview", id: "a%2Fb" });
  expect(
    readRoute(
      new URL("http://localhost/ui/jobs/catalog%252Eapi?namespace=dev"),
    ),
  ).toMatchObject({ page: "overview", id: "catalog%2Eapi" });
  expect(
    readRoute(new URL("http://localhost/ui/jobs/catalog%2Eapi?namespace=dev")),
  ).toMatchObject({ page: "overview", id: "catalog.api" });
  expect(
    readRoute(new URL("http://localhost/ui/jobs/a%2Fb?namespace=dev")),
  ).toBeNull();
});
it("rejects unsupported segments before building links", () => {
  for (const id of ["", ".", "..", "...", "a/b", "a b", "a\0b"]) {
    expect(() => jobUrl({ id, namespace: "dev" })).toThrow("Invalid job ID");
  }
});
