"""Configuration and pipeline validation tests for OTel AI Observability."""

from __future__ import annotations

import importlib.util
import os
import unittest
from pathlib import Path
from unittest import mock

import yaml

ROOT = Path(__file__).resolve().parent.parent


class OTelConfigTests(unittest.TestCase):
    def test_required_yaml_files_parse(self) -> None:
        required = [
            ROOT / "docker-compose.yml",
            ROOT / "otel-collector-config.yaml",
            ROOT / "monitoring" / "prometheus.yml",
            ROOT / "monitoring" / "loki-config.yml",
            ROOT / "monitoring" / "tempo.yml",
            ROOT / "monitoring" / "grafana-datasources.yml",
        ]
        for path in required:
            self.assertTrue(path.exists(), f"Missing config file: {path}")
            parsed = yaml.safe_load(path.read_text(encoding="utf-8"))
            self.assertIsInstance(parsed, dict, f"Expected YAML mapping in {path}")

    def test_docker_compose_core_services(self) -> None:
        compose = yaml.safe_load((ROOT / "docker-compose.yml").read_text(encoding="utf-8"))
        services = set(compose.get("services", {}).keys())
        expected = {"otel-collector", "prometheus", "loki", "tempo", "grafana", "website", "ai-analyzer"}
        self.assertTrue(expected.issubset(services), f"Missing services: {expected - services}")

    def test_collector_pipeline_wires_signals(self) -> None:
        cfg = yaml.safe_load((ROOT / "otel-collector-config.yaml").read_text(encoding="utf-8"))
        self.assertIn("otlp", cfg.get("receivers", {}))
        self.assertIn("prometheus", cfg.get("exporters", {}))
        self.assertIn("otlphttp/loki", cfg.get("exporters", {}))
        self.assertIn("otlp/tempo", cfg.get("exporters", {}))

    def test_ai_config_has_no_hardcoded_api_key(self) -> None:
        with mock.patch.dict(os.environ, {}, clear=True):
            spec = importlib.util.spec_from_file_location("otel_ai_config", ROOT / "AI" / "config.py")
            assert spec and spec.loader
            cfg = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(cfg)
            self.assertEqual(cfg.ADAPTION_API_KEY, "")
            self.assertTrue(cfg.PROMETHEUS_URL.startswith("http"))
            self.assertTrue(cfg.LOKI_URL.startswith("http"))
            self.assertTrue(cfg.TEMPO_URL.startswith("http"))

    def test_env_example_exists(self) -> None:
        self.assertTrue((ROOT / ".env.example").exists())


if __name__ == "__main__":
    unittest.main()
