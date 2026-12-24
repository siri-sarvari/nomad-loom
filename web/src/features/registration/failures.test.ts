import { expect, it } from "vitest";
import { RegistryError } from "../../api";
import {
  evaluationFailure,
  localInputFailure,
  localVariablesFailure,
  registrationFailure,
} from "./failures";

function error(
  status: number,
  code: string,
  message = "Request failed.",
  outcome: "failed" | "rejected" | "unknown" = "rejected",
  diagnostic?: {
    input: "jobspec" | "variables";
    line?: number;
    column?: number;
  },
) {
  return new RegistryError(status, code, message, outcome, diagnostic);
}

it("explains evaluation failures without treating them as writes", () => {
  expect(
    evaluationFailure(
      error(400, "invalid_jobspec", "Check the jobspec.", "failed", {
        input: "jobspec",
        line: 3,
        column: 4,
      }),
    ),
  ).toMatchObject({
    category: "validation",
    message: "Check the jobspec.",
    diagnostic: { input: "jobspec", line: 3, column: 4 },
  });
  expect(
    evaluationFailure(error(413, "request_too_large", "Too large.", "failed")),
  ).toMatchObject({
    category: "too_large",
    message:
      "The evaluation request exceeds the configured request-size limit.",
    detail: "Reduce the jobspec or variables before trying again.",
  });
  expect(
    evaluationFailure(error(503, "evaluation_busy", "Busy.", "failed")),
  ).toMatchObject({
    category: "busy",
    detail: "Your inputs are unchanged. Try again later.",
  });
  expect(
    evaluationFailure(error(503, "evaluation_timeout", "Timed out.", "failed")),
  ).toMatchObject({
    category: "timeout",
    message: "Evaluation did not complete before the timeout.",
    detail: "Your inputs are unchanged. Try again when ready.",
  });
  expect(
    evaluationFailure(
      error(0, "request_timeout", "The request timed out.", "failed"),
    ),
  ).toMatchObject({
    category: "timeout",
    message: "Evaluation timed out.",
    detail: "Your inputs are unchanged. Try again when ready.",
  });
  expect(
    evaluationFailure(error(500, "internal_error", "Broken.", "failed")),
  ).toMatchObject({
    category: "other",
    message: "Evaluation could not be completed.",
    detail: "Your inputs are unchanged. Try again.",
  });
  expect(evaluationFailure(new Error("unexpected"))).toMatchObject({
    category: "other",
    code: "evaluation_failed",
  });
});

it("classifies committed, rejected and unknown registration outcomes", () => {
  expect(
    registrationFailure(
      error(409, "modify_index_conflict", "Refresh the job."),
    ),
  ).toMatchObject({ category: "index_conflict" });
  expect(
    registrationFailure(error(409, "target_mismatch", "The target changed.")),
  ).toMatchObject({
    category: "target_mismatch",
    message: "The target changed.",
    detail: "Evaluate the inputs again before registering.",
  });
  expect(
    registrationFailure(
      error(
        409,
        "dependency_conflict",
        'requires versions 1 and 2 of "postgres"',
      ),
    ),
  ).toMatchObject({
    category: "dependencies",
    message: 'requires versions 1 and 2 of "postgres"',
    detail: "Change one of the selected prerequisite versions and try again.",
  });
  expect(
    registrationFailure(
      error(409, "dependency_not_found", "A required job version is missing."),
    ),
  ).toMatchObject({
    category: "dependencies",
    detail: "Replace or remove the missing prerequisite version.",
  });
  expect(
    registrationFailure(
      error(
        400,
        "invalid_dependencies",
        "Check for duplicate pins and dependency cycles.",
      ),
    ),
  ).toMatchObject({
    category: "dependencies",
    detail: "Review the selected prerequisites and try again.",
  });
  expect(
    registrationFailure(error(413, "request_too_large", "Too large.")),
  ).toMatchObject({
    category: "too_large",
    message:
      "The registration request exceeds the configured request-size limit.",
    detail: "Reduce the jobspec or variables, then evaluate again.",
  });
  expect(
    registrationFailure(error(503, "evaluation_busy", "Busy.")),
  ).toMatchObject({
    category: "busy",
    detail:
      "No version was registered. Your draft is unchanged; try again later.",
  });
  expect(
    registrationFailure(error(503, "registration_timeout", "Timed out.")),
  ).toMatchObject({
    category: "timeout",
    message: "Registration did not complete before the timeout.",
    detail:
      "No version was registered. Your draft is unchanged; try again when ready.",
  });
  expect(
    registrationFailure(
      error(400, "invalid_jobspec", "Check variables.", "rejected", {
        input: "variables",
      }),
    ),
  ).toMatchObject({
    category: "validation",
    diagnostic: { input: "variables" },
  });
  expect(
    registrationFailure(
      error(400, "invalid_request", "Label cannot be blank."),
    ),
  ).toMatchObject({
    category: "validation",
    message: "Label cannot be blank.",
  });
});

it.each([
  error(500, "internal_error", "Server failed.", "unknown"),
  error(0, "invalid_response", "Lost response.", "unknown"),
  error(0, "request_timeout", "The request timed out.", "unknown"),
  new Error("network failed"),
])("keeps uncertain registration outcomes unknown", (failure) => {
  expect(registrationFailure(failure)).toMatchObject({
    category: "unknown",
    message: "Registration may have succeeded.",
  });
});

it("keeps local input failures safe and structured", () => {
  expect(localInputFailure("Choose a jobspec.")).toEqual({
    category: "validation",
    status: 0,
    code: "invalid_input",
    message: "Choose a jobspec.",
  });
  expect(
    localVariablesFailure("Variables must be valid JSON.", {
      line: 2,
      column: 5,
    }),
  ).toMatchObject({
    category: "validation",
    code: "invalid_variables",
    diagnostic: { input: "variables", line: 2, column: 5 },
  });
  expect(
    localVariablesFailure("Variables must be a JSON object."),
  ).toMatchObject({
    code: "invalid_variables",
    diagnostic: { input: "variables" },
  });
});
