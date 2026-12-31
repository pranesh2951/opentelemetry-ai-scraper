"""Configuration for the OpenTelemetry AI Analyzer."""

import os

ADAPTION_API_KEY = os.environ.get("ADAPTION_API_KEY", "")  # Set via environment variable (never commit keys)
ADAPTION_MODEL = os.environ.get("ADAPTION_MODEL", "stack/gemma-4-26b-a4b-it-1")

PROMETHEUS_URL = os.environ.get("PROMETHEUS_URL", "http://localhost:9090").rstrip("/")
LOKI_URL = os.environ.get("LOKI_URL", "http://localhost:3100").rstrip("/")
TEMPO_URL = os.environ.get("TEMPO_URL", "http://localhost:3200").rstrip("/")
WEBSITE_URL = os.environ.get("WEBSITE_URL", os.environ.get("SIMULATOR_URL", "http://localhost:3000")).rstrip("/")

LOOKBACK_MINUTES = int(os.environ.get("LOOKBACK_MINUTES", "15"))
REQUEST_TIMEOUT_SECONDS = float(os.environ.get("TELEMETRY_TIMEOUT_SECONDS", "5.0"))
AI_TIMEOUT_SECONDS = float(os.environ.get("AI_TIMEOUT_SECONDS", "120.0"))
