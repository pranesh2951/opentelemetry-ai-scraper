"""CLI entrypoint for the OpenTelemetry AI Analyzer."""

from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path

# Support running either `python AI/main.py` or `python -m AI.main`
if __package__ in (None, ""):
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from AI.analyzer import TelemetryAnalyzer
from AI.config import ADAPTION_MODEL, LOOKBACK_MINUTES


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Analyze OpenTelemetry data using Adaption AI.")
    parser.add_argument("--prompt", type=str, default=None, help="Custom prompt for the AI.")
    parser.add_argument(
        "--no-telemetry",
        action="store_true",
        help="Send --prompt directly to the AI without querying Prometheus/Loki/Tempo.",
    )
    parser.add_argument(
        "--lookback",
        type=int,
        default=LOOKBACK_MINUTES,
        help=f"Lookback window in minutes for logs/traces (default: {LOOKBACK_MINUTES}).",
    )
    parser.add_argument(
        "--model",
        type=str,
        default=ADAPTION_MODEL,
        help=f"Adaption model identifier (default: {ADAPTION_MODEL}).",
    )
    parser.add_argument("--watch", action="store_true", help="Continuously analyze on an interval.")
    parser.add_argument("--interval", type=int, default=60, help="Watch interval in seconds (default: 60).")
    parser.add_argument("--json", action="store_true", help="Print output as JSON.")
    return parser.parse_args()


def run_once(analyzer: TelemetryAnalyzer, args: argparse.Namespace) -> None:
    if args.no_telemetry:
        prompt = args.prompt or "Reply with OK and confirm you are ready to analyze OpenTelemetry data."
        answer = analyzer.ask(prompt=prompt, telemetry=None)
        if args.json:
            print(json.dumps({"model": analyzer.model, "analysis": answer}, indent=2))
        else:
            print(answer)
        return

    result = analyzer.analyze_snapshot(lookback_minutes=args.lookback, custom_prompt=args.prompt)
    if args.json:
        print(json.dumps(result, indent=2, default=str))
    else:
        print(f"=== OpenTelemetry AI Analysis ({result['model']}) ===\n")
        print(result["analysis"])


def main() -> None:
    args = parse_args()
    analyzer = TelemetryAnalyzer(model=args.model)

    if not args.watch:
        run_once(analyzer, args)
        return

    try:
        while True:
            run_once(analyzer, args)
            print("\n" + "-" * 60 + "\n")
            time.sleep(args.interval)
    except KeyboardInterrupt:
        print("\nStopped.")


if __name__ == "__main__":
    main()
