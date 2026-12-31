import { metrics } from "@opentelemetry/api";
import { logs } from "@opentelemetry/api-logs";
import { getNodeAutoInstrumentations } from "@opentelemetry/auto-instrumentations-node";
import { OTLPLogExporter } from "@opentelemetry/exporter-logs-otlp-http";
import { OTLPMetricExporter } from "@opentelemetry/exporter-metrics-otlp-http";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-http";
import { Resource } from "@opentelemetry/resources";
import { BatchLogRecordProcessor, LoggerProvider } from "@opentelemetry/sdk-logs";
import { PeriodicExportingMetricReader } from "@opentelemetry/sdk-metrics";
import { NodeSDK } from "@opentelemetry/sdk-node";
import { ATTR_SERVICE_NAME, ATTR_SERVICE_VERSION } from "@opentelemetry/semantic-conventions";

let initialized = false;

export function initNodeTelemetry() {
  if (initialized) return;
  initialized = true;

  const baseEndpoint = (
    process.env.OTEL_EXPORTER_OTLP_ENDPOINT || "http://localhost:4318"
  ).replace(/\/+$/, "");

  const resource = new Resource({
    [ATTR_SERVICE_NAME]: process.env.OTEL_SERVICE_NAME || "nextjs-site",
    [ATTR_SERVICE_VERSION]: process.env.OTEL_SERVICE_VERSION || "dev",
    "deployment.environment": process.env.DEPLOYMENT_ENV || process.env.NODE_ENV || "development",
  });

  const loggerProvider = new LoggerProvider({ resource });
  loggerProvider.addLogRecordProcessor(
    new BatchLogRecordProcessor(
      new OTLPLogExporter({ url: `${baseEndpoint}/v1/logs` })
    )
  );
  logs.setGlobalLoggerProvider(loggerProvider);

  const sdk = new NodeSDK({
    resource,
    traceExporter: new OTLPTraceExporter({
      url: `${baseEndpoint}/v1/traces`,
    }),
    metricReader: new PeriodicExportingMetricReader({
      exporter: new OTLPMetricExporter({
        url: `${baseEndpoint}/v1/metrics`,
      }),
      exportIntervalMillis: 10_000,
    }),
    instrumentations: [
      getNodeAutoInstrumentations({
        "@opentelemetry/instrumentation-fs": { enabled: false },
      }),
    ],
  });

  sdk.start();
  registerRuntimeMemoryMetrics();

  const shutdown = async () => {
    try {
      await Promise.all([sdk.shutdown(), loggerProvider.shutdown()]);
    } catch {
      // Ignore shutdown errors on exit
    }
  };

  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);
}

function registerRuntimeMemoryMetrics() {
  const meter = metrics.getMeter("nextjs-runtime");

  const heapUsed = meter.createObservableGauge("nodejs.memory.heap_used_bytes", {
    description: "V8 heap memory currently used by the Next.js Node.js process",
    unit: "By",
  });
  const heapTotal = meter.createObservableGauge("nodejs.memory.heap_total_bytes", {
    description: "Total V8 heap allocated by the Next.js Node.js process",
    unit: "By",
  });
  const rss = meter.createObservableGauge("nodejs.memory.rss_bytes", {
    description: "Resident Set Size (RSS) memory of the Next.js process (OOM indicator)",
    unit: "By",
  });
  const external = meter.createObservableGauge("nodejs.memory.external_bytes", {
    description: "Memory used by C++ objects bound to V8 objects",
    unit: "By",
  });

  meter.addBatchObservableCallback(
    (result) => {
      const mem = process.memoryUsage();
      result.observe(heapUsed, mem.heapUsed);
      result.observe(heapTotal, mem.heapTotal);
      result.observe(rss, mem.rss);
      result.observe(external, mem.external);
    },
    [heapUsed, heapTotal, rss, external]
  );
}
