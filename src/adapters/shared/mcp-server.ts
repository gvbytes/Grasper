import { getAppContext } from "../../lib/codebase.js";
import type { Finding } from "../../lib/findings.js";
import { GradeSchema, LessonsPayloadSchema, type Grade, type Lesson } from "../../lib/lessons.js";
import { checkPackage, riskAction } from "../../lib/registry.js";
import { scanProject } from "../../lib/scanner.js";
import { computeScoreBreakdown } from "../../lib/score.js";
import { appendEvent, readEvents, readJson, writeJson } from "../../lib/store.js";
import type { Decision } from "../../plugin/guard.js";
import { recordDecision } from "./guard-state-store.js";

type JsonRpcRequest = {
  jsonrpc: "2.0";
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
};

const TOOLS = [
  {
    name: "log_decision",
    description:
      "Record why you made a technical decision. Call this BEFORE you act on a decision: " +
      "choosing a framework, a database, an auth method, a session approach, or installing a package. " +
      "Grasper shows your reasons to the user in the panel.",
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
  },
  {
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
  },
  {
    name: "scan_project",
    description:
      "Run Grasper's security scanner (static Python/JS/TS checks, Bandit when available, hardcoded secrets, missing packages, .gitignore) on a project directory and update the Grasper panel.",
    inputSchema: {
      type: "object",
      properties: {
        app_dir: {
          type: "string",
          description: "Absolute path to the project directory to scan. Defaults to current working directory.",
        },
      },
    },
  },
  {
    name: "get_teach_context",
    description:
      "Fetch logged decisions, guard events, scan findings, and numbered app source/repo map so you can write Grasper lessons for the user and save them via submit_lessons.",
    inputSchema: {
      type: "object",
      properties: {
        app_dir: {
          type: "string",
          description: "Absolute path to the project directory. Defaults to current working directory.",
        },
      },
    },
  },
  {
    name: "submit_lessons",
    description:
      "Save Grasper lessons (risk-first, citing real files and line numbers, with explain-back questions) to the panel.",
    inputSchema: {
      type: "object",
      properties: {
        lessons: {
          type: "array",
          items: {
            type: "object",
            properties: {
              id: { type: "string" },
              title: { type: "string" },
              risk_level: { type: "string", enum: ["high", "medium", "low"] },
              security: { type: "boolean" },
              body: { type: "string" },
              file_refs: {
                type: "array",
                items: {
                  type: "object",
                  properties: { path: { type: "string" }, lines: { type: "string" } },
                  required: ["path", "lines"],
                },
              },
              reason_check: { type: "string" },
              question: { type: "string" },
            },
            required: ["id", "title", "risk_level", "security", "body", "question"],
          },
        },
      },
      required: ["lessons"],
    },
  },
  {
    name: "submit_grade",
    description:
      "Save an explain-back grade (0-100, got_right, missed) for a Grasper lesson and recompute the user's readiness score.",
    inputSchema: {
      type: "object",
      properties: {
        lesson_id: { type: "string", description: "The id of the lesson being graded." },
        score: { type: "number", minimum: 0, maximum: 100 },
        got_right: { type: "array", items: { type: "string" } },
        missed: { type: "array", items: { type: "string" } },
      },
      required: ["lesson_id", "score", "got_right", "missed"],
    },
  },
  {
    name: "get_readiness",
    description:
      "Get the user's current Grasper readiness score, score breakdown, open high-risk findings, and unpassed lessons.",
    inputSchema: {
      type: "object",
      properties: {},
    },
  },
];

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

function toolOk(payload: unknown) {
  return { content: [{ type: "text", text: JSON.stringify(payload) }] };
}

function toolErr(message: string) {
  return { isError: true, content: [{ type: "text", text: message }] };
}

async function computeReadinessSummary() {
  const [events, { findings }, { lessons }, grades] = await Promise.all([
    readEvents(),
    readJson<{ findings: Finding[] }>("findings", { findings: [] }),
    readJson<{ lessons: Lesson[] }>("lessons", { lessons: [] }),
    readJson<Record<string, Grade>>("grades", {}),
  ]);
  const breakdown = computeScoreBreakdown({ lessons, grades, findings });
  const unpassedLessons = lessons
    .filter((l) => !grades[l.id] || grades[l.id].score < 60)
    .map((l) => ({ id: l.id, title: l.title, risk_level: l.risk_level, security: l.security, question: l.question }));
  const openHigh = findings
    .filter((f) => f.severity === "high" && f.status === "open")
    .map((f) => ({ id: f.id, title: f.title, file: f.file, line: f.line }));

  return {
    ...breakdown,
    decisionCount: events.filter((e) => e.kind === "decision").length,
    blockCount: events.filter((e) => e.kind === "block").length,
    openHigh,
    unpassedLessons,
  };
}

async function handleToolCall(toolName: unknown, args: Record<string, unknown>) {
  if (toolName === "log_decision") {
    const topic = typeof args.topic === "string" ? args.topic.trim() : "";
    const choice = typeof args.choice === "string" ? args.choice.trim() : "";
    const reason = typeof args.reason === "string" ? args.reason.trim() : "";
    const packageName = typeof args.package_name === "string" ? args.package_name.trim() : undefined;

    if (!topic || !choice || !reason) {
      return toolErr("topic, choice, and reason are required.");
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
    return toolOk({ ok: true, recorded: true });
  }

  if (toolName === "check_package") {
    const registry = args.registry === "pypi" || args.registry === "npm" ? args.registry : null;
    const name = typeof args.name === "string" ? args.name.trim() : "";
    if (!registry || !name) {
      return toolErr("registry ('pypi' or 'npm') and name are required.");
    }
    const check = await checkPackage(registry, name);
    const risk = check.status === "exists" ? riskAction(check.signals) : check.status;
    return toolOk({ registry, name, risk, ...check });
  }

  if (toolName === "scan_project") {
    const appDir = typeof args.app_dir === "string" && args.app_dir.trim() ? args.app_dir.trim() : process.cwd();
    const result = await scanProject(appDir, { persist: true });
    return toolOk({ appDir, ...result });
  }

  if (toolName === "get_teach_context") {
    const appDir = typeof args.app_dir === "string" && args.app_dir.trim() ? args.app_dir.trim() : process.cwd();
    const [events, { findings }, app] = await Promise.all([
      readEvents(),
      readJson<{ findings: Finding[] }>("findings", { findings: [] }),
      getAppContext(appDir),
    ]);
    const decisions = events
      .filter((e) => e.kind === "decision" && e.detail)
      .map((e) => ({
        topic: String(e.detail?.topic ?? ""),
        choice: String(e.detail?.choice ?? ""),
        reason: String(e.detail?.reason ?? ""),
        inferred: Boolean(e.detail?.inferred),
      }));
    const guardEvents = events
      .filter((e) => ["block", "warn", "seeded_weakness"].includes(e.kind))
      .map((e) => ({ kind: e.kind, summary: e.summary }));
    return toolOk({
      appDir,
      mode: app.mode,
      fileCount: app.fileCount,
      decisions,
      guardEvents,
      findings,
      code: app.text,
    });
  }

  if (toolName === "submit_lessons") {
    const parsed = LessonsPayloadSchema.safeParse({ lessons: args.lessons });
    if (!parsed.success) {
      return toolErr(`Invalid lessons payload: ${parsed.error.message}`);
    }
    await writeJson("lessons", { lessons: parsed.data.lessons });
    const now = new Date().toISOString();
    for (const lesson of parsed.data.lessons) {
      await appendEvent({
        ts: now,
        source: "teacher",
        kind: "lesson",
        summary: `Lesson: ${lesson.title} [${lesson.risk_level}]`,
        detail: { id: lesson.id, security: lesson.security },
      });
    }
    return toolOk({ ok: true, count: parsed.data.lessons.length });
  }

  if (toolName === "submit_grade") {
    const lessonId = typeof args.lesson_id === "string" ? args.lesson_id.trim() : "";
    if (!lessonId) return toolErr("lesson_id is required.");
    const parsed = GradeSchema.safeParse({
      score: args.score,
      got_right: args.got_right,
      missed: args.missed,
    });
    if (!parsed.success) {
      return toolErr(`Invalid grade payload: ${parsed.error.message}`);
    }
    const grades = await readJson<Record<string, Grade>>("grades", {});
    grades[lessonId] = parsed.data;
    await writeJson("grades", grades);
    await appendEvent({
      ts: new Date().toISOString(),
      source: "teacher",
      kind: "grade",
      summary: `Explain-back graded ${parsed.data.score}/100 (${lessonId})`,
      detail: { lessonId, ...parsed.data },
    });
    const readiness = await computeReadinessSummary();
    return toolOk({ ok: true, lessonId, grade: parsed.data, readiness });
  }

  if (toolName === "get_readiness") {
    return toolOk(await computeReadinessSummary());
  }

  return null;
}

async function handleRequest(req: JsonRpcRequest): Promise<void> {
  const { id, method, params } = req;

  if (method === "initialize") {
    const requestedVersion =
      typeof params?.protocolVersion === "string" ? params.protocolVersion : "2024-11-05";
    sendResponse(id, {
      protocolVersion: requestedVersion,
      capabilities: { tools: {} },
      serverInfo: { name: "grasper", version: "1.1.0" },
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
    sendResponse(id, { tools: TOOLS });
    return;
  }

  if (method === "tools/call") {
    try {
      const toolName = params?.name;
      const args = (params?.arguments ?? {}) as Record<string, unknown>;
      const result = await handleToolCall(toolName, args);
      if (result === null) {
        sendError(id, -32601, `Unknown tool: ${String(toolName)}`);
        return;
      }
      sendResponse(id, result);
    } catch (error) {
      sendResponse(id, toolErr(error instanceof Error ? error.message : String(error)));
    }
    return;
  }

  if (id !== undefined) {
    sendError(id, -32601, `Method not found: ${method}`);
  }
}

export function startMcpServer(): void {
  let buffer = "";
  let queue: Promise<void> = Promise.resolve();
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
        queue = queue.then(() => handleRequest(req)).catch((error) => {
          console.error("[grasper-mcp] request failed:", error);
        });
      } catch (error) {
        console.error("[grasper-mcp] invalid JSON:", error);
      }
    }
  });
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("mcp-server.js")) {
  startMcpServer();
}
