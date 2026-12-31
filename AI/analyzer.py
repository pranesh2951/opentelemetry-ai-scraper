"""AI-powered telemetry analyzer built on the Adaption SDK."""

from __future__ import annotations

import json
from typing import Any

from adaption import Adaption

from .config import ADAPTION_API_KEY, ADAPTION_MODEL, AI_TIMEOUT_SECONDS, LOOKBACK_MINUTES
from .telemetry_client import collect_telemetry_snapshot

SYSTEM_INSTRUCTIONS = """You are an expert Site Reliability Engineer (SRE) and Application Security Analyst.
You analyze OpenTelemetry telemetry and live website state collected from the NovaMart web application and its Docker observability stack:
- NovaMart live state (/api/health, /api/sim/state)
- Prometheus metrics (httpcheck availability/latency, website_*, Node.js RSS/heap memory, container memory usage/limits)
- Loki logs (application exceptions, fault injections, and security probe logs)
- Tempo traces (distributed request traces, fault spans, and latencies)

Be concise, factual, and actionable. Cite exact metric values, fault IDs, filepaths/line numbers, or trace IDs when present in the data. If any backend is unreachable or has no data yet, state that clearly without inventing numbers."""

REMEDIATION_ACTIONS = {
    "DB_CONNECTION_LOST": ("restart_db_pool", "Restart DB Connection Pool"),
    "PAYMENT_TIMEOUT": ("enable_payment_fallback", "Switch to Fallback Payment Gateway"),
    "AUTH_SERVICE_DOWN": ("reset_auth_provider", "Reset Auth Provider Circuit Breaker"),
    "MEMORY_LEAK": ("flush_memory_cache", "Flush In-Memory Cache & Run GC"),
    "RATE_LIMIT_BURST": ("clear_rate_limiter", "Reset Rate Limiter & Throttle Edge"),
    "CACHE_FAILURE": ("rebuild_edge_cache", "Warm & Reconnect Edge Cache"),
    "SECURITY_PROBE": ("enable_waf_rule", "Enable WAF Block Rule & Clear Probe"),
}


class TelemetryAnalyzer:
    """Wrapper around Adaption client for OpenTelemetry analysis."""

    def __init__(
        self,
        api_key: str = ADAPTION_API_KEY,
        model: str = ADAPTION_MODEL,
        timeout: float = AI_TIMEOUT_SECONDS,
    ) -> None:
        if not api_key:
            raise ValueError("ADAPTION_API_KEY must be set.")
        self.model = model
        self.client = Adaption(api_key=api_key, timeout=timeout)

    def ask(
        self,
        prompt: str,
        telemetry: dict[str, Any] | None = None,
        instructions: str = SYSTEM_INSTRUCTIONS,
    ) -> str:
        """Send a prompt (optionally with telemetry context) to the Adaption model."""
        full_input = prompt
        if telemetry is not None:
            serialized = json.dumps(telemetry, indent=2, default=str)
            full_input = f"Telemetry Snapshot:\n```json\n{serialized}\n```\n\nRequest:\n{prompt}"

        response = self.client.responses.create(
            model=self.model,
            instructions=instructions,
            input=full_input,
        )
        return getattr(response, "output_text", str(response))

    def analyze_snapshot(
        self,
        lookback_minutes: int = LOOKBACK_MINUTES,
        custom_prompt: str | None = None,
    ) -> dict[str, Any]:
        """Fetch live telemetry and return both the raw snapshot and AI analysis."""
        snapshot = collect_telemetry_snapshot(lookback_minutes=lookback_minutes)
        prompt = custom_prompt or (
            "Analyze this telemetry snapshot. Provide:\n"
            "1. Overall service health & availability\n"
            "2. Memory / OOM risk assessment\n"
            "3. Application errors (include code.filepath, code.lineno, code.function if present)\n"
            "4. Security probes or suspicious traffic\n"
            "5. Recommended next actions"
        )
        analysis = self.ask(prompt=prompt, telemetry=snapshot)
        return {
            "model": self.model,
            "telemetry": snapshot,
            "analysis": analysis,
        }

    def analyze_incident(self, event_context: dict[str, Any]) -> dict[str, Any]:
        """Diagnose a newly detected incident and return structured alert, reason, and solution."""
        snapshot = collect_telemetry_snapshot(lookback_minutes=5)
        fault_id = str(event_context.get("fault_id", "UNKNOWN"))
        default_action, default_label = REMEDIATION_ACTIONS.get(
            fault_id, ("clear_fault", "Clear Active Fault")
        )

        prompt = (
            "An incident was just detected on the NovaMart website. Analyze the incident context and live telemetry, "
            "and respond with ONLY valid JSON (no markdown fences) containing these exact keys:\n"
            '- "title": short alert title (max 8 words)\n'
            '- "severity": one of "critical", "high", "medium", "low"\n'
            '- "reason": 1-2 sentence root-cause explanation citing exact error/metrics/trace if available\n'
            '- "solution_summary": 1-2 sentence actionable fix for human approval\n'
            f'- "recommended_action": "{default_action}" (or choose from {list(v[0] for v in REMEDIATION_ACTIONS.values())})\n'
            f'- "action_label": "{default_label}"\n'
            '- "confidence": float between 0.5 and 0.99\n\n'
            f"Incident Context:\n```json\n{json.dumps(event_context, indent=2, default=str)}\n```"
        )

        raw = self.ask(prompt=prompt, telemetry=snapshot)
        cleaned = raw.strip()
        if cleaned.startswith("```"):
            lines = cleaned.splitlines()
            if lines[0].startswith("```"):
                lines = lines[1:]
            if lines and lines[-1].strip().startswith("```"):
                lines = lines[:-1]
            cleaned = "\n".join(lines).strip()

        try:
            parsed = json.loads(cleaned)
        except json.JSONDecodeError:
            parsed = {
                "title": f"{fault_id} on {event_context.get('route', '/')}",
                "severity": "high",
                "reason": raw[:400],
                "solution_summary": f"Apply '{default_label}' to resolve {fault_id}.",
                "recommended_action": default_action,
                "action_label": default_label,
                "confidence": 0.8,
            }

        parsed["model"] = self.model
        return parsed
