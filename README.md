# OpenTelemetry Website Telemetry Scraper

A modular **24/7 website telemetry scraper & observability pipeline** built with OpenTelemetry, Docker Compose, and a drop-in Next.js instrumentation module.

## What It Collects

1. **External Availability & Latency (`httpcheck`)** — Polls your live site URL (`TARGET_SITE_URL`) continuously for status codes, response times, and downtime.
2. **Container & OOM Metrics (`docker_stats`)** — Tracks container CPU, memory usage, memory limits, restarts, and OOM-kill risk.
3. **Internal Next.js Telemetry (`nextjs-telemetry-plugin/`)** — Drop-in module you can merge into your real Next.js app to capture:
   - Distributed request traces
   - Node.js V8 heap & RSS memory metrics (`nodejs_memory_rss_bytes`, `nodejs_memory_heap_used_bytes`)
   - Source-mapped errors & stack traces (`code.filepath`, `code.lineno`, `code.function`, `service.version`)
   - Security probe logs (SQLi, path traversal, XSS, scanner UAs, and request bursts)

## Project Structure

- `docker-compose.yml` — Runs `otel-collector`, `prometheus`, `loki`, `tempo`, `grafana`, and `test-site`.
- `otel-collector-config.yaml` — Collector receivers (`otlp`, `httpcheck`, `docker_stats`) and exporters.
- `monitoring/` — Configuration for Prometheus, Loki, Tempo, and Grafana datasources.
- `nextjs-telemetry-plugin/` — Standalone drop-in TypeScript files + instructions for merging into your real Next.js site.
- `test-site/` — Sample Next.js site already wired with the plugin for local testing.
- `AI/` — Python telemetry analyzer powered by Adaption (`stack/gemma-4-26b-a4b-it-1`) that queries Prometheus, Loki, and Tempo for root-cause analysis.

## Quick Start

1. Copy `.env.example` to `.env` (optional; defaults to monitoring `http://test-site:3000/api/health`):
   ```powershell
   Copy-Item .env.example .env
   ```
2. Make sure Docker Desktop is running, then start the stack:
   ```powershell
   docker-compose up -d --build
   ```
3. Generate sample traffic / simulated incidents on the test site (`http://localhost:3000`):
   - `http://localhost:3000/api/health`
   - `http://localhost:3000/api/simulate?mode=error`
   - `http://localhost:3000/api/simulate?mode=memory`
   - `http://localhost:3000/?q=1%20union%20select%201` (triggers security log)

## AI Telemetry Analyzer (`AI/`)

Run the Adaption-powered analyzer against the live Prometheus, Loki, and Tempo APIs:

```powershell
pip install -r AI/requirements.txt
python AI/main.py
```

Useful flags:
- `python AI/main.py --watch --interval 60` — Continuous monitoring loop
- `python AI/main.py --prompt "Are there any OOM risks?"` — Custom question with live telemetry
- `python AI/main.py --no-telemetry --prompt "Hello"` — Test the Adaption AI client standalone
- `python AI/main.py --json` — Output raw telemetry + AI analysis as JSON

## Endpoints for Your Future AI Service

- **Prometheus (Metrics API):** `http://localhost:9090/api/v1/query`
- **Loki (Logs & Security Events API):** `http://localhost:3100/loki/api/v1/query_range`
- **Tempo (Traces API):** `http://localhost:3200/api/search`
- **Grafana (Visual UI):** `http://localhost:3001`
