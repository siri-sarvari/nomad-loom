import { expect, it } from "vitest";
import { pendingNavigationStatus } from "./pendingNavigation";

const location = (path: string) => new URL("http://localhost" + path);

it.each([
  ["loading", "/ui/jobs/catalog-api?namespace=dev", "Loading job overview…"],
  [
    "loading",
    "/ui/jobs/a%252Fb/versions/2?namespace=dev",
    "Loading version v2…",
  ],
  ["loading", "/ui/jobs?namespace=dev", "Loading jobs…"],
  ["loading", "/ui/jobs?namespace=dev&q=cat", "Loading jobs…"],
  ["loading", "/ui/register", null],
  ["idle", "/ui/jobs/catalog-api?namespace=dev", null],
  ["loading", "/ui/jobs/invalid/versions/0", null],
])("maps %s %s to the pending label %s", (state, path, expected) => {
  expect(pendingNavigationStatus(location(path), state)).toBe(expected);
});

it("returns no pending label without a navigation location", () => {
  expect(pendingNavigationStatus(null, "loading")).toBeNull();
  expect(pendingNavigationStatus(undefined, "loading")).toBeNull();
});
