"""Client helpers for querying Prometheus, Loki, and Tempo."""

from __future__ import annotations

import time
from typing import Any

import requests

from .config import (
    LOOKBACK_MINUTES,
    LOKI_URL,
    PROMETHEUS_URL,
    REQUEST_TIMEOUT_SECONDS,
    TEMPO_URL,
    WEBSITE_URL,
)

DEFAULT_PROMQL_QUERIES: dict[str, str] = {
    "http_status": "httpcheck_status",
    "http_duration_ms": "httpcheck_duration_ms",
    "nodejs_rss_bytes": "nodejs_memory_rss_bytes",
    "nodejs_heap_used_bytes": "nodejs_memory_heap_used_bytes",
    "container_memory_bytes": "container_memory_usage_total",
    "container_memory_limit_bytes": "container_memory_usage_limit",
    "website_requests_total": "website_requests_total",
    "website_errors_total": "website_errors_total",
    "website_error_rate_percent": "website_error_rate_percent",
    "website_average_latency_ms": "website_average_latency_ms",
    "website_active_faults": "website_active_faults",
}


def _safe_get(
    url: str,
    params: dict[str, Any] | None = None,
    allow_error_json: bool = False,
) -> tuple[dict[str, Any] | list[Any] | None, str | None]:
    """Perform a GET request and return (json_data, error_message)."""
    try:
        resp = requests.get(url, params=params, timeout=REQUEST_TIMEOUT_SECONDS)
        if not resp.ok and allow_error_json:
            try:
                return resp.json(), f"HTTP {resp.status_code}"
            except ValueError:
                pass
        resp.raise_for_status()
        return resp.json(), None
    except requests.RequestException as exc:
        return None, str(exc)


def query_prometheus(queries: dict[str, str] | None = None) -> dict[str, Any]:
    """Query instant metrics from Prometheus."""
    target_queries = queries or DEFAULT_PROMQL_QUERIES
    results: dict[str, Any] = {}
    errors: dict[str, str] = {}

    for name, expr in target_queries.items():
        data, err = _safe_get(f"{PROMETHEUS_URL}/api/v1/query", params={"query": expr})
        if err:
            errors[name] = err
            continue
        series = (data or {}).get("data", {}).get("result", [])
        results[name] = [
            {"metric": item.get("metric", {}), "value": item.get("value")}
            for item in series[:10]
        ]

    return {"metrics": results, "errors": errors}


def query_loki(
    logql: str = '{service_name=~".+"}',
    lookback_minutes: int = LOOKBACK_MINUTES,
    limit: int = 50,
) -> dict[str, Any]:
    """Query recent logs and security events from Loki."""
    end_ns = int(time.time() * 1_000_000_000)
    start_ns = end_ns - lookback_minutes * 60 * 1_000_000_000

    data, err = _safe_get(
        f"{LOKI_URL}/loki/api/v1/query_range",
        params={
            "query": logql,
            "start": str(start_ns),
            "end": str(end_ns),
            "limit": limit,
            "direction": "BACKWARD",
        },
    )
    if err:
        return {"logs": [], "error": err}

    entries: list[dict[str, Any]] = []
    for stream in (data or {}).get("data", {}).get("result", []):
        labels = stream.get("stream", {})
        for ts, line in stream.get("values", []):
            entries.append({"timestamp": ts, "labels": labels, "line": line})

    return {"logs": entries[:limit], "error": None}


def query_tempo(lookback_minutes: int = LOOKBACK_MINUTES, limit: int = 20) -> dict[str, Any]:
    """Query recent distributed traces from Tempo."""
    end_s = int(time.time())
    start_s = end_s - lookback_minutes * 60

    data, err = _safe_get(
        f"{TEMPO_URL}/api/search",
        params={"start": start_s, "end": end_s, "limit": limit},
    )
    if err:
        return {"traces": [], "error": err}

    traces = (data or {}).get("traces", [])
    return {"traces": traces[:limit], "error": None}


def query_website() -> dict[str, Any]:
    """Query live health and simulation state from the NovaMart website."""
    health, health_err = _safe_get(f"{WEBSITE_URL}/api/health", allow_error_json=True)
    state, state_err = _safe_get(f"{WEBSITE_URL}/api/sim/state")

    return {
        "url": WEBSITE_URL,
        "health": health,
        "metrics": (state or {}).get("metrics") if isinstance(state, dict) else None,
        "active_faults": (state or {}).get("activeFaults", []) if isinstance(state, dict) else [],
        "open_incidents": (state or {}).get("incidents", [])[:10] if isinstance(state, dict) else [],
        "errors": {k: v for k, v in {"health": health_err, "state": state_err}.items() if v is not None},
    }


def collect_telemetry_snapshot(lookback_minutes: int = LOOKBACK_MINUTES) -> dict[str, Any]:
    """Collect a combined snapshot from Prometheus, Loki, Tempo, and the NovaMart website."""
    return {
        "lookback_minutes": lookback_minutes,
        "website": query_website(),
        "prometheus": query_prometheus(),
        "loki": query_loki(lookback_minutes=lookback_minutes),
        "tempo": query_tempo(lookback_minutes=lookback_minutes),
    }
