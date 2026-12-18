export type LogLevel = "debug" | "info" | "warn" | "error";

const LEVEL_WEIGHT: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

const SENSITIVE_KEY_PATTERNS = [
  /secret/i,
  /token/i,
  /password/i,
  /passwd/i,
  /authorization/i,
  /cookie/i,
  /api[-_]?key/i,
  /service[-_]?role/i,
  /database[-_]?url/i,
  /connection[-_]?string/i,
  /private[-_]?key/i,
];

function isSensitiveKey(key: string): boolean {
  return SENSITIVE_KEY_PATTERNS.some((pattern) => pattern.test(key));
}

export function redactSensitiveData(value: unknown, depth = 0): unknown {
  if (depth > 8 || value === null || value === undefined) {
    return value;
  }
  if (typeof value === "string") {
    if (/postgres(?:ql)?:\/\/[^/\s]+:[^@\s]+@/i.test(value)) {
      return "[REDACTED_CONNECTION_URL]";
    }
    if (/^bearer\s+\S+/i.test(value)) {
      return "Bearer [REDACTED]";
    }
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactSensitiveData(item, depth + 1));
  }
  if (value instanceof Error) {
    return {
      name: value.name,
      message: redactSensitiveData(value.message, depth + 1),
    };
  }
  if (typeof value === "object") {
    const output: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      output[key] = isSensitiveKey(key) ? "[REDACTED]" : redactSensitiveData(entry, depth + 1);
    }
    return output;
  }
  return value;
}

export interface LogEntry {
  timestamp: string;
  level: LogLevel;
  message: string;
  context?: Record<string, unknown>;
}

export interface Logger {
  debug(message: string, context?: Record<string, unknown>): void;
  info(message: string, context?: Record<string, unknown>): void;
  warn(message: string, context?: Record<string, unknown>): void;
  error(message: string, context?: Record<string, unknown>): void;
}

export function createLogger(
  minLevel: LogLevel = "info",
  sink: (line: string) => void = (line) => process.stdout.write(`${line}\n`),
): Logger {
  const threshold = LEVEL_WEIGHT[minLevel];

  const write = (level: LogLevel, message: string, context?: Record<string, unknown>): void => {
    if (LEVEL_WEIGHT[level] < threshold) {
      return;
    }
    const entry: LogEntry = {
      timestamp: new Date().toISOString(),
      level,
      message,
      ...(context !== undefined
        ? { context: redactSensitiveData(context) as Record<string, unknown> }
        : {}),
    };
    sink(JSON.stringify(entry));
  };

  return {
    debug: (message, context) => write("debug", message, context),
    info: (message, context) => write("info", message, context),
    warn: (message, context) => write("warn", message, context),
    error: (message, context) => write("error", message, context),
  };
}
