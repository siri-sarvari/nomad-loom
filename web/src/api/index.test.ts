import { afterEach, it, expect, vi } from "vitest";
import { getSource, registerJob } from "./index";
afterEach(() => {
  vi.unstubAllGlobals();
});

it.each([
  [503, "registration_timeout", "rejected"],
  [503, "evaluation_busy", "rejected"],
  [500, "internal_error", "unknown"],
  [502, "proxy_error", "unknown"],
  [201, "invalid", "unknown"],
  [0, "lost", "unknown"],
] as const)(
  "classifies %s %s without replaying registration",
  async (status, code, outcome) => {
    const send = vi.fn(async () => {
      if (!status) throw new TypeError("disconnected");
      return Response.json({ code, message: "Request failed" }, { status });
    });
    vi.stubGlobal("fetch", send);
    await expect(registerJob({ jobspec: "job" })).rejects.toMatchObject({
      status,
      outcome,
    });
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(
      "/v1/jobs",
      expect.objectContaining({
        method: "POST",
        redirect: "error",
        body: '{"jobspec":"job"}',
      }),
    );
  },
);
it.each(["1", "[]", '{"secret": invalid}'])(
  "rejects malformed or non-object variables safely",
  async (variables) => {
    const send = vi.fn();
    vi.stubGlobal("fetch", send);
    await expect(
      registerJob({ jobspec: "job", variables }),
    ).rejects.toMatchObject({ message: "Enter a JSON object." });
    expect(send).not.toHaveBeenCalled();
  },
);

it.each([
  {},
  { jobspec: "job", variables: 1 },
  { jobspec: "job", variables: [] },
])("rejects malformed source responses", async (body) => {
  vi.stubGlobal("fetch", async () => Response.json(body));
  await expect(
    getSource({ namespace: "dev", id: "catalog", version: 1 }),
  ).rejects.toMatchObject({ status: 200, outcome: "failed" });
});

it("treats an invalid returned identity as an unknown outcome", async () => {
  const send = vi.fn(async () =>
    Response.json(
      { namespace: 42, job_id: "catalog", version: 1 },
      { status: 201 },
    ),
  );
  vi.stubGlobal("fetch", send);
  await expect(registerJob({ jobspec: "job" })).rejects.toMatchObject({
    status: 201,
    outcome: "unknown",
  });
  expect(send).toHaveBeenCalledTimes(1);
});
