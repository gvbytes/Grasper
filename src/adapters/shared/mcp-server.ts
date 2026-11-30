import { checkPackage, riskAction } from "../../lib/registry.js";
import { appendEvent } from "../../lib/store.js";
import type { Decision } from "../../plugin/guard.js";
import { recordDecision } from "./guard-state-store.js";

type JsonRpcRequest = {
  jsonrpc: "2.0";
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
};

const LOG_DECISION_TOOL = {
  name: "log_decision",
  description:
    "Record why you made a technical decision. Call this BEFORE you act on a decision: " +
    "choosing a framework, a database, an auth method, a session approach, or installing a package. " +
    "Grasper shows your reasons to the user in a panel.",
  inputSchema: {
    type: "object",
    properties: {
      topic: {
        type: "string",
        description: "What kind of decision: framework, database, package, structure, auth, sessions.",
      },
      choice: {
        type: "string",
        description: "What you chose, e.g. Flask.",
      },
      reason: {
        type: "string",
        description: "Why you chose it, in one or two plain sentences.",
      },
      package_name: {
        type: "string",
        description: "The package name when the topic is package.",
      },
    },
    required: ["topic", "choice", "reason"],
  },
};

const CHECK_PACKAGE_TOOL = {
  name: "check_package",
  description:
    "Check whether a PyPI or npm package exists and inspect its risk signals before installing it.",
  inputSchema: {
    type: "object",
    properties: {
      registry: {
        type: "string",
        enum: ["pypi", "npm"],
        description: "Package registry to query: pypi or npm.",
      },
      name: {
        type: "string",
        description: "Package name to verify.",
      },
    },
    required: ["registry", "name"],
  },
};

function sendResponse(id: string | number | null | undefined, result: unknown): void {
  if (id === undefined) return;
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\n");
}

function sendError(
  id: string | number | null | undefined,
  code: number,
  message: string
): void {
  if (id === undefined) return;
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, error: { code, message } }) + "\n");
}

async function handleRequest(req: JsonRpcRequest): Promise<void> {
  const { id, method, params } = req;

  if (method === "initialize") {
    const requestedVersion =
      typeof params?.protocolVersion === "string" ? params.protocolVersion : "2024-11-05";
    sendResponse(id, {
      protocolVersion: requestedVersion,
      capabilities: { tools: {} },
      serverInfo: { name: "grasper", version: "1.0.0" },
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
    const args = (params?.arguments ?? {}) as Record<string, unknown>;

    if (toolName === "check_package") {
      const registry = args.registry === "pypi" || args.registry === "npm" ? args.registry : null;
      const name = typeof args.name === "string" ? args.name.trim() : "";
      if (!registry || !name) {
        sendResponse(id, {
          isError: true,
          content: [{ type: "text", text: "registry ('pypi' or 'npm') and name are required." }],
        });
        return;
      }

      const check = await checkPackage(registry, name);
      const risk = check.status === "exists" ? riskAction(check.signals) : check.status;
      sendResponse(id, {
        content: [{ type: "text", text: JSON.stringify({ registry, name, risk, ...check }) }],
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
    const packageName = typeof args.package_name === "string" ? args.package_name : undefined;

    if (!topic || !choice || !reason) {
      sendResponse(id, {
        isError: true,
        content: [{ type: "text", text: "topic, choice, and reason are required." }],
      });
      return;
    }

    const decision: Decision = { topic, choice, reason, packageName };
    await recordDecision(decision);
    await appendEvent({
      ts: new Date().toISOString(),
      source: "builder",
      kind: "decision",
      summary: `Decision: ${topic} = ${choice} — ${reason}`,
      detail: { ...decision },
    });

    sendResponse(id, {
      content: [{ type: "text", text: JSON.stringify({ ok: true, recorded: true }) }],
    });
    return;
  }

  if (id !== undefined) {
    sendError(id, -32601, `Method not found: ${method}`);
  }
}

export function startMcpServer(): void {
  let buffer = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (chunk: string) => {
    buffer += chunk;
    let newlineIndex: number;
    while ((newlineIndex = buffer.indexOf("\n")) !== -1) {
      const line = buffer.slice(0, newlineIndex).trim();
      buffer = buffer.slice(newlineIndex + 1);
      if (!line) continue;
      try {
        const req = JSON.parse(line) as JsonRpcRequest;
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
