import { RegistryError } from "../../api";

export type InputDiagnostic = {
  input: "jobspec" | "variables";
  line?: number;
  column?: number;
};

export type FailureCategory =
  | "validation"
  | "dependencies"
  | "too_large"
  | "busy"
  | "timeout"
  | "target_mismatch"
  | "index_conflict"
  | "unknown"
  | "other";

export type Failure = {
  category: FailureCategory;
  status: number;
  code: string;
  message: string;
  detail?: string;
  diagnostic?: InputDiagnostic;
};

function diagnosticOf(error: RegistryError): InputDiagnostic | undefined {
  const diagnostic = error.diagnostic;
  if (!diagnostic) return undefined;
  return {
    input: diagnostic.input,
    ...(diagnostic.line === undefined ? {} : { line: diagnostic.line }),
    ...(diagnostic.column === undefined ? {} : { column: diagnostic.column }),
  };
}

export function evaluationFailure(error: unknown): Failure {
  if (!(error instanceof RegistryError)) {
    return {
      category: "other",
      status: 0,
      code: "evaluation_failed",
      message: "Evaluation could not be completed.",
      detail: "Your inputs are unchanged. Try again.",
    };
  }
  const diagnostic = diagnosticOf(error);
  if (error.code === "request_too_large" || error.status === 413) {
    return {
      category: "too_large",
      status: error.status,
      code: error.code,
      message:
        "The evaluation request exceeds the configured request-size limit.",
      detail: "Reduce the jobspec or variables before trying again.",
    };
  }
  if (error.code === "evaluation_busy") {
    return {
      category: "busy",
      status: error.status,
      code: error.code,
      message: "Evaluation capacity is temporarily exhausted.",
      detail: "Your inputs are unchanged. Try again later.",
    };
  }
  if (error.code === "evaluation_timeout" || error.code === "request_timeout") {
    return {
      category: "timeout",
      status: error.status,
      code: error.code,
      message:
        error.code === "request_timeout"
          ? "Evaluation timed out."
          : "Evaluation did not complete before the timeout.",
      detail: "Your inputs are unchanged. Try again when ready.",
    };
  }
  if (
    error.code === "invalid_jobspec" ||
    error.code === "invalid_request" ||
    error.code === "invalid_variables"
  ) {
    return {
      category: "validation",
      status: error.status,
      code: error.code,
      message: error.message,
      detail: "Correct the affected input and evaluate again.",
      ...(diagnostic ? { diagnostic } : {}),
    };
  }
  return {
    category: "other",
    status: error.status,
    code: error.code,
    message: "Evaluation could not be completed.",
    detail: "Your inputs are unchanged. Try again.",
  };
}

export function registrationFailure(error: unknown): Failure {
  if (!(error instanceof RegistryError)) {
    return {
      category: "unknown",
      status: 0,
      code: "unknown_outcome",
      message: "Registration may have succeeded.",
      detail:
        "The outcome is uncertain. Check the registry before submitting again.",
    };
  }
  if (error.outcome === "unknown") {
    return {
      category: "unknown",
      status: error.status,
      code: error.code,
      message: "Registration may have succeeded.",
      detail:
        "The response was lost or the server failed after it may have committed. Inspect the registry before submitting again; another submission could create a duplicate version.",
    };
  }
  const diagnostic = diagnosticOf(error);
  if (error.code === "target_mismatch") {
    return {
      category: "target_mismatch",
      status: error.status,
      code: error.code,
      message: error.message,
      detail: "Evaluate the inputs again before registering.",
    };
  }
  if (error.code === "modify_index_conflict") {
    return {
      category: "index_conflict",
      status: error.status,
      code: error.code,
      message: error.message,
    };
  }
  if (error.code === "request_too_large" || error.status === 413) {
    return {
      category: "too_large",
      status: error.status,
      code: error.code,
      message:
        "The registration request exceeds the configured request-size limit.",
      detail: "Reduce the jobspec or variables, then evaluate again.",
    };
  }
  if (error.code === "invalid_dependencies") {
    return {
      category: "dependencies",
      status: error.status,
      code: error.code,
      message: error.message,
      detail: "Review the selected prerequisites and try again.",
    };
  }
  if (error.code === "dependency_not_found") {
    return {
      category: "dependencies",
      status: error.status,
      code: error.code,
      message: error.message,
      detail: "Replace or remove the missing prerequisite version.",
    };
  }
  if (error.code === "dependency_conflict") {
    return {
      category: "dependencies",
      status: error.status,
      code: error.code,
      message: error.message,
      detail: "Change one of the selected prerequisite versions and try again.",
    };
  }
  if (error.code === "evaluation_busy") {
    return {
      category: "busy",
      status: error.status,
      code: error.code,
      message: "Evaluation capacity is temporarily exhausted.",
      detail:
        "No version was registered. Your draft is unchanged; try again later.",
    };
  }
  if (error.code === "registration_timeout") {
    return {
      category: "timeout",
      status: error.status,
      code: error.code,
      message: "Registration did not complete before the timeout.",
      detail:
        "No version was registered. Your draft is unchanged; try again when ready.",
    };
  }
  if (error.code === "invalid_jobspec") {
    return {
      category: "validation",
      status: error.status,
      code: error.code,
      message: error.message,
      detail: "Correct the affected input, then evaluate and review again.",
      ...(diagnostic ? { diagnostic } : {}),
    };
  }
  if (error.code === "invalid_request" || error.code === "invalid_variables") {
    return {
      category: "validation",
      status: error.status,
      code: error.code,
      message: error.message,
      detail: "Correct the registration details and try again.",
      ...(diagnostic ? { diagnostic } : {}),
    };
  }
  return {
    category: "other",
    status: error.status,
    code: error.code,
    message: error.message || "Registration was rejected.",
    detail: "Review the draft and try again.",
  };
}

export function localVariablesFailure(
  message: string,
  location?: { line?: number; column?: number },
): Failure {
  return {
    category: "validation",
    status: 0,
    code: "invalid_variables",
    message,
    detail: "Correct the JSON variables and evaluate again.",
    diagnostic: {
      input: "variables",
      ...(location?.line !== undefined && location.column !== undefined
        ? { line: location.line, column: location.column }
        : {}),
    },
  };
}

export function localInputFailure(message: string): Failure {
  return {
    category: "validation",
    status: 0,
    code: "invalid_input",
    message,
  };
}
