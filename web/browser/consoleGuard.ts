type ConsoleAllowance = {
  pattern: string | RegExp;
  remaining: number;
};

export type UnexpectedConsoleOutput = {
  channel: "error" | "pageerror";
  message: string;
};

export type UnusedConsoleAllowance = {
  pattern: string;
  remaining: number;
};

export type ConsoleGuardEnvironment = {
  reportsHttpErrors: boolean;
  reportsNetworkErrors: boolean;
};

export interface ConsoleGuard {
  allowError(pattern: string | RegExp, times?: number): void;
  allowHttpError(status: number, times?: number): void;
  allowNetworkError(times?: number): void;
}

export interface ConsoleGuardInstance extends ConsoleGuard {
  recordError(text: string, location?: string): void;
  recordPageError(message: string): void;
  finish(): {
    unexpected: UnexpectedConsoleOutput[];
    unused: UnusedConsoleAllowance[];
  };
}

function matchesPattern(pattern: string | RegExp, text: string) {
  return typeof pattern === "string"
    ? text.includes(pattern)
    : pattern.test(text);
}

function describePattern(pattern: string | RegExp) {
  return typeof pattern === "string"
    ? JSON.stringify(pattern)
    : pattern.toString();
}

export function createConsoleGuard(
  environment: ConsoleGuardEnvironment = {
    reportsHttpErrors: true,
    reportsNetworkErrors: true,
  },
): ConsoleGuardInstance {
  let allowances: ConsoleAllowance[] = [];
  const unexpected: UnexpectedConsoleOutput[] = [];

  function allowError(pattern: string | RegExp, times = 1) {
    if (typeof pattern === "string" && pattern.length === 0)
      throw new Error("Console allowances require a non-empty pattern.");
    if (typeof pattern !== "string" && pattern.source.length === 0)
      throw new Error("Console allowances require a non-empty pattern.");
    if (!Number.isInteger(times) || times < 1)
      throw new Error("Console allowance count must be a positive integer.");
    allowances.push({ pattern, remaining: times });
  }

  function allowHttpError(status: number, times = 1) {
    if (environment.reportsHttpErrors) {
      if (!Number.isInteger(status) || status < 400 || status > 599)
        throw new Error("HTTP console allowances require an error status.");
      allowError(new RegExp(`status of ${status}`), times);
    }
  }

  function allowNetworkError(times = 1) {
    if (environment.reportsNetworkErrors)
      allowError(/Failed to load resource: net::ERR_FAILED/, times);
  }

  return {
    allowError,
    allowHttpError,
    allowNetworkError,
    recordError(text, location) {
      const allowance = allowances.find(
        (candidate) =>
          candidate.remaining > 0 && matchesPattern(candidate.pattern, text),
      );
      if (allowance) {
        allowance.remaining -= 1;
        return;
      }
      unexpected.push({
        channel: "error",
        message: location ? `${text} (${location})` : text,
      });
    },
    recordPageError(message) {
      unexpected.push({ channel: "pageerror", message });
    },
    finish() {
      const unused = allowances
        .filter((candidate) => candidate.remaining > 0)
        .map((candidate) => ({
          pattern: describePattern(candidate.pattern),
          remaining: candidate.remaining,
        }));
      allowances = [];
      return { unexpected: [...unexpected], unused };
    },
  };
}
