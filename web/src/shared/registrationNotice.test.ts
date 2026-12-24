import { expect, it } from "vitest";
import {
  formatRegistrationNotice,
  readRegistrationNotice,
  type RegistrationNotice,
} from "./registrationNotice";

const notice: RegistrationNotice = {
  jobId: "catalog-api",
  namespace: "dev",
  version: 3,
  defaultVersion: 2,
  defaultUnconfirmed: false,
};

it.each([
  null,
  {},
  { registrationNotice: null },
  { registrationNotice: { ...notice, jobId: "" } },
  { registrationNotice: { ...notice, namespace: 1 } },
  { registrationNotice: { ...notice, version: 0 } },
  { registrationNotice: { ...notice, defaultVersion: 1.5 } },
  { registrationNotice: { ...notice, defaultUnconfirmed: "no" } },
])("ignores invalid registration notice state %#", (state) => {
  expect(readRegistrationNotice(state)).toBeNull();
});

it("reads valid registration notices and formats all notice outcomes", () => {
  expect(readRegistrationNotice({ registrationNotice: notice })).toEqual(
    notice,
  );
  expect(formatRegistrationNotice(notice)).toBe(
    "Registered catalog-api v3 in namespace dev. No workloads were started. Default version is v2.",
  );
  expect(
    formatRegistrationNotice({
      ...notice,
      defaultVersion: null,
      defaultUnconfirmed: true,
    }),
  ).toBe(
    "Registered catalog-api v3 in namespace dev. No workloads were started. Could not confirm the current default; check version history.",
  );
  expect(
    formatRegistrationNotice({
      ...notice,
      defaultVersion: null,
      defaultUnconfirmed: false,
    }),
  ).toBe(
    "Registered catalog-api v3 in namespace dev. No workloads were started.",
  );
});
