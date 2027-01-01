"""OpenTelemetry AI Analyzer package using Adaption (lazy-loaded)."""

from __future__ import annotations

__all__ = ["TelemetryAnalyzer"]


def __getattr__(name: str):
    if name == "TelemetryAnalyzer":
        from .analyzer import TelemetryAnalyzer

        return TelemetryAnalyzer
    raise AttributeError(f"module {__name__!r} has no attribute {name!r}")
