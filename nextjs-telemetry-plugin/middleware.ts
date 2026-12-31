import { NextFetchEvent, NextRequest, NextResponse } from "next/server";

interface SecuritySignal {
  category: string;
  pattern: string;
  severity: "WARN" | "ERROR";
}

const ATTACK_SIGNATURES: Array<{ category: string; regex: RegExp; severity: "WARN" | "ERROR" }> = [
  {
    category: "sql_injection",
    regex: /(\bunion\b.+\bselect\b|\bor\b\s+1\s*=\s*1|'\s*or\s*'|--\s*$|;\s*drop\s+table|\bsleep\s*\()/i,
    severity: "ERROR",
  },
  {
    category: "path_traversal",
    regex: /(\.\.[/\\]|%2e%2e[/\\%]|\/etc\/passwd|\/\.env\b)/i,
    severity: "ERROR",
  },
  {
    category: "xss_probe",
    regex: /(<script\b|javascript:|onerror\s*=|onload\s*=)/i,
    severity: "WARN",
  },
];

const SCANNER_UA_REGEX = /(sqlmap|nikto|gobuster|nuclei|masscan|dirbuster|wpscan)/i;

// Lightweight per-isolate sliding window to flag rapid request bursts
const ipBurstTracker = new Map<string, { count: number; windowStart: number }>();
const BURST_WINDOW_MS = 10_000;
const BURST_THRESHOLD = 40;

function detectSecuritySignals(req: NextRequest, clientIp: string): SecuritySignal[] {
  const signals: SecuritySignal[] = [];
  const rawTarget = `${req.nextUrl.pathname}${req.nextUrl.search}`;
  const decodedTarget = (() => {
    try {
      return decodeURIComponent(rawTarget);
    } catch {
      return rawTarget;
    }
  })();

  for (const sig of ATTACK_SIGNATURES) {
    if (sig.regex.test(decodedTarget)) {
      signals.push({
        category: sig.category,
        pattern: sig.regex.source,
        severity: sig.severity,
      });
    }
  }

  const ua = req.headers.get("user-agent") || "";
  if (SCANNER_UA_REGEX.test(ua)) {
    signals.push({
      category: "security_scanner",
      pattern: ua.slice(0, 120),
      severity: "WARN",
    });
  }

  const now = Date.now();
  const entry = ipBurstTracker.get(clientIp);
  if (!entry || now - entry.windowStart > BURST_WINDOW_MS) {
    ipBurstTracker.set(clientIp, { count: 1, windowStart: now });
  } else {
    entry.count += 1;
    if (entry.count === BURST_THRESHOLD) {
      signals.push({
        category: "rate_burst",
        pattern: `${entry.count} requests in ${BURST_WINDOW_MS / 1000}s`,
        severity: "WARN",
      });
    }
  }

  return signals;
}

async function sendOtlpSecurityLog(
  req: NextRequest,
  clientIp: string,
  signals: SecuritySignal[]
): Promise<void> {
  const baseEndpoint = (
    process.env.OTEL_EXPORTER_OTLP_ENDPOINT || "http://localhost:4318"
  ).replace(/\/+$/, "");

  const timeUnixNano = (BigInt(Date.now()) * 1_000_000n).toString();
  const highestSeverity = signals.some((s) => s.severity === "ERROR") ? "ERROR" : "WARN";

  const payload = {
    resourceLogs: [
      {
        resource: {
          attributes: [
            {
              key: "service.name",
              value: { stringValue: process.env.OTEL_SERVICE_NAME || "nextjs-site" },
            },
            {
              key: "service.version",
              value: { stringValue: process.env.OTEL_SERVICE_VERSION || "dev" },
            },
          ],
        },
        scopeLogs: [
          {
            scope: { name: "nextjs-security-middleware" },
            logRecords: [
              {
                timeUnixNano,
                severityNumber: highestSeverity === "ERROR" ? 17 : 13,
                severityText: highestSeverity,
                body: {
                  stringValue: `Suspicious request detected: ${signals.map((s) => s.category).join(", ")} on ${req.method} ${req.nextUrl.pathname}`,
                },
                attributes: [
                  { key: "event.type", value: { stringValue: "security.suspicious_request" } },
                  { key: "client.address", value: { stringValue: clientIp } },
                  { key: "http.request.method", value: { stringValue: req.method } },
                  { key: "url.path", value: { stringValue: req.nextUrl.pathname } },
                  { key: "url.query", value: { stringValue: req.nextUrl.search.slice(0, 300) } },
                  {
                    key: "security.categories",
                    value: { stringValue: signals.map((s) => s.category).join(",") },
                  },
                  {
                    key: "user_agent.original",
                    value: { stringValue: (req.headers.get("user-agent") || "").slice(0, 200) },
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  };

  try {
    await fetch(`${baseEndpoint}/v1/logs`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  } catch {
    // Telemetry export errors must never block site traffic
  }
}

export function middleware(req: NextRequest, event: NextFetchEvent) {
  const forwarded = req.headers.get("x-forwarded-for");
  const clientIp =
    forwarded?.split(",")[0]?.trim() ||
    req.headers.get("x-real-ip") ||
    "unknown";

  const signals = detectSecuritySignals(req, clientIp);
  if (signals.length > 0) {
    event.waitUntil(sendOtlpSecurityLog(req, clientIp, signals));
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
