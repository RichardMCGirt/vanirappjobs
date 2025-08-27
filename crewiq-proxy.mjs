// crewiq-proxy.mjs
// Tiny local proxy that forwards CrewIQ private endpoints to a local API.
// Works with Bearer JWT or Cookie auth, plus optional Abp.TenantId.
// Node 18+ required (global fetch). Only dependency: "express".

import express from "express";

// ======= CONFIG =======
const CREWIQ_BASE = "https://admin.crewiq.us";                // remote host
const PORT        = process.env.PORT || 3100;                 // local port

// ---- AUTH ----
// Option A: env vars (recommended)
const ENV_BEARER = process.env.CREWIQ_BEARER || "";           // your JWT if set via env
const ENV_COOKIE = process.env.CREWIQ_COOKIE || "";           // cookie auth (rarely needed for your endpoints)
const TENANT     = process.env.CREWIQ_TENANT || "1";          // tenant header if your app uses it

// Option B: hard-code your JWT here for quick testing (leave empty to use env)
const HARDCODED_BEARER = ""; // e.g. 'eyJhbGciOi...<your full jwt>...'

// Final auth selection
const BEARER = ENV_BEARER || HARDCODED_BEARER;
const COOKIE = ENV_COOKIE || "";

// Require at least one auth mechanism
if (!BEARER && !COOKIE) {
  console.error("ERROR: Set CREWIQ_BEARER (preferred) or CREWIQ_COOKIE, or fill HARDCODED_BEARER.");
  process.exit(1);
}

const app = express();
app.use(express.json({ limit: "5mb" }));

// ---- Minimal CORS (handy if you call from a browser during dev) ----
app.use((req, res, next) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,PUT,PATCH,DELETE,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type,Authorization,Abp.TenantId,X-Requested-With");
  if (req.method === "OPTIONS") return res.status(204).end();
  next();
});

// ---- Helpers ----
function buildHeaders(extra = {}) {
  const headers = {
    "Accept": "application/json, text/plain, */*",
    "X-Requested-With": "XMLHttpRequest",
    ...extra,
  };
  if (BEARER) headers["Authorization"] = `Bearer ${BEARER}`;
  if (COOKIE) headers["Cookie"] = COOKIE;
  if (TENANT) headers["Abp.TenantId"] = TENANT;
  return headers;
}

async function forward(method, remotePath, req, res) {
  if (!remotePath.startsWith("/api/services/app/")) {
    return res.status(400).json({ error: "Path not allowed (must be under /api/services/app/)" });
  }

  const url = new URL(CREWIQ_BASE + remotePath);

  // pass query params
  for (const [k, v] of Object.entries(req.query)) {
    if (Array.isArray(v)) v.forEach(val => url.searchParams.append(k, String(val)));
    else url.searchParams.set(k, String(v));
  }

  const options = { method, headers: buildHeaders() };

  // pass body for non-GET
  if (method !== "GET" && req.body && Object.keys(req.body).length > 0) {
    options.headers["Content-Type"] = "application/json";
    options.body = JSON.stringify(req.body);
  }

  try {
    const r = await fetch(url, options);
    const text = await r.text();
    res.status(r.status);
    try { return res.json(JSON.parse(text)); }
    catch { return res.send(text); }
  } catch (e) {
    return res.status(502).json({ error: String(e) });
  }
}

// ---- Friendly routes ----
app.get("/health", (_req, res) => {
  res.json({
    ok: true,
    remote: CREWIQ_BASE,
    auth: BEARER ? "bearer" : (COOKIE ? "cookie" : "none"),
    tenant: TENANT || null,
  });
});

// Example pretty route -> Store/GetAll
app.get("/api/store/getAll", (req, res) =>
  forward("GET", "/api/services/app/Store/GetAll", req, res)
);

// ---- Generic whitelisted proxy (Express 5 compatible via REGEX) ----
// Use: GET  /proxy/services/app/Store/GetAll
//      POST /proxy/services/app/Job/Create
app.all(/^\/proxy\/services\/app\/(.+)$/, (req, res) => {
  const rest = req.params[0];              // the part after /proxy/services/app/
  return forward(req.method, "/api/services/app/" + rest, req, res);
});

// ---- Start server ----
app.listen(PORT, () => {
  console.log(`CrewIQ proxy listening on http://localhost:${PORT}`);
  console.log(`Health:  curl http://localhost:${PORT}/health`);
  console.log(`Stores:  curl http://localhost:${PORT}/api/store/getAll`);
  console.log(`Generic: curl "http://localhost:${PORT}/proxy/services/app/Store/GetAll"`);
});
