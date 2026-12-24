import { expect, it } from "vitest";
import {
  formatRemovalNotice,
  readRemovalNotice,
  type RemovalNotice,
} from "./removalNotice";

const notice: RemovalNotice = { jobId: "catalog-api", namespace: "dev" };

it.each([
  null,
  {},
  { removalNotice: null },
  { removalNotice: { ...notice, jobId: "" } },
  { removalNotice: { ...notice, namespace: 1 } },
])("ignores invalid removal notice state %#", (state) => {
  expect(readRemovalNotice(state)).toBeNull();
});

it("reads valid removal notices and formats them", () => {
  expect(readRemovalNotice({ removalNotice: notice })).toEqual(notice);
  expect(formatRemovalNotice(notice)).toBe(
    "catalog-api was removed from namespace dev. Every registered version and its original inputs were deleted. Workloads were not stopped.",
  );
});
