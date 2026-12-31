import { context, trace } from "@opentelemetry/api";
import { logs, SeverityNumber } from "@opentelemetry/api-logs";

export type TelemetrySeverity = "INFO" | "WARN" | "ERROR" | "FATAL";

export interface TelemetryEventInput {
  severity: TelemetrySeverity;
  eventType: string;
  message: string;
  attributes?: Record<string, string | number | boolean>;
  error?: unknown;
}

const SEVERITY_MAP: Record<TelemetrySeverity, SeverityNumber> = {
  INFO: SeverityNumber.INFO,
  WARN: SeverityNumber.WARN,
  ERROR: SeverityNumber.ERROR,
  FATAL: SeverityNumber.FATAL,
};

function extractCodeLocation(stack?: string): Record<string, string | number> {
  if (!stack) return {};
  const lines = stack.split("\n").slice(1);
  for (const line of lines) {
    if (line.includes("node_modules")) continue;
    const match = line.match(/at\s+(?:(.+?)\s+\()?(.+?):(\d+):(\d+)\)?/);
    if (match) {
      return {
        "code.function": match[1] || "anonymous",
        "code.filepath": match[2],
        "code.lineno": Number(match[3]),
      };
    }
  }
  return {};
}

/**
 * Emits a structured OpenTelemetry log record enriched with trace correlation
 * and source-mapped code location (filepath, line number, function) for AI RCA.
 */
export function emitTelemetryEvent(input: TelemetryEventInput): void {
  try {
    const logger = logs.getLogger("nextjs-telemetry");
    const activeSpan = trace.getSpan(context.active());
    const spanCtx = activeSpan?.spanContext();

    const attrs: Record<string, string | number | boolean> = {
      "event.type": input.eventType,
      ...(input.attributes || {}),
    };

    if (spanCtx) {
      attrs["trace_id"] = spanCtx.traceId;
      attrs["span_id"] = spanCtx.spanId;
    }

    if (input.error instanceof Error) {
      attrs["exception.type"] = input.error.name;
      attrs["exception.message"] = input.error.message;
      attrs["exception.stacktrace"] = input.error.stack || "";
      Object.assign(attrs, extractCodeLocation(input.error.stack));
      activeSpan?.recordException(input.error);
    }

    logger.emit({
      severityNumber: SEVERITY_MAP[input.severity],
      severityText: input.severity,
      body: input.message,
      attributes: attrs,
    });
  } catch {
    // Never allow telemetry failure to break application flow
  }
}
