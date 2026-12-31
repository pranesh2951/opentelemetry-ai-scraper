let products = [];
let cart = [];
let selectedCategory = "All";

const productsGrid = document.getElementById("productsGrid");
const categoriesEl = document.getElementById("categories");
const storeBanner = document.getElementById("storeBanner");
const cartCountEl = document.getElementById("cartCount");
const cartDrawer = document.getElementById("cartDrawer");
const cartItemsEl = document.getElementById("cartItems");
const cartTotalEl = document.getElementById("cartTotal");
const checkoutMsg = document.getElementById("checkoutMsg");

const subspaceDrawer = document.getElementById("subspaceDrawer");
const subspaceBtn = document.getElementById("subspaceBtn");
const healthDot = document.getElementById("healthDot");
const subspaceLabel = document.getElementById("subspaceLabel");

function showBanner(text, type = "error") {
  storeBanner.className = `banner ${type}`;
  storeBanner.innerHTML = `<span>${text}</span><a href="/monitor" class="btn small">Inspect in Monitor →</a>`;
  storeBanner.style.display = "flex";
}

function hideBanner() {
  storeBanner.style.display = "none";
}

function renderCategories() {
  const cats = ["All", ...new Set(products.map((p) => p.category))];
  categoriesEl.innerHTML = cats
    .map((c) => `<button class="chip ${c === selectedCategory ? "active" : ""}" data-cat="${c}">${c}</button>`)
    .join("");
  categoriesEl.querySelectorAll(".chip").forEach((btn) => {
    btn.onclick = () => {
      selectedCategory = btn.dataset.cat;
      renderCategories();
      renderProducts(products);
    };
  });
}

function renderProducts(list) {
  const filtered = selectedCategory === "All" ? list : list.filter((p) => p.category === selectedCategory);
  if (!filtered.length) {
    productsGrid.innerHTML = `<div class="panel">No products matched your query.</div>`;
    return;
  }
  productsGrid.innerHTML = filtered
    .map(
      (p) => `
    <article class="card">
      <div>
        <span class="badge">${p.badge} · ${p.category}</span>
        <h3 style="margin-top:10px;">${p.name}</h3>
        <p style="margin-top:6px;">${p.desc}</p>
      </div>
      <div class="card-foot">
        <span class="price">$${p.price}</span>
        <button class="btn primary small" data-add="${p.id}">Add to Cart</button>
      </div>
    </article>`
    )
    .join("");

  productsGrid.querySelectorAll("[data-add]").forEach((btn) => {
    btn.onclick = () => addToCart(btn.dataset.add);
  });
}

function addToCart(id) {
  const existing = cart.find((c) => c.id === id);
  if (existing) existing.qty++;
  else cart.push({ id, qty: 1 });
  updateCartUI();
}

function updateCartUI() {
  const count = cart.reduce((s, c) => s + c.qty, 0);
  cartCountEl.textContent = count;

  let total = 0;
  cartItemsEl.innerHTML = cart.length
    ? cart
        .map((c) => {
          const p = products.find((x) => x.id === c.id) || { name: c.id, price: 0 };
          total += p.price * c.qty;
          return `<div class="banner" style="margin-bottom:8px;">
            <div><strong>${p.name}</strong><br><small style="color:var(--muted);">Qty: ${c.qty} × $${p.price}</small></div>
            <button class="btn small danger" data-rem="${c.id}">Remove</button>
          </div>`;
        })
        .join("")
    : `<p style="color:var(--muted);">Your cart is empty.</p>`;

  cartTotalEl.textContent = `$${total}`;
  cartItemsEl.querySelectorAll("[data-rem]").forEach((btn) => {
    btn.onclick = () => {
      cart = cart.filter((c) => c.id !== btn.dataset.rem);
      updateCartUI();
    };
  });
}

async function loadProducts() {
  try {
    const res = await fetch("/api/products");
    const data = await res.json();
    if (!res.ok) {
      showBanner(`Storefront error (${res.status}): ${data.error} [trace: ${data.traceId || "-"}]`, "error");
      return;
    }
    hideBanner();
    products = data.products || [];
    if (data.warning) showBanner(data.warning, "error");
    renderCategories();
    renderProducts(products);
  } catch (err) {
    showBanner(`Failed to reach NovaMart API: ${err.message}`, "error");
  }
}

document.getElementById("searchForm").onsubmit = async (e) => {
  e.preventDefault();
  const q = document.getElementById("searchInput").value;
  const res = await fetch(`/api/search?q=${encodeURIComponent(q)}`);
  const data = await res.json();
  if (!res.ok) {
    showBanner(`Search blocked/failed (${res.status}): ${data.error}`, "error");
    return;
  }
  hideBanner();
  renderProducts(data.products || []);
};

document.getElementById("loginBtn").onclick = async () => {
  const res = await fetch("/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "alex@novamart.io" }),
  });
  const data = await res.json();
  if (!res.ok) {
    showBanner(`Login failed (${res.status}): ${data.error}`, "error");
  } else {
    document.getElementById("loginBtn").textContent = `Signed in: ${data.user.name}`;
    showBanner(`Welcome back, ${data.user.name}!`, "success");
  }
};

document.getElementById("cartBtn").onclick = () => {
  checkoutMsg.textContent = "";
  cartDrawer.classList.add("open");
};
document.getElementById("closeCart").onclick = () => cartDrawer.classList.remove("open");

document.getElementById("checkoutBtn").onclick = async () => {
  checkoutMsg.textContent = "Processing order...";
  const res = await fetch("/api/checkout", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ items: cart }),
  });
  const data = await res.json();
  if (!res.ok) {
    checkoutMsg.innerHTML = `<span style="color:#fca5a5;">Checkout failed (${res.status}): ${data.error}</span>`;
    showBanner(`Checkout error (${res.status}): ${data.error}`, "error");
  } else {
    cart = [];
    updateCartUI();
    checkoutMsg.innerHTML = `<span style="color:#6ee7b7;">Order ${data.order.orderId} confirmed ($${data.order.total})!</span>`;
  }
};

// Embedded Live Monitor Subspace Drawer
subspaceBtn.onclick = () => {
  subspaceDrawer.classList.add("open");
  refreshSubspaceDrawer();
};
document.getElementById("closeSubspace").onclick = () => subspaceDrawer.classList.remove("open");

document.getElementById("drawerClearFaults").onclick = async () => {
  await fetch("/api/sim/clear", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
  refreshSubspaceDrawer();
  loadProducts();
};

async function refreshSubspaceDrawer() {
  const res = await fetch("/api/sim/state");
  const state = await res.json();
  const m = state.metrics;

  const hasOpen = m.openIncidents > 0 || m.activeFaults > 0;
  healthDot.className = `dot ${hasOpen ? "red" : ""}`;
  subspaceBtn.className = `btn subspace-pill ${hasOpen ? "alert" : ""}`;
  subspaceLabel.textContent = hasOpen ? `Alert (${m.openIncidents || m.activeFaults})` : "Live Monitor";

  document.getElementById("drawerMetrics").innerHTML = `
    <div class="kpi"><small>Requests</small><b>${m.requests}</b></div>
    <div class="kpi"><small>Error Rate</small><b>${m.errorRatePercent}%</b></div>
    <div class="kpi"><small>Latency</small><b>${m.averageLatencyMs} ms</b></div>
  `;

  const incEl = document.getElementById("drawerIncidents");
  const open = (state.incidents || []).filter((i) => i.status !== "dismissed").slice(0, 4);
  incEl.innerHTML = open.length
    ? open
        .map(
          (i) => `
      <div class="incident-card ${i.status === "resolved" ? "resolved" : i.severity}">
        <div class="incident-meta">
          <span class="tag ${i.status === "resolved" ? "resolved" : i.severity}">${i.status === "analyzing" ? "AI Analyzing" : i.status}</span>
          <strong>${i.title}</strong>
          <small style="color:var(--muted);">${i.route}</small>
        </div>
        <div class="incident-section"><strong>Reason:</strong> ${i.reason}</div>
        ${i.solution_summary ? `<div class="incident-section"><strong>Solution:</strong> ${i.solution_summary}</div>` : ""}
        ${
          i.status === "awaiting_approval"
            ? `<div class="incident-actions">
                <button class="btn success small" data-approve="${i.id}">Approve & Fix</button>
                <button class="btn small" data-reject="${i.id}">Dismiss</button>
              </div>`
            : ""
        }
      </div>`
        )
        .join("")
    : `<p style="color:var(--muted);font-size:13px;">No active incidents. Site is healthy.</p>`;

  incEl.querySelectorAll("[data-approve]").forEach((b) => {
    b.onclick = async () => {
      await fetch(`/api/incidents/${b.dataset.approve}/approve`, { method: "POST" });
      refreshSubspaceDrawer();
      loadProducts();
    };
  });
  incEl.querySelectorAll("[data-reject]").forEach((b) => {
    b.onclick = async () => {
      await fetch(`/api/incidents/${b.dataset.reject}/reject`, { method: "POST" });
      refreshSubspaceDrawer();
    };
  });

  const activeIds = new Set((state.activeFaults || []).map((f) => f.id));
  document.getElementById("drawerFaults").innerHTML = (state.catalog || [])
    .map(
      (f) => `<button class="fault-btn ${activeIds.has(f.id) ? "active" : ""}" data-fault="${f.id}">
        <b>${f.name}</b>
        <small>${f.affectedRoutes.join(", ")}</small>
      </button>`
    )
    .join("");
  document.querySelectorAll("#drawerFaults [data-fault]").forEach((b) => {
    b.onclick = async () => {
      await fetch("/api/sim/inject", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ faultId: b.dataset.fault, durationSeconds: 120 }),
      });
      refreshSubspaceDrawer();
    };
  });
}

// Live WebSocket updates for immediate AI alert badge & drawer refresh
const wsProto = location.protocol === "https:" ? "wss" : "ws";
const ws = new WebSocket(`${wsProto}://${location.host}/ws`);
ws.onmessage = (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.type.startsWith("incident.") || msg.type.startsWith("fault.")) {
    refreshSubspaceDrawer();
  }
  if (msg.metrics) {
    const hasOpen = msg.metrics.openIncidents > 0 || msg.metrics.activeFaults > 0;
    healthDot.className = `dot ${hasOpen ? "red" : ""}`;
    subspaceBtn.className = `btn subspace-pill ${hasOpen ? "alert" : ""}`;
    subspaceLabel.textContent = hasOpen ? `Alert (${msg.metrics.openIncidents || msg.metrics.activeFaults})` : "Live Monitor";
  }
};

loadProducts();
refreshSubspaceDrawer();
