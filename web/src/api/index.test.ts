import { afterEach, it, expect, vi } from "vitest";
import {
  evaluateJob,
  getJob,
  getSource,
  getVersion,
  listDependents,
  listJobs,
  listNamespaces,
  listVersions,
  registerJob,
  REQUEST_TIMEOUT_MS,
  setDefault,
  setLabel,
  unregisterJob,
  validateVariables,
} from "./index";
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function stalledFetch() {
  return vi.fn(
    (_input: string | URL | Request, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        const signal = init?.signal;
        if (signal?.aborted) {
          reject(new Error("aborted"));
          return;
        }
        signal?.addEventListener("abort", () => reject(new Error("aborted")), {
          once: true,
        });
      }),
  );
}

it.each([
  [400, "invalid_jobspec", "rejected"],
  [400, "dependency_conflict", "unknown"],
  [404, "job_not_found", "unknown"],
  [409, "dependency_conflict", "rejected"],
  [409, "target_mismatch", "rejected"],
  [409, "job_referenced", "unknown"],
  [409, "constructor", "unknown"],
  [413, "request_too_large", "rejected"],
  [415, "unsupported_media_type", "rejected"],
  [503, "unrecognized", "unknown"],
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
    ).rejects.toMatchObject({
      message: "Enter a JSON object.",
      outcome: "rejected",
    });
    expect(send).not.toHaveBeenCalled();
  },
);

it.each([
  {},
  { jobspec: "job", variables: 1 },
  { jobspec: "job", variables: [] },
  { jobspec: "job" },
  { jobspec: "job", job_id: "..", namespace: "dev", region: "east" },
  { jobspec: "job", job_id: "a/b", namespace: "dev", region: "east" },
  { jobspec: "job", job_id: "job", namespace: "bad name", region: "east" },
  { jobspec: "job", job_id: "job", region: "east" },
  { jobspec: "job", job_id: "job", namespace: "dev" },
  { jobspec: "job", job_id: "job", namespace: "dev", region: "" },
])("rejects malformed evaluation target responses", async (body) => {
  vi.stubGlobal("fetch", async () => Response.json(body));
  await expect(evaluateJob({ jobspec: "job" })).rejects.toMatchObject({
    status: 200,
    code: "invalid_response",
    outcome: "failed",
  });
});

it("evaluates jobspecs with lossless variables without retrying", async () => {
  const variables =
    '{"replicas":9007199254740993123,"ratio":0.10000000000000001}';
  const send = vi.fn(async () =>
    Response.json({ namespace: "dev", job_id: "catalog", region: "east" }),
  );
  vi.stubGlobal("fetch", send);
  await expect(evaluateJob({ jobspec: "job", variables })).resolves.toEqual({
    namespace: "dev",
    job_id: "catalog",
    region: "east",
  });
  expect(send).toHaveBeenCalledTimes(1);
  expect(send).toHaveBeenCalledWith(
    "/v1/jobs/evaluate",
    expect.objectContaining({
      method: "POST",
      redirect: "error",
      body: `{"jobspec":"job","variables":${variables}}`,
    }),
  );
});

it("normalizes pretty-printed variable JSON while preserving exact numeric tokens", async () => {
  const prettyVariables =
    '{\r\n  "serial": 9007199254740993123,\n  "ratio": 0.10000000000000001,\r\n  "note": "café 雪"\r\n}';
  const compactVariables =
    '{"serial":9007199254740993123,"ratio":0.10000000000000001,"note":"café 雪"}';

  const evaluation = vi.fn(async () =>
    Response.json({ namespace: "dev", job_id: "catalog", region: "east" }),
  );
  vi.stubGlobal("fetch", evaluation);
  await expect(
    evaluateJob({ jobspec: "job", variables: prettyVariables }),
  ).resolves.toEqual({
    namespace: "dev",
    job_id: "catalog",
    region: "east",
  });
  expect(evaluation).toHaveBeenCalledTimes(1);
  expect(evaluation).toHaveBeenCalledWith(
    "/v1/jobs/evaluate",
    expect.objectContaining({
      body: `{"jobspec":"job","variables":${compactVariables}}`,
    }),
  );

  const registration = vi.fn(async () =>
    Response.json(
      { namespace: "dev", job_id: "catalog", version: 2 },
      { status: 201 },
    ),
  );
  vi.stubGlobal("fetch", registration);
  await expect(
    registerJob({ jobspec: "job", variables: prettyVariables }),
  ).resolves.toEqual({ namespace: "dev", job_id: "catalog", version: 2 });
  expect(registration).toHaveBeenCalledTimes(1);
  expect(registration).toHaveBeenCalledWith(
    "/v1/jobs",
    expect.objectContaining({
      body: `{"jobspec":"job","variables":${compactVariables}}`,
    }),
  );

  const source = vi.fn(
    async () =>
      new Response(`{"jobspec":"job","variables":${prettyVariables}}`, {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
  );
  vi.stubGlobal("fetch", source);
  await expect(
    getSource({ namespace: "dev", id: "catalog", version: 2 }),
  ).resolves.toEqual({ jobspec: "job", variables: compactVariables });
  expect(source).toHaveBeenCalledTimes(1);
});

it.each([
  [400, "invalid_jobspec", "Check the jobspec."],
  [413, "request_too_large", "Request body exceeds the configured limit."],
  [503, "evaluation_busy", "All evaluation slots are busy. Retry later."],
  [503, "evaluation_timeout", "Evaluation timed out."],
  [500, "internal_error", "The registry could not complete the request."],
] as const)(
  "classifies evaluation error %s %s as a failed read",
  async (status, code, message) => {
    const send = vi.fn(async () =>
      Response.json(
        {
          code,
          message,
          ...(code === "invalid_jobspec"
            ? { diagnostic: { input: "variables", line: 2, column: 4 } }
            : {}),
        },
        { status },
      ),
    );
    vi.stubGlobal("fetch", send);
    await expect(evaluateJob({ jobspec: "job" })).rejects.toMatchObject({
      status,
      code,
      outcome: "failed",
      ...(code === "invalid_jobspec"
        ? { diagnostic: { input: "variables", line: 2, column: 4 } }
        : {}),
    });
    expect(send).toHaveBeenCalledTimes(1);
  },
);

it.each(["1", "[]", '{"secret": invalid}'])(
  "rejects malformed variables before evaluation",
  async (variables) => {
    const send = vi.fn();
    vi.stubGlobal("fetch", send);
    await expect(
      evaluateJob({ jobspec: "job", variables }),
    ).rejects.toMatchObject({
      message: "Enter a JSON object.",
      outcome: "rejected",
    });
    expect(send).not.toHaveBeenCalled();
  },
);

it("validates variables losslessly without exposing parser output", () => {
  expect(validateVariables("")).toEqual({ ok: true });
  expect(validateVariables("   ")).toEqual({ ok: true });
  expect(
    validateVariables(
      '{"replicas":9007199254740993123,"ratio":0.10000000000000001}',
    ),
  ).toEqual({ ok: true });
  expect(validateVariables("[]")).toMatchObject({
    ok: false,
    message: "Variables must be a JSON object.",
  });
  const syntax = validateVariables('{"secret":"sentinel",\n "broken": }');
  expect(syntax).toMatchObject({
    ok: false,
    message: "Variables must be valid JSON.",
    line: 2,
  });
  expect(syntax.ok === false && syntax.line).toBe(2);
  expect(JSON.stringify(syntax)).not.toContain("sentinel");
  expect(validateVariables('{"a":1,"a":2}')).toMatchObject({
    ok: false,
    message: "Variables must not repeat object keys.",
    line: 1,
  });
  expect(validateVariables('{"e\u0301":"😀","x":}')).toEqual({
    ok: false,
    message: "Variables must be valid JSON.",
    line: 1,
    column: 14,
  });
  expect(validateVariables('{\r\n  "e\u0301": "😀",\r\n  "x": }')).toEqual({
    ok: false,
    message: "Variables must be valid JSON.",
    line: 3,
    column: 8,
  });
});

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

it("rejects invalid UTF-8 inside an otherwise valid source response", async () => {
  const bytes = new TextEncoder().encode('{"jobspec":"X","variables":{}}');
  bytes[bytes.indexOf("X".charCodeAt(0))] = 0xff;
  vi.stubGlobal("fetch", async () => new Response(bytes));
  await expect(
    getSource({ namespace: "dev", id: "catalog", version: 1 }),
  ).rejects.toMatchObject({
    status: 200,
    code: "invalid_response",
    outcome: "failed",
  });
});

it("aborts a pending source request without retrying", async () => {
  const controller = new AbortController();
  const send = stalledFetch();
  vi.stubGlobal("fetch", send);
  const pending = getSource(
    { namespace: "dev", id: "catalog", version: 1 },
    controller.signal,
  );
  controller.abort();
  await expect(pending).rejects.toMatchObject({
    status: 0,
    code: "invalid_response",
    outcome: "failed",
  });
  expect(send).toHaveBeenCalledTimes(1);
  const options = send.mock.calls[0]?.[1] as RequestInit | undefined;
  expect(options?.signal?.aborted).toBe(true);
});

it("preserves valid Unicode including a literal replacement character", async () => {
  const jobspec = "\uFEFF# 雪 \uFFFD\r\n";
  vi.stubGlobal("fetch", async () => Response.json({ jobspec, variables: {} }));
  await expect(
    getSource({ namespace: "dev", id: "catalog", version: 1 }),
  ).resolves.toEqual({ jobspec, variables: "{}" });
});

it.each([
  { namespace: 42, job_id: "catalog", version: 1 },
  { namespace: "dev", job_id: "a/b", version: 1 },
  { namespace: "dev", job_id: "..", version: 1 },
])(
  "treats an invalid returned identity as an unknown outcome",
  async (body) => {
    const send = vi.fn(async () => Response.json(body, { status: 201 }));
    vi.stubGlobal("fetch", send);
    await expect(registerJob({ jobspec: "job" })).rejects.toMatchObject({
      status: 201,
      outcome: "unknown",
    });
    expect(send).toHaveBeenCalledTimes(1);
  },
);

it("rejects unsupported job IDs before constructing API paths", async () => {
  const send = vi.fn();
  vi.stubGlobal("fetch", send);
  for (const id of ["a/b", ".", "..", "...", "a b", ""]) {
    await expect(getJob({ namespace: "dev", id })).rejects.toThrow(
      "Invalid job ID",
    );
  }
  expect(send).not.toHaveBeenCalled();
});

it.each([
  [404, "Not found", "text/plain"],
  [400, '{"code":"invalid_jobspec","message":"bad"}', "text/plain"],
  [409, "{}"],
  [400, "{"],
  [400, '{"code":"invalid_jobspec"}'],
  [400, '{"code":"invalid_jobspec","message":42}'],
  [400, '{"code":"invalid_jobspec","message":""}'],
  [400, '{"code":"invalid_jobspec","message":"bad","unexpected":true}'],
  [400, '{"code":"invalid_jobspec","message":"bad","diagnostic":null}'],
  [
    400,
    '{"code":"invalid_jobspec","message":"bad","diagnostic":{"input":"other"}}',
  ],
  [
    400,
    '{"code":"invalid_jobspec","message":"bad","diagnostic":{"input":"variables","line":1}}',
  ],
  [
    400,
    '{"code":"invalid_jobspec","message":"bad","diagnostic":{"input":"jobspec","line":0,"column":1}}',
  ],
  [
    400,
    '{"code":"invalid_jobspec","message":"bad","diagnostic":{"input":"jobspec","line":1,"column":1,"extra":true}}',
  ],
] as const)(
  "keeps malformed %s registration errors uncertain",
  async (status, body, mediaType: string = "application/json") => {
    const send = vi.fn(
      async () =>
        new Response(body, { status, headers: { "Content-Type": mediaType } }),
    );
    vi.stubGlobal("fetch", send);
    await expect(registerJob({ jobspec: "job" })).rejects.toMatchObject({
      status,
      outcome: "unknown",
      code: "invalid_response",
    });
    expect(send).toHaveBeenCalledTimes(1);
  },
);

it("keeps valid structured diagnostics on rejected writes", async () => {
  const diagnostic = { input: "variables", line: 2, column: 4 };
  const send = vi.fn(async () =>
    Response.json(
      { code: "invalid_jobspec", message: "Check variables.", diagnostic },
      { status: 400 },
    ),
  );
  vi.stubGlobal("fetch", send);
  await expect(registerJob({ jobspec: "job" })).rejects.toMatchObject({
    status: 400,
    code: "invalid_jobspec",
    outcome: "rejected",
    diagnostic,
  });
  expect(send).toHaveBeenCalledTimes(1);
});

it("interprets the same error in the context of each write", async () => {
  const target = { namespace: "dev", id: "catalog", version: 1 };
  const send = vi.fn(async () =>
    Response.json(
      { code: "version_not_found", message: "Version missing." },
      { status: 404 },
    ),
  );
  vi.stubGlobal("fetch", send);
  await expect(
    setDefault(target, { version: 1, modify_index: 1 }),
  ).rejects.toMatchObject({ outcome: "rejected", code: "version_not_found" });
  await expect(
    setLabel(target, { label: "first", modify_index: 1 }),
  ).rejects.toMatchObject({ outcome: "rejected", code: "version_not_found" });
  await expect(unregisterJob(target, 1)).rejects.toMatchObject({
    outcome: "unknown",
    message: expect.stringContaining("may have succeeded"),
  });
  expect(send).toHaveBeenCalledTimes(3);
});

const target = { namespace: "dev", id: "a%2Fb", version: 2 };
const identity = { namespace: "dev", job_id: "a%2Fb", version: 2 };

it.each([
  [
    "getJob namespace",
    () => getJob(target),
    { ...identity, namespace: "other" },
  ],
  ["getJob raw ID", () => getJob(target), { ...identity, job_id: "a/b" }],
  [
    "getVersion namespace",
    () => getVersion(target),
    { ...identity, namespace: "other" },
  ],
  [
    "getVersion raw ID",
    () => getVersion(target),
    { ...identity, job_id: "a/b" },
  ],
  ["getVersion number", () => getVersion(target), { ...identity, version: 1 }],
  ["getVersion type", () => getVersion(target), { ...identity, version: "2" }],
  [
    "getVersion dependency list",
    () => getVersion(target),
    { ...identity, dependencies: null },
  ],
  [
    "getVersion dependency shape",
    () => getVersion(target),
    { ...identity, dependencies: {} },
  ],
  [
    "getVersion dependency entry",
    () => getVersion(target),
    { ...identity, dependencies: [null] },
  ],
  [
    "getVersion dependency job ID",
    () => getVersion(target),
    { ...identity, dependencies: [{ job_id: "..", version: 1 }] },
  ],
  [
    "getVersion dependency slash job ID",
    () => getVersion(target),
    { ...identity, dependencies: [{ job_id: "a/b", version: 1 }] },
  ],
  [
    "getVersion dependency version",
    () => getVersion(target),
    { ...identity, dependencies: [{ job_id: "worker", version: 0 }] },
  ],
  [
    "getVersion duplicate dependency",
    () => getVersion(target),
    {
      ...identity,
      dependencies: [
        { job_id: "worker", version: 1 },
        { job_id: "worker", version: 1 },
      ],
    },
  ],
  [
    "getVersion dependency extra property",
    () => getVersion(target),
    {
      ...identity,
      dependencies: [{ job_id: "worker", version: 1, extra: true }],
    },
  ],
  ["listNamespaces shape", () => listNamespaces(), {}],
  ["listNamespaces entry", () => listNamespaces(), ["dev", null]],
  ["listNamespaces type", () => listNamespaces(), ["dev", 1]],
  ["listNamespaces name", () => listNamespaces(), ["dev", "bad name"]],
  ["listNamespaces duplicate", () => listNamespaces(), ["dev", "dev"]],
  ["listJobs shape", () => listJobs("dev"), {}],
  [
    "listJobs namespace",
    () => listJobs("dev"),
    [identity, { ...identity, namespace: "other" }],
  ],
  ["listJobs missing entry", () => listJobs("dev"), [null]],
  [
    "listJobs unsupported job ID",
    () => listJobs("dev"),
    [{ namespace: "dev", job_id: "a/b", version: 1 }],
  ],
  ["listVersions shape", () => listVersions(target), {}],
  ["listDependents shape", () => listDependents(target), {}],
  ["listDependents missing entry", () => listDependents(target), [null]],
  [
    "listDependents job ID",
    () => listDependents(target),
    [{ job_id: "..", version: 1, required_version: 1 }],
  ],
  [
    "listDependents slash job ID",
    () => listDependents(target),
    [{ job_id: "a/b", version: 1, required_version: 1 }],
  ],
  [
    "listDependents consumer version",
    () => listDependents(target),
    [{ job_id: "worker", version: 0, required_version: 1 }],
  ],
  [
    "listDependents required version type",
    () => listDependents(target),
    [{ job_id: "worker", version: 1, required_version: "1" }],
  ],
  [
    "listDependents duplicate reference",
    () => listDependents(target),
    [
      { job_id: "worker", version: 1, required_version: 2 },
      { job_id: "worker", version: 1, required_version: 2 },
    ],
  ],
  [
    "listDependents extra property",
    () => listDependents(target),
    [{ job_id: "worker", version: 1, required_version: 1, extra: true }],
  ],
] as const)("fails a metadata read with invalid %s", async (_, read, body) => {
  vi.stubGlobal("fetch", async () => Response.json(body));
  await expect(read()).rejects.toMatchObject({
    status: 200,
    code: "invalid_response",
    outcome: "failed",
  });
});

it.each([
  [409, "modify_index_conflict", "rejected"],
  [409, "job_referenced", "rejected"],
  [500, "modify_index_conflict", "unknown"],
  [400, "job_referenced", "unknown"],
] as const)(
  "classifies unregister error %s %s as %s",
  async (status, code, outcome) => {
    const send = vi.fn(async () =>
      Response.json({ code, message: "Removal failed." }, { status }),
    );
    vi.stubGlobal("fetch", send);
    await expect(
      unregisterJob({ namespace: "dev", id: "catalog-api" }, 1),
    ).rejects.toMatchObject({ status, code, outcome });
    expect(send).toHaveBeenCalledTimes(1);
  },
);

it("unregisters a job with encoded identity and the reviewed modification index", async () => {
  const send = vi.fn(async () => new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", send);
  await expect(
    unregisterJob({ namespace: "dev", id: "a%2Fb" }, 7),
  ).resolves.toBeUndefined();
  expect(send).toHaveBeenCalledWith(
    "/v1/jobs/a%252Fb?namespace=dev&modify_index=7",
    expect.objectContaining({
      method: "DELETE",
      cache: "no-store",
      redirect: "error",
    }),
  );
  expect(send).toHaveBeenCalledTimes(1);
});

it("accepts empty metadata collections", async () => {
  vi.stubGlobal("fetch", async () => Response.json([]));
  await expect(listJobs("dev")).resolves.toEqual([]);
  await expect(listNamespaces()).resolves.toEqual([]);
  await expect(listVersions(target)).resolves.toEqual([]);
  await expect(listDependents(target)).resolves.toEqual([]);
});

it("lists direct dependents with an encoded job identity", async () => {
  const dependents = [
    { job_id: "catalog%2Fworker", version: 2, required_version: 1 },
    { job_id: "reports", version: 1, required_version: 2 },
  ];
  const send = vi.fn(async () => Response.json(dependents));
  vi.stubGlobal("fetch", send);
  await expect(listDependents(target)).resolves.toEqual(dependents);
  expect(send).toHaveBeenCalledWith(
    "/v1/jobs/a%252Fb/dependents?namespace=dev",
    expect.objectContaining({ method: "GET", cache: "no-store" }),
  );
});

it("reads exact version metadata with validated dependencies", async () => {
  const detail = {
    ...identity,
    label: "stable",
    registered_at: "2026-12-18T14:30:00Z",
    is_default: true,
    dependencies: [{ job_id: "database", version: 1 }],
  };
  const send = vi.fn(async () => Response.json(detail));
  vi.stubGlobal("fetch", send);
  await expect(getVersion(target)).resolves.toEqual(detail);
  expect(send).toHaveBeenCalledWith(
    "/v1/jobs/a%252Fb/versions/2?namespace=dev",
    expect.objectContaining({ method: "GET", cache: "no-store" }),
  );
});

it("lists populated namespaces from the namespaces endpoint", async () => {
  const send = vi.fn(async () => Response.json(["default", "dev"]));
  vi.stubGlobal("fetch", send);
  await expect(listNamespaces()).resolves.toEqual(["default", "dev"]);
  expect(send).toHaveBeenCalledWith(
    "/v1/namespaces",
    expect.objectContaining({ method: "GET", cache: "no-store" }),
  );
});

it("forwards cancellation signals on metadata reads", async () => {
  const controller = new AbortController();
  let seenSignal: AbortSignal | undefined;
  const send = vi.fn(
    (_input: string | URL | Request, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        seenSignal = init?.signal ?? undefined;
        init?.signal?.addEventListener("abort", () =>
          reject(new Error("aborted")),
        );
      }),
  );
  vi.stubGlobal("fetch", send);
  const pending = listJobs("dev", controller.signal);
  expect(seenSignal).toBeInstanceOf(AbortSignal);
  expect(seenSignal?.aborted).toBe(false);
  expect(send).toHaveBeenCalledWith(
    "/v1/jobs?namespace=dev",
    expect.objectContaining({
      method: "GET",
      signal: expect.any(AbortSignal),
    }),
  );
  controller.abort();
  await expect(pending).rejects.toMatchObject({
    status: 0,
    code: "invalid_response",
    outcome: "failed",
  });
  expect(seenSignal?.aborted).toBe(true);
});

it.each([
  [
    "registration",
    () => registerJob({ jobspec: "job" }),
    "unknown",
    "The change may have succeeded",
  ],
  [
    "evaluation",
    () => evaluateJob({ jobspec: "job" }),
    "failed",
    "The request timed out.",
  ],
] as const)(
  "times out a stalled %s request without retrying",
  async (_, start, outcome, message) => {
    vi.useFakeTimers();
    const send = stalledFetch();
    vi.stubGlobal("fetch", send);
    const pending = start();
    const assertion = expect(pending).rejects.toMatchObject({
      status: 0,
      code: "request_timeout",
      outcome,
      message: expect.stringContaining(message),
    });
    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS);
    await assertion;
    expect(send).toHaveBeenCalledTimes(1);
  },
);

it("applies an explicit timeout to optional metadata reads", async () => {
  vi.useFakeTimers();
  const send = stalledFetch();
  vi.stubGlobal("fetch", send);
  const pending = getJob({ namespace: "dev", id: "catalog" }, undefined, 50);
  const assertion = expect(pending).rejects.toMatchObject({
    status: 0,
    code: "request_timeout",
    outcome: "failed",
    message: "The request timed out.",
  });
  await vi.advanceTimersByTimeAsync(50);
  await assertion;
  expect(send).toHaveBeenCalledTimes(1);
});

it("clears timeout timers after completed requests", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", async () => Response.json([]));
  await expect(listNamespaces()).resolves.toEqual([]);
  expect(vi.getTimerCount()).toBe(0);
  await expect(listJobs("dev")).resolves.toEqual([]);
  expect(vi.getTimerCount()).toBe(0);
});
