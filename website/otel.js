const crypto = require("crypto");

const OTLP_ENDPOINT = (process.env.OTEL_EXPORTER_OTLP_ENDPOINT || "http://localhost:4318").replace(/\/+$/, "");
const SERVICE_NAME = process.env.OTEL_SERVICE_NAME || "novamart-web";
const SERVICE_VERSION = process.env.OTEL_SERVICE_VERSION || "1.0.0";
const DEPLOYMENT_ENV = process.env.DEPLOYMENT_ENV || "local";

const RESOURCE_ATTRIBUTES = [
  { key: "service.name", value: { stringValue: SERVICE_NAME } },
  { key: "service.version", value: { stringValue: SERVICE_VERSION } },
  { key: "deployment.environment", value: { stringValue: DEPLOYMENT_ENV } },
];

let lastOtelError = null;
let lastOtelSuccessAt = null;

function nowNs() {
  return (BigInt(Date.now()) * 1000000n).toString();
}

function randomHex(bytes) {
  return crypto.randomBytes(bytes).toString("hex");
}

function toOtelAttributes(attrs = {}) {
  return Object.entries(attrs)
    .filter(([, v]) => v !== undefined && v !== null)
    .map(([key, value]) => {
      if (typeof value === "number") {
        return Number.isInteger(value)
          ? { key, value: { intValue: String(value) } }
          : { key, value: { doubleValue: value } };
      }
      if (typeof value === "boolean") {
        return { key, value: { boolValue: value } };
      }
      return { key, value: { stringValue: String(value) } };
    });
}

async function postOtlp(path, payload) {
  try {
    const res = await fetch(`${OTLP_ENDPOINT}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(2000),
    });
    if (!res.ok) {
      lastOtelError = `HTTP ${res.status}`;
      return false;
    }
    lastOtelError = null;
    lastOtelSuccessAt = new Date().toISOString();
    return true;
  } catch (err) {
    lastOtelError = err.message;
    return false;
  }
}

function emitLog({ severityText = "INFO", severityNumber = 9, body, attributes = {}, traceId, spanId }) {
  const ts = nowNs();
  const record = {
    timeUnixNano: ts,
    observedTimeUnixNano: ts,
    severityNumber,
    severityText,
    body: { stringValue: String(body) },
    attributes: toOtelAttributes(attributes),
  };
  if (traceId) record.traceId = traceId;
  if (spanId) record.spanId = spanId;

  return postOtlp("/v1/logs", {
    resourceLogs: [
      {
        resource: { attributes: RESOURCE_ATTRIBUTES },
        scopeLogs: [{ scope: { name: "novamart-web", version: SERVICE_VERSION }, logRecords: [record] }],
      },
    ],
  });
}

function emitSpan({
  name,
  traceId = randomHex(16),
  spanId = randomHex(8),
  startTimeNs,
  endTimeNs = nowNs(),
  statusCode = 1,
  statusMessage = "",
  attributes = {},
}) {
  const start = startTimeNs || endTimeNs;
  return postOtlp("/v1/traces", {
    resourceSpans: [
      {
        resource: { attributes: RESOURCE_ATTRIBUTES },
        scopeSpans: [
          {
            scope: { name: "novamart-web", version: SERVICE_VERSION },
            spans: [
              {
                traceId,
                spanId,
                name,
                kind: 2,
                startTimeUnixNano: String(start),
                endTimeUnixNano: String(endTimeNs),
                attributes: toOtelAttributes(attributes),
                status: { code: statusCode, message: statusMessage },
              },
            ],
          },
        ],
      },
    ],
  });
}

function gaugeMetric(name, value, isInt = false) {
  const ts = nowNs();
  return {
    name,
    gauge: {
      dataPoints: [
        {
          timeUnixNano: ts,
          ...(isInt ? { asInt: String(Math.round(value)) } : { asDouble: Number(value) }),
        },
      ],
    },
  };
}

function emitMetrics(snapshot) {
  const mem = process.memoryUsage();
  const metrics = [
    gaugeMetric("website_requests_total", snapshot.requests, true),
    gaugeMetric("website_errors_total", snapshot.errors, true),
    gaugeMetric("website_error_rate_percent", snapshot.errorRatePercent, false),
    gaugeMetric("website_average_latency_ms", snapshot.averageLatencyMs, true),
    gaugeMetric("website_active_faults", snapshot.activeFaults, true),
    gaugeMetric("nodejs_memory_rss_bytes", mem.rss, true),
    gaugeMetric("nodejs_memory_heap_used_bytes", mem.heapUsed, true),
  ];

  return postOtlp("/v1/metrics", {
    resourceMetrics: [
      {
        resource: { attributes: RESOURCE_ATTRIBUTES },
        scopeMetrics: [{ scope: { name: "novamart-web", version: SERVICE_VERSION }, metrics }],
      },
    ],
  });
}

function getOtelStatus() {
  return {
    endpoint: OTLP_ENDPOINT,
    serviceName: SERVICE_NAME,
    connected: lastOtelError === null && lastOtelSuccessAt !== null,
    lastSuccessAt: lastOtelSuccessAt,
    lastError: lastOtelError,
  };
}

module.exports = {
  nowNs,
  randomHex,
  emitLog,
  emitSpan,
  emitMetrics,
  getOtelStatus,
};
