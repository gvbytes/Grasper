// src/lib/registry.ts
var TIMEOUT_MS = 6e3;
var METADATA_TIMEOUT_MS = 3e3;
var APP_TIMEOUT_MS = 1500;
var NEW_PACKAGE_DAYS = 30;
var FEW_RELEASES = 2;
var LOW_WEEKLY_DOWNLOADS = 1e3;
var appMode = false;
function computeSignals(meta) {
  const signals = [];
  if (meta.ageDays !== void 0 && meta.ageDays < NEW_PACKAGE_DAYS) {
    signals.push(`very new (${meta.ageDays} days old)`);
  }
  if (meta.releaseCount !== void 0 && meta.releaseCount <= FEW_RELEASES) {
    signals.push(`very few releases (${meta.releaseCount})`);
  }
  if (meta.weeklyDownloads !== void 0 && meta.weeklyDownloads < LOW_WEEKLY_DOWNLOADS) {
    signals.push(`low downloads (${meta.weeklyDownloads} per week)`);
  }
  if (meta.hasInstallScript === true) {
    signals.push("install scripts (preinstall/postinstall)");
  }
  if (meta.hasLinks === false) {
    signals.push("no homepage or repository");
  }
  if (meta.suggestion) {
    signals.push(`near-typo of "${meta.suggestion}"`);
  }
  return signals;
}
function riskAction(signals) {
  if (signals.length >= 2) return "block";
  if (signals.length === 1) return "warn";
  return "allow";
}
var POPULAR_PYPI = [
  "flask",
  "django",
  "fastapi",
  "requests",
  "numpy",
  "pandas",
  "scipy",
  "sqlalchemy",
  "celery",
  "pytest",
  "click",
  "boto3",
  "pillow",
  "matplotlib",
  "scikit-learn",
  "torch",
  "transformers",
  "openai",
  "anthropic",
  "pydantic",
  "uvicorn",
  "gunicorn",
  "aiohttp",
  "httpx",
  "redis",
  "pymongo",
  "psycopg2",
  "cryptography",
  "beautifulsoup4",
  "lxml",
  "jinja2",
  "werkzeug",
  "tqdm",
  "rich",
  "typer",
  "starlette"
];
var POPULAR_NPM = [
  "react",
  "react-dom",
  "vue",
  "angular",
  "svelte",
  "next",
  "express",
  "fastify",
  "lodash",
  "axios",
  "moment",
  "dayjs",
  "chalk",
  "commander",
  "typescript",
  "webpack",
  "vite",
  "eslint",
  "prettier",
  "jest",
  "vitest",
  "mocha",
  "zod",
  "yup",
  "prisma",
  "mongoose",
  "pg",
  "mysql2",
  "redis",
  "socket.io",
  "tailwindcss",
  "postcss",
  "dotenv",
  "cors",
  "helmet",
  "jsonwebtoken",
  "bcrypt"
];
function editDistance(a, b) {
  const rows = a.length + 1;
  const cols = b.length + 1;
  const grid = Array.from({ length: rows }, (_, i) => [i, ...Array(cols - 1).fill(0)]);
  for (let j = 0; j < cols; j++) grid[0][j] = j;
  for (let i = 1; i < rows; i++) {
    for (let j = 1; j < cols; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      grid[i][j] = Math.min(grid[i - 1][j] + 1, grid[i][j - 1] + 1, grid[i - 1][j - 1] + cost);
    }
  }
  return grid[a.length][b.length];
}
function findSuggestion(name, popular) {
  let best;
  let bestDistance = Infinity;
  for (const candidate of popular) {
    if (candidate === name) return void 0;
    const distance = editDistance(name, candidate);
    const allowed = candidate.length >= 5 ? 2 : 1;
    if (distance <= allowed && distance < bestDistance) {
      best = candidate;
      bestDistance = distance;
    }
  }
  return best;
}
async function fetchOnce(url, timeoutMs, abbreviated = false) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const headers = abbreviated ? { accept: "application/vnd.npm.install-v1+json" } : void 0;
    const response = await fetch(url, { signal: controller.signal, headers });
    if (response.status === 404) return { ok: false, status: 404 };
    if (!response.ok) return { ok: false, status: response.status };
    return { ok: true, status: response.status, body: await response.json() };
  } finally {
    clearTimeout(timer);
  }
}
async function fetchJson(url, abbreviated = false, timeoutMs) {
  const effective = appMode ? APP_TIMEOUT_MS : timeoutMs ?? TIMEOUT_MS;
  try {
    return await fetchOnce(url, effective, abbreviated);
  } catch (error) {
    if (appMode) throw error;
    const aborted = error instanceof Error && error.name === "AbortError";
    if (!aborted) throw error;
    return fetchOnce(url, effective, abbreviated);
  }
}
async function fetchStatus(url, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { signal: controller.signal });
    return response.status;
  } finally {
    clearTimeout(timer);
  }
}
async function appExists(url, suggestion) {
  try {
    const status = await fetchStatus(url, APP_TIMEOUT_MS);
    if (status === 404) return { status: "missing", suggestion, signals: [] };
    if (status >= 200 && status < 300) return { status: "exists", suggestion, signals: [] };
    return { status: "unknown", suggestion, signals: [] };
  } catch {
    return { status: "unknown", suggestion, signals: [] };
  }
}
function daysSince(isoDate) {
  const ms = Date.now() - new Date(isoDate).getTime();
  return Math.floor(ms / 864e5);
}
async function pypiWeeklyDownloads(name) {
  try {
    const result = await fetchJson(`https://pypistats.org/api/packages/${encodeURIComponent(name)}/recent`);
    if (!result.ok) return void 0;
    const body = result.body;
    const week = body.data?.last_week;
    return typeof week === "number" ? week : void 0;
  } catch {
    return void 0;
  }
}
async function npmWeeklyDownloads(encoded) {
  try {
    const result = await fetchJson(`https://api.npmjs.org/downloads/point/last-week/${encoded}`);
    if (!result.ok) return void 0;
    const body = result.body;
    return typeof body.downloads === "number" ? body.downloads : void 0;
  } catch {
    return void 0;
  }
}
async function checkPypi(name) {
  const suggestion = findSuggestion(name, POPULAR_PYPI);
  if (appMode) {
    return appExists(`https://pypi.org/pypi/${encodeURIComponent(name)}/json`, suggestion);
  }
  try {
    const downloadsPromise = pypiWeeklyDownloads(name);
    const result = await fetchJson(`https://pypi.org/pypi/${encodeURIComponent(name)}/json`);
    if (result.status === 404) return { status: "missing", suggestion, signals: [] };
    if (!result.ok) return { status: "unknown", suggestion, signals: [] };
    const body = result.body;
    const releases = body.releases ?? {};
    const releaseCount = Object.keys(releases).length;
    let oldest;
    for (const files of Object.values(releases)) {
      for (const file of files) {
        if (!file.upload_time) continue;
        const time = new Date(file.upload_time).getTime();
        if (oldest === void 0 || time < oldest) oldest = time;
      }
    }
    const ageDays = oldest === void 0 ? void 0 : Math.floor((Date.now() - oldest) / 864e5);
    const info = body.info ?? {};
    const hasLinks = Boolean(
      info.home_page || info.project_url || info.project_urls && Object.keys(info.project_urls).length > 0
    );
    const weeklyDownloads = await downloadsPromise;
    const meta = { ageDays, releaseCount, weeklyDownloads, hasLinks, suggestion };
    return { status: "exists", ...meta, signals: computeSignals(meta) };
  } catch {
    return { status: "unknown", suggestion, signals: [] };
  }
}
async function checkNpm(name) {
  const suggestion = findSuggestion(name, POPULAR_NPM);
  if (appMode) {
    const encoded = name.startsWith("@") ? name.replace("/", "%2F") : name;
    return appExists(`https://registry.npmjs.org/${encoded}/latest`, suggestion);
  }
  try {
    const encoded = name.startsWith("@") ? name.replace("/", "%2F") : name;
    const latest = await fetchJson(`https://registry.npmjs.org/${encoded}/latest`);
    if (latest.status === 404) return { status: "missing", suggestion, signals: [] };
    if (!latest.ok) return { status: "unknown", suggestion, signals: [] };
    const manifest = latest.body ?? {};
    const hasInstallScript = Boolean(
      manifest.scripts && (manifest.scripts.preinstall || manifest.scripts.postinstall)
    );
    const hasLinks = Boolean(manifest.homepage || manifest.repository);
    let ageDays;
    let releaseCount;
    const downloadsPromise = npmWeeklyDownloads(encoded);
    try {
      const full = await fetchJson(`https://registry.npmjs.org/${encoded}`, true, METADATA_TIMEOUT_MS);
      if (full.ok) {
        const body = full.body;
        const time = body.time ?? {};
        const created = time.created;
        ageDays = created ? daysSince(created) : void 0;
        releaseCount = body.versions ? Object.keys(body.versions).length : Math.max(0, Object.keys(time).length - 2);
      }
    } catch {
    }
    const weeklyDownloads = await downloadsPromise;
    const meta = { ageDays, releaseCount, weeklyDownloads, hasInstallScript, hasLinks, suggestion };
    return { status: "exists", ...meta, signals: computeSignals(meta) };
  } catch {
    return { status: "unknown", suggestion, signals: [] };
  }
}
var cache = /* @__PURE__ */ new Map();
async function checkPackage(registry, name) {
  const key = `${registry}:${name}`;
  const cached = cache.get(key);
  if (cached) return cached;
  const check = registry === "pypi" ? await checkPypi(name) : await checkNpm(name);
  cache.set(key, check);
  return check;
}

// src/lib/store.ts
import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
var projectRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
var dataDir = process.env.GRASPER_DATA_DIR ?? join(homedir(), ".grasper", "data");
var snapshotDir = join(dirname(dataDir), "data-snapshot");
var demoAppDir = process.env.GRASPER_APP_DIR ?? join(projectRoot, "demo-app");
var eventsPath = join(dataDir, "events.jsonl");
async function appendEvent(event) {
  try {
    await mkdir(dataDir, { recursive: true });
    await appendFile(eventsPath, JSON.stringify(event) + "\n", "utf8");
  } catch (error) {
    console.error("[store] appendEvent failed:", error);
  }
}

// src/adapters/shared/guard-state-store.ts
import { mkdir as mkdir2, readFile as readFile2, rename, writeFile as writeFile2 } from "node:fs/promises";
import { join as join2 } from "node:path";
var STATE_FILE = join2(dataDir, "guard-state.json");
var MAX_DECISIONS = 200;
async function readPersistedState() {
  try {
    const raw = await readFile2(STATE_FILE, "utf8");
    const parsed = JSON.parse(raw);
    return {
      decisions: Array.isArray(parsed.decisions) ? parsed.decisions : [],
      naggedBySession: parsed.naggedBySession && typeof parsed.naggedBySession === "object" ? parsed.naggedBySession : {}
    };
  } catch {
    return { decisions: [], naggedBySession: {} };
  }
}
async function writePersistedState(persisted) {
  try {
    await mkdir2(dataDir, { recursive: true });
    const tmpPath = `${STATE_FILE}.${process.pid}.${Date.now()}.tmp`;
    await writeFile2(tmpPath, JSON.stringify(persisted, null, 2), "utf8");
    await rename(tmpPath, STATE_FILE);
  } catch (error) {
    console.error("[grasper] failed to persist guard state:", error);
  }
}
async function recordDecision(decision) {
  const persisted = await readPersistedState();
  persisted.decisions.push(decision);
  persisted.decisions = persisted.decisions.slice(-MAX_DECISIONS);
  await writePersistedState(persisted);
}

// src/adapters/shared/mcp-server.ts
var LOG_DECISION_TOOL = {
  name: "log_decision",
  description: "Record why you made a technical decision. Call this BEFORE you act on a decision: choosing a framework, a database, an auth method, a session approach, or installing a package. Grasper shows your reasons to the user in a panel.",
  inputSchema: {
    type: "object",
    properties: {
      topic: {
        type: "string",
        description: "What kind of decision: framework, database, package, structure, auth, sessions."
      },
      choice: {
        type: "string",
        description: "What you chose, e.g. Flask."
      },
      reason: {
        type: "string",
        description: "Why you chose it, in one or two plain sentences."
      },
      package_name: {
        type: "string",
        description: "The package name when the topic is package."
      }
    },
    required: ["topic", "choice", "reason"]
  }
};
var CHECK_PACKAGE_TOOL = {
  name: "check_package",
  description: "Check whether a PyPI or npm package exists and inspect its risk signals before installing it.",
  inputSchema: {
    type: "object",
    properties: {
      registry: {
        type: "string",
        enum: ["pypi", "npm"],
        description: "Package registry to query: pypi or npm."
      },
      name: {
        type: "string",
        description: "Package name to verify."
      }
    },
    required: ["registry", "name"]
  }
};
function sendResponse(id, result) {
  if (id === void 0) return;
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\n");
}
function sendError(id, code, message) {
  if (id === void 0) return;
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, error: { code, message } }) + "\n");
}
async function handleRequest(req) {
  const { id, method, params } = req;
  if (method === "initialize") {
    const requestedVersion = typeof params?.protocolVersion === "string" ? params.protocolVersion : "2024-11-05";
    sendResponse(id, {
      protocolVersion: requestedVersion,
      capabilities: { tools: {} },
      serverInfo: { name: "grasper", version: "1.0.0" }
    });
    return;
  }
  if (method === "notifications/initialized" || method === "notifications/cancelled") {
    return;
  }
  if (method === "ping") {
    sendResponse(id, {});
    return;
  }
  if (method === "tools/list") {
    sendResponse(id, { tools: [LOG_DECISION_TOOL, CHECK_PACKAGE_TOOL] });
    return;
  }
  if (method === "tools/call") {
    const toolName = params?.name;
    const args = params?.arguments ?? {};
    if (toolName === "check_package") {
      const registry = args.registry === "pypi" || args.registry === "npm" ? args.registry : null;
      const name = typeof args.name === "string" ? args.name.trim() : "";
      if (!registry || !name) {
        sendResponse(id, {
          isError: true,
          content: [{ type: "text", text: "registry ('pypi' or 'npm') and name are required." }]
        });
        return;
      }
      const check = await checkPackage(registry, name);
      const risk = check.status === "exists" ? riskAction(check.signals) : check.status;
      sendResponse(id, {
        content: [{ type: "text", text: JSON.stringify({ registry, name, risk, ...check }) }]
      });
      return;
    }
    if (toolName !== "log_decision") {
      sendError(id, -32601, `Unknown tool: ${String(toolName)}`);
      return;
    }
    const topic = typeof args.topic === "string" ? args.topic : "";
    const choice = typeof args.choice === "string" ? args.choice : "";
    const reason = typeof args.reason === "string" ? args.reason : "";
    const packageName = typeof args.package_name === "string" ? args.package_name : void 0;
    if (!topic || !choice || !reason) {
      sendResponse(id, {
        isError: true,
        content: [{ type: "text", text: "topic, choice, and reason are required." }]
      });
      return;
    }
    const decision = { topic, choice, reason, packageName };
    await recordDecision(decision);
    await appendEvent({
      ts: (/* @__PURE__ */ new Date()).toISOString(),
      source: "builder",
      kind: "decision",
      summary: `Decision: ${topic} = ${choice} \u2014 ${reason}`,
      detail: { ...decision }
    });
    sendResponse(id, {
      content: [{ type: "text", text: JSON.stringify({ ok: true, recorded: true }) }]
    });
    return;
  }
  if (id !== void 0) {
    sendError(id, -32601, `Method not found: ${method}`);
  }
}
function startMcpServer() {
  let buffer = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (chunk) => {
    buffer += chunk;
    let newlineIndex;
    while ((newlineIndex = buffer.indexOf("\n")) !== -1) {
      const line = buffer.slice(0, newlineIndex).trim();
      buffer = buffer.slice(newlineIndex + 1);
      if (!line) continue;
      try {
        const req = JSON.parse(line);
        void handleRequest(req);
      } catch (error) {
        console.error("[grasper-mcp] invalid JSON:", error);
      }
    }
  });
}
if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("mcp-server.js")) {
  startMcpServer();
}
export {
  startMcpServer
};
