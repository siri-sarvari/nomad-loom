// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { SummaryTable } from "./SummaryTable";

afterEach(cleanup);

it("renders labeled tabular rows with row headers", () => {
  render(
    <SummaryTable
      label="Job summary"
      rows={[
        { label: "Namespace", value: "development" },
        { label: "Registered versions", value: 4 },
      ]}
    />,
  );

  const table = screen.getByRole("table", { name: "Job summary" });
  const rows = within(table).getAllByRole("row");
  expect(rows).toHaveLength(2);
  expect(
    within(rows[0]).getByRole("rowheader", { name: "Namespace" }),
  ).toBeTruthy();
  expect(
    within(rows[0]).getByRole("cell", { name: "development" }),
  ).toBeTruthy();
  expect(
    within(rows[1]).getByRole("rowheader", { name: "Registered versions" }),
  ).toBeTruthy();
  expect(within(rows[1]).getByRole("cell", { name: "4" })).toBeTruthy();
});
