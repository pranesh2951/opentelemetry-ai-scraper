const express = require("express");
const http = require("http");
const WS = require("ws");
const path = require("path");
const otel = require("./otel");

const app = express();
const server = http.createServer(app);
const wss = new WS.Server({ server, path: "/ws" });

const PORT = Number(process.env.PORT || 3000);
const AI_ANALYZER_URL = (process.env.AI_ANALYZER_URL || "http://localhost:5000").replace(/\/+$/, "");

app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

// Realistic catalog for NovaMart storefront
const PRODUCTS = [
  { id: "nv-book-16", name: "NovaBook Pro 16", category: "Laptops", price: 1899, stock: 14, rating: 4.9, badge: "Best Seller", desc: "M-series workstation, 32GB unified memory, 1TB NVMe." },
  { id: "qn-anc-2", name: "Quantum ANC Headphones", category: "Audio", price: 349, stock: 42, rating: 4.8, badge: "New", desc: "Adaptive noise cancellation with 40h battery life." },
  { id: "am-wifi-7", name: "AeroMesh Wi-Fi 7 Router", category: "Networking", price: 279, stock: 23, rating: 4.7, badge: "Pro", desc: "Tri-band 10Gbps mesh coverage up to 3,500 sq ft." },
  { id: "pl-oled-4k", name: "Pulse 4K OLED Monitor", category: "Displays", price: 999, stock: 8, rating: 4.9, badge: "Studio", desc: "32-inch 240Hz HDR OLED with USB-C 90W power." },
  { id: "vg-gan-140", name: "VoltGaN 140W Charger", category: "Accessories", price: 89, stock: 85, rating: 4.6, badge: "Compact", desc: "Triple-port GaN fast charger for laptop & phone." },
  { id: "mk-pro-wl", name: "MechKey Pro Wireless", category: "Peripherals", price: 159, stock: 31, rating: 4.8, badge: "Tactile", desc: "Hot-swappable gasket mount mechanical keyboard." },
  { id: "st-nvme-2t", name: "Stratus NVMe 2TB SSD", category: "Storage", price: 179, stock: 54, rating: 4.7, badge: "Gen5", desc: "12,000 MB/s PCIe Gen5 M.2 solid state drive." },
  { id: "ob-dock-11", name: "Orbit Thunderbolt Dock", category: "Accessories", price: 229, stock: 19, rating: 4.5, badge: "11-in-1", desc: "Dual 4K display output, 2.5GbE, and SD UHS-II." },
];

// Simulated fault catalog tied to real website endpoints
const FAULT_CATALOG = [
  {
    id: "DB_CONNECTION_LOST",
    name: "Database Connection Lost",
    severity: "critical",
    affectedRoutes: ["/api/products", "/api/search", "/api/checkout"],
    httpStatus: 503,
    message: "PostgreSQL primary connection pool exhausted (ECONNREFUSED 10.0.4.12:5432).",
    defaultAction: "restart_db_pool",
    defaultActionLabel: "Restart DB Connection Pool",
  },
  {
    id: "PAYMENT_TIMEOUT",
    name: "Payment Gateway Timeout",
    severity: "high",
    affectedRoutes: ["/api/checkout"],
    httpStatus: 504,
    message: "Upstream Stripe/payment processor did not respond within 1500ms.",
    defaultAction: "enable_payment_fallback",
    defaultActionLabel: "Switch to Fallback Payment Gateway",
  },
  {
    id: "AUTH_SERVICE_DOWN",
    name: "Identity Service Down",
    severity: "high",
    affectedRoutes: ["/api/auth/login"],
    httpStatus: 503,
    message: "OAuth/JWT signing service returned 503 Service Unavailable.",
    defaultAction: "reset_auth_provider",
    defaultActionLabel: "Reset Auth Provider Circuit Breaker",
  },
  {
    id: "MEMORY_LEAK",
    name: "Node.js Heap Memory Spike",
    severity: "high",
    affectedRoutes: ["/api/products", "/api/checkout"],
    httpStatus: 500,
    message: "In-memory session/cache buffer grew abnormally, causing GC stalls.",
    defaultAction: "flush_memory_cache",
    defaultActionLabel: "Flush In-Memory Cache & Run GC",
  },
  {
    id: "RATE_LIMIT_BURST",
    name: "API Rate Limit Exceeded",
    severity: "medium",
    affectedRoutes: ["/api/products", "/api/search"],
    httpStatus: 429,
    message: "Too many requests from upstream edge client; rate limiter tripped.",
    defaultAction: "clear_rate_limiter",
    defaultActionLabel: "Reset Rate Limiter & Throttle Edge",
  },
  {
    id: "CACHE_FAILURE",
    name: "Redis Cache Latency Spike",
    severity: "medium",
    affectedRoutes: ["/api/products", "/api/search"],
    httpStatus: 200,
    message: "Redis cache miss storm causing 900-1400ms DB fallback latency.",
    defaultAction: "rebuild_edge_cache",
    defaultActionLabel: "Warm & Reconnect Edge Cache",
  },
  {
    id: "SECURITY_PROBE",
    name: "SQLi / XSS Security Probe",
    severity: "high",
    affectedRoutes: ["/api/search"],
    httpStatus: 403,
    message: "Malicious SQL injection / XSS payload detected on /api/search.",
    defaultAction: "enable_waf_rule",
    defaultActionLabel: "Enable WAF Block Rule & Clear Probe",
  },
];

const activeFaults = new Map();
const incidents = [];
const recentEvents = [];
const orders = [];
let memoryLeakBuffers = [];
let trafficTimer = null;
let trafficEnabled = false;
const startTime = Date.now();
const metricsState = { requests: 0, errors: 0, totalLatency: 0 };

// Deduplicate immediate AI calls for the same fault within 8 seconds
const lastAnalyzedByKey = new Map();

function broadcast(type, payload = {}) {
  const msg = {
    eventId: `evt_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    timestamp: new Date().toISOString(),
    type,
    ...payload,
  };
  recentEvents.unshift(msg);
  if (recentEvents.length > 200) recentEvents.length = 200;

  const raw = JSON.stringify(msg);
  wss.clients.forEach((client) => {
    if (client.readyState === WS.OPEN) {
      client.send(raw);
    }
  });
  return msg;
}

function expireFaults() {
  const now = Date.now();
  for (const [id, fault] of activeFaults.entries()) {
    if (fault.expiresAt && now > fault.expiresAt) {
      activeFaults.delete(id);
      if (id === "MEMORY_LEAK") memoryLeakBuffers = [];
      otel.emitLog({
        severityText: "INFO",
        severityNumber: 9,
        body: `[${id}] ${fault.name} auto-expired`,
        attributes: { "fault.id": id, "event.type": "fault.expired" },
      });
      broadcast("fault.expired", { faultId: id, name: fault.name });
    }
  }
}

function getMetrics() {
  expireFaults();
  const mem = process.memoryUsage();
  return {
    requests: metricsState.requests,
    errors: metricsState.errors,
    errorRatePercent: metricsState.requests
      ? Number(((metricsState.errors / metricsState.requests) * 100).toFixed(1))
      : 0,
    averageLatencyMs: metricsState.requests
      ? Math.round(metricsState.totalLatency / metricsState.requests)
      : 0,
    activeFaults: activeFaults.size,
    openIncidents: incidents.filter((i) => i.status === "awaiting_approval" || i.status === "analyzing").length,
    memoryRssMb: Number((mem.rss / (1024 * 1024)).toFixed(1)),
    memoryHeapMb: Number((mem.heapUsed / (1024 * 1024)).toFixed(1)),
    uptimeSeconds: Math.floor((Date.now() - startTime) / 1000),
    trafficEnabled,
  };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function detectSecurityProbe(query) {
  if (!query) return null;
  const q = String(query).toLowerCase();
  if (q.includes("union select") || q.includes("' or 1=1") || q.includes("drop table")) {
    return "SQL Injection pattern";
  }
  if (q.includes("<script") || q.includes("onerror=")) {
    return "XSS payload pattern";
  }
  if (q.includes("../")) {
    return "Path traversal pattern";
  }
  return null;
}

async function triggerIncidentAnalysis({ faultId, route, statusCode, message, traceId, spanId, origin = "runtime" }) {
  const dedupeKey = `${faultId}:${route}`;
  const lastAt = lastAnalyzedByKey.get(dedupeKey) || 0;
  if (Date.now() - lastAt < 8000) {
    return null;
  }
  lastAnalyzedByKey.set(dedupeKey, Date.now());

  const faultMeta = FAULT_CATALOG.find((f) => f.id === faultId);
  const incident = {
    id: `inc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    createdAt: new Date().toISOString(),
    faultId,
    route,
    statusCode,
    traceId,
    spanId,
    origin,
    status: "analyzing",
    title: faultMeta ? faultMeta.name : `Error on ${route}`,
    severity: faultMeta ? faultMeta.severity : statusCode >= 500 ? "high" : "medium",
    reason: "AI is analyzing live telemetry, logs, and traces...",
    solution_summary: "",
    recommended_action: faultMeta ? faultMeta.defaultAction : "clear_fault",
    action_label: faultMeta ? faultMeta.defaultActionLabel : "Clear Active Fault",
    confidence: null,
    ai_model: null,
  };

  incidents.unshift(incident);
  if (incidents.length > 50) incidents.length = 50;

  broadcast("incident.analyzing", { incident });

  try {
    const res = await fetch(`${AI_ANALYZER_URL}/analyze`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        incident_id: incident.id,
        fault_id: faultId,
        route,
        status_code: statusCode,
        error_message: message,
        trace_id: traceId,
        origin,
        active_faults: [...activeFaults.keys()],
        metrics: getMetrics(),
      }),
      signal: AbortSignal.timeout(45000),
    });

    if (!res.ok) {
      throw new Error(`AI analyzer HTTP ${res.status}`);
    }
    const ai = await res.json();
    incident.status = "awaiting_approval";
    incident.title = ai.title || incident.title;
    incident.severity = ai.severity || incident.severity;
    incident.reason = ai.reason || message;
    incident.solution_summary = ai.solution_summary || `Apply ${incident.action_label} to restore ${route}.`;
    incident.recommended_action = ai.recommended_action || incident.recommended_action;
    incident.action_label = ai.action_label || incident.action_label;
    incident.confidence = ai.confidence ?? 0.9;
    incident.ai_model = ai.model || "adaption";
  } catch (err) {
    // Graceful fallback if AI service is temporarily unreachable
    incident.status = "awaiting_approval";
    incident.reason = `${message} (AI live diagnosis fallback: ${err.message})`;
    incident.solution_summary = `Apply '${incident.action_label}' to clear ${faultId} and restore normal operation on ${route}.`;
    incident.confidence = 0.75;
    incident.ai_model = "fallback-rule";
  }

  broadcast("incident.alert", { incident });
  return incident;
}

function executeRemediation(actionId, faultId) {
  const cleared = [];
  if (faultId && activeFaults.has(faultId)) {
    activeFaults.delete(faultId);
    cleared.push(faultId);
  }
  const actionMap = {
    restart_db_pool: "DB_CONNECTION_LOST",
    enable_payment_fallback: "PAYMENT_TIMEOUT",
    reset_auth_provider: "AUTH_SERVICE_DOWN",
    flush_memory_cache: "MEMORY_LEAK",
    clear_rate_limiter: "RATE_LIMIT_BURST",
    rebuild_edge_cache: "CACHE_FAILURE",
    enable_waf_rule: "SECURITY_PROBE",
  };
  const mappedFault = actionMap[actionId];
  if (mappedFault && activeFaults.has(mappedFault)) {
    activeFaults.delete(mappedFault);
    cleared.push(mappedFault);
  }
  if (actionId === "flush_memory_cache" || cleared.includes("MEMORY_LEAK")) {
    memoryLeakBuffers = [];
  }
  return cleared;
}

// Middleware to instrument storefront API routes with OTLP traces, logs, and metrics
function recordRequest(route, statusCode, latencyMs, traceId, spanId, errorMessage = null, faultId = null) {
  metricsState.requests++;
  metricsState.totalLatency += latencyMs;
  if (statusCode >= 400) {
    metricsState.errors++;
  }

  const endNs = BigInt(Date.now()) * 1000000n;
  const startNs = endNs - BigInt(Math.max(1, latencyMs)) * 1000000n;
  otel.emitSpan({
    name: `HTTP ${route}`,
    traceId,
    spanId,
    startTimeNs: startNs.toString(),
    endTimeNs: endNs.toString(),
    statusCode: statusCode >= 500 ? 2 : 1,
    statusMessage: errorMessage || "",
    attributes: {
      "http.route": route,
      "http.status_code": statusCode,
      "latency_ms": latencyMs,
      ...(faultId ? { "fault.id": faultId } : {}),
    },
  });

  if (statusCode >= 400) {
    otel.emitLog({
      severityText: statusCode >= 500 ? "ERROR" : "WARN",
      severityNumber: statusCode >= 500 ? 17 : 13,
      body: `[${faultId || statusCode}] ${route} failed (${statusCode}): ${errorMessage}`,
      traceId,
      spanId,
      attributes: {
        "http.route": route,
        "http.status_code": statusCode,
        "code.filepath": "website/server.js",
        ...(faultId ? { "fault.id": faultId } : {}),
      },
    });
  }

  broadcast("request.completed", {
    route,
    statusCode,
    latencyMs,
    traceId,
    faultId,
    errorMessage,
    metrics: getMetrics(),
  });
}

function getActiveFaultForRoute(route) {
  expireFaults();
  for (const fault of activeFaults.values()) {
    if (fault.affectedRoutes.includes(route)) {
      return fault;
    }
  }
  return null;
}

// --- Storefront APIs ---

app.get("/api/health", (req, res) => {
  expireFaults();
  const critical = [...activeFaults.values()].some((f) => f.severity === "critical");
  const status = activeFaults.size ? (critical ? "unhealthy" : "degraded") : "healthy";
  res.status(critical ? 503 : 200).json({
    status,
    activeFaults: [...activeFaults.keys()],
    otel: otel.getOtelStatus(),
    metrics: getMetrics(),
    timestamp: new Date().toISOString(),
  });
});

app.get("/api/products", async (req, res) => {
  const started = Date.now();
  const traceId = otel.randomHex(16);
  const spanId = otel.randomHex(8);
  const fault = getActiveFaultForRoute("/api/products");

  if (fault) {
    if (fault.id === "CACHE_FAILURE") {
      await sleep(900 + Math.floor(Math.random() * 400));
      const latency = Date.now() - started;
      recordRequest("/api/products", 200, latency, traceId, spanId, fault.message, fault.id);
      triggerIncidentAnalysis({
        faultId: fault.id,
        route: "/api/products",
        statusCode: 200,
        message: fault.message,
        traceId,
        spanId,
      });
      return res.json({ products: PRODUCTS, warning: "Served via slow DB fallback (cache miss)" });
    }
    const latency = Date.now() - started + 35;
    recordRequest("/api/products", fault.httpStatus, latency, traceId, spanId, fault.message, fault.id);
    triggerIncidentAnalysis({
      faultId: fault.id,
      route: "/api/products",
      statusCode: fault.httpStatus,
      message: fault.message,
      traceId,
      spanId,
    });
    return res.status(fault.httpStatus).json({ error: fault.message, faultId: fault.id, traceId });
  }

  await sleep(18 + Math.floor(Math.random() * 25));
  const latency = Date.now() - started;
  recordRequest("/api/products", 200, latency, traceId, spanId);
  res.json({ products: PRODUCTS });
});

app.get("/api/search", async (req, res) => {
  const started = Date.now();
  const traceId = otel.randomHex(16);
  const spanId = otel.randomHex(8);
  const q = String(req.query.q || "").trim();

  const probe = detectSecurityProbe(q);
  if (probe) {
    const msg = `Blocked ${probe} in search query: "${q.slice(0, 80)}"`;
    const latency = Date.now() - started + 12;
    recordRequest("/api/search", 403, latency, traceId, spanId, msg, "SECURITY_PROBE");
    triggerIncidentAnalysis({
      faultId: "SECURITY_PROBE",
      route: "/api/search",
      statusCode: 403,
      message: msg,
      traceId,
      spanId,
      origin: "security",
    });
    return res.status(403).json({ error: "Security policy blocked suspicious query", traceId });
  }

  const fault = getActiveFaultForRoute("/api/search");
  if (fault) {
    if (fault.id === "CACHE_FAILURE") {
      await sleep(950 + Math.floor(Math.random() * 450));
    } else {
      const latency = Date.now() - started + 28;
      recordRequest("/api/search", fault.httpStatus, latency, traceId, spanId, fault.message, fault.id);
      triggerIncidentAnalysis({
        faultId: fault.id,
        route: "/api/search",
        statusCode: fault.httpStatus,
        message: fault.message,
        traceId,
        spanId,
      });
      return res.status(fault.httpStatus).json({ error: fault.message, faultId: fault.id, traceId });
    }
  }

  const filtered = q
    ? PRODUCTS.filter(
        (p) =>
          p.name.toLowerCase().includes(q.toLowerCase()) ||
          p.category.toLowerCase().includes(q.toLowerCase()) ||
          p.desc.toLowerCase().includes(q.toLowerCase())
      )
    : PRODUCTS;

  const latency = Date.now() - started + 15;
  recordRequest("/api/search", 200, latency, traceId, spanId);
  res.json({ query: q, products: filtered });
});

app.post("/api/checkout", async (req, res) => {
  const started = Date.now();
  const traceId = otel.randomHex(16);
  const spanId = otel.randomHex(8);
  const items = Array.isArray(req.body?.items) ? req.body.items : [];

  if (!items.length) {
    const latency = Date.now() - started + 10;
    recordRequest("/api/checkout", 400, latency, traceId, spanId, "Empty cart");
    return res.status(400).json({ error: "Cart is empty" });
  }

  const fault = getActiveFaultForRoute("/api/checkout");
  if (fault) {
    if (fault.id === "PAYMENT_TIMEOUT") {
      await sleep(1500);
    } else {
      await sleep(45);
    }
    const latency = Date.now() - started;
    recordRequest("/api/checkout", fault.httpStatus, latency, traceId, spanId, fault.message, fault.id);
    triggerIncidentAnalysis({
      faultId: fault.id,
      route: "/api/checkout",
      statusCode: fault.httpStatus,
      message: fault.message,
      traceId,
      spanId,
    });
    return res.status(fault.httpStatus).json({ error: fault.message, faultId: fault.id, traceId });
  }

  await sleep(40 + Math.floor(Math.random() * 40));
  const total = items.reduce((sum, item) => {
    const prod = PRODUCTS.find((p) => p.id === item.id);
    return sum + (prod ? prod.price * (Number(item.qty) || 1) : 0);
  }, 0);

  const order = {
    orderId: `ORD-${Date.now().toString().slice(-6)}`,
    total,
    itemCount: items.reduce((s, i) => s + (Number(i.qty) || 1), 0),
    createdAt: new Date().toISOString(),
  };
  orders.unshift(order);
  if (orders.length > 25) orders.length = 25;

  const latency = Date.now() - started;
  recordRequest("/api/checkout", 200, latency, traceId, spanId);
  res.json({ success: true, order, traceId });
});

app.post("/api/auth/login", async (req, res) => {
  const started = Date.now();
  const traceId = otel.randomHex(16);
  const spanId = otel.randomHex(8);
  const email = String(req.body?.email || "demo@novamart.io");

  const fault = getActiveFaultForRoute("/api/auth/login");
  if (fault) {
    const latency = Date.now() - started + 30;
    recordRequest("/api/auth/login", fault.httpStatus, latency, traceId, spanId, fault.message, fault.id);
    triggerIncidentAnalysis({
      faultId: fault.id,
      route: "/api/auth/login",
      statusCode: fault.httpStatus,
      message: fault.message,
      traceId,
      spanId,
    });
    return res.status(fault.httpStatus).json({ error: fault.message, faultId: fault.id, traceId });
  }

  await sleep(25);
  const latency = Date.now() - started;
  recordRequest("/api/auth/login", 200, latency, traceId, spanId);
  res.json({
    success: true,
    user: { email, name: email.split("@")[0], role: "customer" },
    token: `nv_${otel.randomHex(12)}`,
  });
});

// --- Simulation & Subspace Control APIs ---

app.get("/api/sim/state", (req, res) => {
  expireFaults();
  res.json({
    metrics: getMetrics(),
    otel: otel.getOtelStatus(),
    activeFaults: [...activeFaults.values()],
    catalog: FAULT_CATALOG,
    incidents: incidents.slice(0, 20),
    recentEvents: recentEvents.slice(0, 40),
    recentOrders: orders.slice(0, 10),
  });
});

app.post("/api/sim/inject", (req, res) => {
  const fault = FAULT_CATALOG.find((f) => f.id === req.body?.faultId);
  if (!fault) {
    return res.status(400).json({ error: "Unknown faultId", valid: FAULT_CATALOG.map((f) => f.id) });
  }
  const durationSeconds = Math.max(0, Math.min(Number(req.body?.durationSeconds ?? 120), 600));
  const expiresAt = durationSeconds > 0 ? Date.now() + durationSeconds * 1000 : null;
  const entry = {
    ...fault,
    activatedAt: new Date().toISOString(),
    expiresAt,
  };
  activeFaults.set(fault.id, entry);

  if (fault.id === "MEMORY_LEAK") {
    // Allocate a controlled 16MB buffer to visibly raise RSS/Heap in telemetry
    memoryLeakBuffers.push(Buffer.alloc(16 * 1024 * 1024, 0x41));
  }

  const traceId = otel.randomHex(16);
  const spanId = otel.randomHex(8);
  const primaryRoute = fault.affectedRoutes[0] || "/api/health";
  recordRequest(primaryRoute, fault.httpStatus, 48, traceId, spanId, fault.message, fault.id);
  broadcast("fault.injected", { fault: entry });

  // Immediately trigger AI diagnosis
  triggerIncidentAnalysis({
    faultId: fault.id,
    route: primaryRoute,
    statusCode: fault.httpStatus,
    message: fault.message,
    traceId,
    spanId,
    origin: "simulation",
  });

  res.json({ success: true, fault: entry, metrics: getMetrics() });
});

app.post("/api/sim/clear", (req, res) => {
  const id = req.body?.faultId;
  if (id) {
    activeFaults.delete(id);
    if (id === "MEMORY_LEAK") memoryLeakBuffers = [];
    broadcast("fault.cleared", { faultId: id });
  } else {
    activeFaults.clear();
    memoryLeakBuffers = [];
    broadcast("fault.cleared", { faultId: "ALL" });
  }
  res.json({ success: true, metrics: getMetrics() });
});

app.post("/api/sim/traffic", (req, res) => {
  const enabled = Boolean(req.body?.enabled);
  trafficEnabled = enabled;
  if (trafficTimer) {
    clearInterval(trafficTimer);
    trafficTimer = null;
  }
  if (enabled) {
    trafficTimer = setInterval(async () => {
      const pick = Math.random();
      try {
        if (pick < 0.5) {
          await fetch(`http://127.0.0.1:${PORT}/api/products`);
        } else if (pick < 0.85) {
          await fetch(`http://127.0.0.1:${PORT}/api/search?q=nova`);
        } else {
          await fetch(`http://127.0.0.1:${PORT}/api/checkout`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ items: [{ id: "nv-book-16", qty: 1 }] }),
          });
        }
      } catch {
        // Ignore background traffic errors
      }
    }, 3000);
  }
  broadcast("traffic.toggled", { enabled });
  res.json({ success: true, trafficEnabled });
});

// --- AI Incident & Human Approval APIs ---

app.get("/api/incidents", (req, res) => {
  res.json({ incidents });
});

app.post("/api/incidents/:id/approve", (req, res) => {
  const incident = incidents.find((i) => i.id === req.params.id);
  if (!incident) {
    return res.status(404).json({ error: "Incident not found" });
  }

  const clearedFaults = executeRemediation(incident.recommended_action, incident.faultId);
  incident.status = "resolved";
  incident.resolvedAt = new Date().toISOString();
  incident.resolutionNote = `Approved by human operator. Executed '${incident.action_label}'. Cleared: ${clearedFaults.join(", ") || "none"}.`;

  otel.emitLog({
    severityText: "INFO",
    severityNumber: 9,
    body: `[HUMAN_APPROVED] Incident ${incident.id} resolved via ${incident.recommended_action}`,
    traceId: incident.traceId,
    attributes: {
      "incident.id": incident.id,
      "remediation.action": incident.recommended_action,
      "fault.id": incident.faultId,
    },
  });

  broadcast("incident.resolved", { incident, metrics: getMetrics() });
  res.json({ success: true, incident, clearedFaults, metrics: getMetrics() });
});

app.post("/api/incidents/:id/reject", (req, res) => {
  const incident = incidents.find((i) => i.id === req.params.id);
  if (!incident) {
    return res.status(404).json({ error: "Incident not found" });
  }
  incident.status = "dismissed";
  incident.resolvedAt = new Date().toISOString();
  incident.resolutionNote = "Dismissed by human operator.";
  broadcast("incident.dismissed", { incident });
  res.json({ success: true, incident });
});

// Subspace route on the same localhost
app.get("/monitor", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "monitor.html"));
});

wss.on("connection", (ws) => {
  ws.send(
    JSON.stringify({
      type: "connection.ready",
      timestamp: new Date().toISOString(),
      metrics: getMetrics(),
    })
  );
});

setInterval(() => {
  expireFaults();
  broadcast("metrics.snapshot", { metrics: getMetrics(), otel: otel.getOtelStatus() });
}, 2500);

setInterval(() => {
  otel.emitMetrics(getMetrics());
}, 5000);

server.listen(PORT, () => {
  console.log(`NovaMart + Real-Time Monitor running on http://localhost:${PORT} (subspace: http://localhost:${PORT}/monitor)`);
});
