# Next.js Telemetry Plugin (Drop-In Scraper Module)

Copy these files into your real Next.js project (`src/` or root, depending on your project layout) to emit traces, memory/OOM metrics, source-mapped errors, and security logs into the OpenTelemetry pipeline.

## 1. Install Required Packages

```bash
npm install @opentelemetry/api @opentelemetry/api-logs @opentelemetry/auto-instrumentations-node @opentelemetry/exporter-logs-otlp-http @opentelemetry/exporter-metrics-otlp-http @opentelemetry/exporter-trace-otlp-http @opentelemetry/resources @opentelemetry/sdk-logs @opentelemetry/sdk-metrics @opentelemetry/sdk-node @opentelemetry/semantic-conventions
```

## 2. Copy Files into Your Next.js App

- `instrumentation.ts` -> `<project-root>/instrumentation.ts` (or `src/instrumentation.ts`)
- `instrumentation.node.ts` -> alongside `instrumentation.ts`
- `telemetry-logger.ts` -> alongside `instrumentation.ts`
- `middleware.ts` -> `<project-root>/middleware.ts` (if you already have a `middleware.ts`, import and call the security inspection helper from it)

> **Note:** On Next.js 15+, `instrumentation.ts` is enabled automatically. On Next.js 14, set `experimental: { instrumentationHook: true }` in `next.config.js`.

## 3. Environment Variables for Your Next.js Container

```env
OTEL_SERVICE_NAME=my-real-site
OTEL_SERVICE_VERSION=<git-commit-sha>
OTEL_EXPORTER_OTLP_ENDPOINT=http://otel-collector:4318
NODE_OPTIONS=--enable-source-maps
DEPLOYMENT_ENV=production
```

## 4. Querying Scraped Telemetry from Your Future AI

- **Prometheus (Metrics — Memory, OOM, CPU, Latency, Uptime):** `http://localhost:9090/api/v1/query`
  - Example: `nodejs_memory_rss_bytes`, `container_memory_usage_total`, `httpcheck_status`
- **Loki (Logs — Exceptions, `code.filepath`, `code.lineno`, Security Probes):** `http://localhost:3100/loki/api/v1/query_range`
  - Example: `{service_name="nextjs-site"}`
- **Tempo (Distributed Traces):** `http://localhost:3200/api/search`
