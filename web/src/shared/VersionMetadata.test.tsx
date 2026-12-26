// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { VersionIdentity } from "./VersionMetadata";

afterEach(cleanup);

it("puts the user label in the version title and separates default status and registration date", () => {
  render(
    <VersionIdentity
      version={2}
      label="stable"
      isDefault
      registeredAt="2026-12-15T14:30:00Z"
      headingComponent="h2"
    />,
  );

  expect(
    screen.getByRole("heading", { level: 2, name: "Version v2 · stable" }),
  ).toBeTruthy();
  expect(screen.getByText("Default")).toBeTruthy();
  expect(screen.getByText("Registered")).toBeTruthy();
  const time = screen.getByText("15 Dec 2026");
  expect(time.getAttribute("datetime")).toBe("2026-12-15T14:30:00Z");
});

it("omits the label separator when unlabeled and can hide default status", () => {
  render(
    <VersionIdentity
      version={1}
      registeredAt="2026-12-10T09:00:00Z"
      showDefault={false}
      headingComponent="h3"
    />,
  );

  expect(
    screen.getByRole("heading", { level: 3, name: "Version v1" }),
  ).toBeTruthy();
  expect(screen.queryByText("Default")).toBeNull();
});
