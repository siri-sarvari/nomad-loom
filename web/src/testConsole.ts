type ConsoleChannel = "error" | "warn";

type ConsoleOutput = {
  channel: ConsoleChannel;
  message: string;
};

type ConsoleAllowance = ConsoleOutput & {
  remaining: number;
};

let allowances: ConsoleAllowance[] = [];
let recorded: ConsoleOutput[] = [];

function formatConsoleArgument(value: unknown) {
  if (typeof value === "string") return value;
  if (value instanceof Error) return `${value.name}: ${value.message}`;
  if (typeof value === "object" && value !== null) {
    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  }
  return String(value);
}

export function recordConsoleOutput(
  channel: ConsoleChannel,
  args: readonly unknown[],
) {
  recorded.push({
    channel,
    message: args.map(formatConsoleArgument).join(" "),
  });
}

function allowConsoleMessage(
  channel: ConsoleChannel,
  message: string,
  times: number,
) {
  if (!message)
    throw new Error("Console allowances require an exact non-empty message.");
  if (!Number.isInteger(times) || times < 1)
    throw new Error("Console allowance count must be a positive integer.");
  allowances.push({ channel, message, remaining: times });
}

export function allowConsoleError(message: string, times = 1) {
  allowConsoleMessage("error", message, times);
}

export function allowConsoleWarning(message: string, times = 1) {
  allowConsoleMessage("warn", message, times);
}

export function resetTestConsole() {
  allowances = [];
  recorded = [];
}

export function takeTestConsoleResults() {
  const unexpected: ConsoleOutput[] = [];
  for (const entry of recorded) {
    const allowed = allowances.find(
      (candidate) =>
        candidate.channel === entry.channel &&
        candidate.message === entry.message &&
        candidate.remaining > 0,
    );
    if (!allowed) {
      unexpected.push(entry);
      continue;
    }
    allowed.remaining -= 1;
    if (allowed.remaining === 0)
      allowances = allowances.filter((candidate) => candidate !== allowed);
  }
  const unused = allowances.map(({ channel, message, remaining }) => ({
    channel,
    message,
    remaining,
  }));
  resetTestConsole();
  return { unexpected, unused };
}
