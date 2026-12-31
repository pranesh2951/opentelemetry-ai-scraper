const incidentsList = document.getElementById("incidentsList");
const faultGrid = document.getElementById("faultGrid");
const liveFeed = document.getElementById("liveFeed");
const trafficToggle = document.getElementById("trafficToggle");
const otelBadge = document.getElementById("otelBadge");

let currentTraffic = false;

function updateKPIs(m, otel) {
  if (m) {
    const statusText = m.activeFaults > 0 ? "DEGRADED" : "HEALTHY";
    document.getElementById("kpiStatus").textContent = statusText;
    document.getElementById("kpiStatus").style.color = m.activeFaults > 0 ? "#fca5a5" : "#6ee7b7";
    document.getElementById("kpiReqs").textContent = m.requests;
    document.getElementById("kpiErr").textContent = `${m.errorRatePercent}%`;
    document.getElementById("kpiLat").textContent = `${m.averageLatencyMs} ms`;
    document.getElementById("kpiMem").textContent = `${m.memoryRssMb} / ${m.memoryHeapMb} MB`;
    document.getElementById("kpiIncidents").textContent = m.openIncidents;
    currentTraffic = Boolean(m.trafficEnabled);
    trafficToggle.textContent = currentTraffic ? "Stop Synthetic Traffic" : "Start Synthetic Traffic";
  }
  if (otel) {
    otelBadge.innerHTML = `<span class="dot ${otel.connected ? "" : "amber"}"></span> OTel ${otel.connected ? "Connected" : "Standby"}`;
  }
}

function renderIncidents(list) {
  if (!list || !list.length) {
    incidentsList.innerHTML = `<p style="color:var(--muted);font-size:13px;">No incidents detected yet. Inject a fault or trigger an error on the storefront.</p>`;
    return;
  }
  incidentsList.innerHTML = list
    .map((inc) => {
      const cardClass = inc.status === "resolved" || inc.status === "dismissed" ? "resolved" : inc.severity;
      const badgeClass = inc.status === "resolved" ? "resolved" : inc.status === "analyzing" ? "analyzing" : inc.severity;
      return `
      <article class="incident-card ${cardClass}">
        <div class="incident-meta">
          <span class="tag ${badgeClass}">${inc.status.replace("_", " ")}</span>
          <span class="tag">${inc.severity}</span>
          <strong>${inc.title}</strong>
          <small style="color:var(--muted);">${inc.route} · HTTP ${inc.statusCode}</small>
        </div>
        <div class="incident-section"><strong>Problem Alert:</strong> ${inc.faultId} detected at ${new Date(inc.createdAt).toLocaleTimeString()} (Trace: <code>${inc.traceId || "n/a"}</code>)</div>
        <div class="incident-section"><strong>Reason:</strong> ${inc.reason}</div>
        ${inc.solution_summary ? `<div class="incident-section"><strong>Proposed Solution:</strong> ${inc.solution_summary}</div>` : ""}
        ${inc.resolutionNote ? `<div class="incident-section" style="color:#6ee7b7;"><strong>Resolution:</strong> ${inc.resolutionNote}</div>` : ""}
        ${
          inc.status === "awaiting_approval"
            ? `<div class="incident-actions">
                <button class="btn success small" data-approve="${inc.id}">✓ Approve & Execute (${inc.action_label})</button>
                <button class="btn small" data-reject="${inc.id}">Dismiss</button>
              </div>`
            : ""
        }
      </article>`;
    })
    .join("");

  incidentsList.querySelectorAll("[data-approve]").forEach((b) => {
    b.onclick = async () => {
      b.disabled = true;
      b.textContent = "Applying fix…";
      await fetch(`/api/incidents/${b.dataset.approve}/approve`, { method: "POST" });
      loadState();
    };
  });
  incidentsList.querySelectorAll("[data-reject]").forEach((b) => {
    b.onclick = async () => {
      await fetch(`/api/incidents/${b.dataset.reject}/reject`, { method: "POST" });
      loadState();
    };
  });
}

function renderFaults(catalog, activeFaults) {
  const activeSet = new Set((activeFaults || []).map((f) => f.id));
  faultGrid.innerHTML = (catalog || [])
    .map(
      (f) => `<button class="fault-btn ${activeSet.has(f.id) ? "active" : ""}" data-fault="${f.id}">
        <b>${f.name}</b>
        <small>${f.severity.toUpperCase()} · ${f.affectedRoutes.join(", ")}</small>
      </button>`
    )
    .join("");

  faultGrid.querySelectorAll("[data-fault]").forEach((b) => {
    b.onclick = async () => {
      await fetch("/api/sim/inject", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ faultId: b.dataset.fault, durationSeconds: 120 }),
      });
      loadState();
    };
  });
}

function appendFeed(text, isErr = false) {
  const div = document.createElement("div");
  div.className = `feed-item ${isErr ? "err" : ""}`;
  div.textContent = `[${new Date().toLocaleTimeString()}] ${text}`;
  liveFeed.prepend(div);
  while (liveFeed.children.length > 60) {
    liveFeed.removeChild(liveFeed.lastChild);
  }
}

async function loadState() {
  const res = await fetch("/api/sim/state");
  const data = await res.json();
  updateKPIs(data.metrics, data.otel);
  renderIncidents(data.incidents);
  renderFaults(data.catalog, data.activeFaults);
}

document.getElementById("clearAllFaults").onclick = async () => {
  await fetch("/api/sim/clear", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
  loadState();
};

document.getElementById("clearFeed").onclick = () => {
  liveFeed.innerHTML = "";
};

trafficToggle.onclick = async () => {
  await fetch("/api/sim/traffic", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ enabled: !currentTraffic }),
  });
  loadState();
};

const wsProto = location.protocol === "https:" ? "wss" : "ws";
const ws = new WebSocket(`${wsProto}://${location.host}/ws`);
ws.onmessage = (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.metrics || msg.otel) {
    updateKPIs(msg.metrics, msg.otel);
  }
  if (msg.type === "request.completed") {
    const isErr = msg.statusCode >= 400;
    appendFeed(`${msg.route} → HTTP ${msg.statusCode} (${msg.latencyMs}ms) ${msg.faultId ? `[${msg.faultId}]` : ""}`, isErr);
  } else if (msg.type.startsWith("incident.") || msg.type.startsWith("fault.")) {
    appendFeed(`${msg.type.toUpperCase()} ${msg.incident?.faultId || msg.fault?.id || msg.faultId || ""}`, msg.type.includes("alert") || msg.type.includes("injected"));
    loadState();
  }
};

loadState();
