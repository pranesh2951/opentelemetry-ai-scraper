# OTel AI Observability

A modular website observability stack built with **OpenTelemetry Collector**, **Prometheus**, **Loki**, **Tempo**, **Grafana**, a sample Node.js **website**, and a Python **AI root-cause analyzer** (`AI/`).

## Architecture

```mermaid
flowchart LR
    Web["website/\n(Node.js + otel.js)"] -->|OTLP gRPC/HTTP| Col["otel-collector\n(:4317 / :4318)"]
    DockerSock["Docker Engine\n(docker_stats)"] --> Col
    Col -->|:8889 scrape| Prom["Prometheus\n(:9090)"]
    Col -->|OTLP HTTP| Loki["Loki\n(:3100)"]
    Col -->|OTLP gRPC| Tempo["Tempo\n(:3200)"]
    Prom --> Graf["Grafana\n(:3001)"]
    Loki --> Graf
    Tempo --> Graf
    Prom --> AI["AI/analyzer.py\n(Python Root-Cause)"]
    Loki --> AI
    Tempo --> AI
```

## Project Structure

- `docker-compose.yml` — Runs `otel-collector`, `prometheus`, `loki`, `tempo`, `grafana`, `website`, and `ai-analyzer`.
- `otel-collector-config.yaml` — Collector receivers (`otlp`, `httpcheck`, `docker_stats`) and exporters.
- `monitoring/` — Prometheus, Loki, Tempo, and Grafana provisioning configs.
- `nextjs-telemetry-plugin/` — Drop-in TypeScript instrumentation files for Next.js apps.
- `website/` — Sample Node.js site wired with `otel.js`.
- `AI/` — Python analyzer (lazy-loaded `AI.config` / `TelemetryAnalyzer`; requires `ADAPTION_API_KEY` env var).
- `tests/` — Automated YAML, compose, collector wiring, and secret-hygiene `unittest` suite (`5/5 PASS`).

## Quick Start

```powershell
Copy-Item .env.example .env
# Start Docker Desktop first, then:
docker compose up -d --build
```

Run automated static tests (no Docker required):

```bash
python -m unittest discover -s tests -v
```

## Endpoints (Local Only)

- **Grafana UI:** `http://localhost:3001` *(uses local dev credentials `admin`/`admin` — override before exposing externally)*
- **Prometheus API:** `http://localhost:9090/api/v1/query`
- **Loki API:** `http://localhost:3100/loki/api/v1/query_range`
- **Tempo API:** `http://localhost:3200/api/search`
- **AI Analyzer:** `http://localhost:5000`

## Status & Limitations

- **Maturity:** `Blocked` *(config, lazy-import fix, and CI `5/5 PASS`; live `docker compose up` runtime check pending Docker Desktop daemon).*
- **License:** [MIT](./LICENSE) · **Security:** [SECURITY.md](./SECURITY.md)
