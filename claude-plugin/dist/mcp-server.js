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
import { mkdir as mkdir2, readFile as readFile2, writeFile as writeFile2 } from "node:fs/promises";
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
    await writeFile2(STATE_FILE, JSON.stringify(persisted, null, 2), "utf8");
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
    sendResponse(id, { tools: [LOG_DECISION_TOOL] });
    return;
  }
  if (method === "tools/call") {
    const toolName = params?.name;
    const args = params?.arguments ?? {};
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
