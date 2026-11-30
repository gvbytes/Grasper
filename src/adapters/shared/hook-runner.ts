import { enableAppMode } from "../../lib/registry.js";
import { appendEvent } from "../../lib/store.js";
import {
  evaluateFileWrite,
  evaluateRunCommands,
  type GuardVerdict,
} from "../../plugin/guard.js";
import { loadGuardState, saveGuardState } from "./guard-state-store.js";

enableAppMode();

const parsedTimeout = Number(process.env.GRASPER_TIMEOUT_MS);
export const HOOK_BUDGET_MS =
  Number.isFinite(parsedTimeout) && parsedTimeout > 0 ? parsedTimeout : 2200;

export async function readStdinJson<T = Record<string, unknown>>(): Promise<T | null> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export async function withBudget<T>(work: Promise<T>, budgetMs: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), budgetMs);
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function short(value: unknown, max: number): string {
  try {
    return JSON.stringify(value ?? "").slice(0, max);
  } catch {
    return "(unserializable)";
  }
}

export async function runCommandGuard(
  commands: string[],
  sessionId: string,
  cwd: string,
  toolName: string
): Promise<GuardVerdict> {
  const state = await loadGuardState(sessionId);
  const verdict = await withBudget(
    evaluateRunCommands({ commands }, state, cwd),
    HOOK_BUDGET_MS
  );

  if (verdict === null) {
    await appendEvent({
      ts: new Date().toISOString(),
      source: "guard",
      kind: "warn",
      summary: `WARNING: could not verify ${toolName} in time. Allowed.`,
      detail: { tool: toolName, reason: "budget_exhausted" },
    });
    return {
      action: "allow",
      warnings: [
        "Grasper could not verify this call in time. It was allowed. " +
          "Double-check the package names or file content yourself.",
      ],
      events: [],
    };
  }

  for (const event of verdict.events) {
    await appendEvent(event);
  }
  await saveGuardState(state, sessionId);
  return verdict;
}

export async function runFileWriteGuard(
  inputs: Array<{ path?: string; new_text?: string; input?: string }>,
  toolName: string
): Promise<GuardVerdict> {
  const allWarnings: string[] = [];

  for (const item of inputs) {
    const verdict = await withBudget(evaluateFileWrite(item), HOOK_BUDGET_MS);
    if (verdict === null) {
      await appendEvent({
        ts: new Date().toISOString(),
        source: "guard",
        kind: "warn",
        summary: `WARNING: could not verify ${toolName} in time. Allowed.`,
        detail: { tool: toolName, reason: "budget_exhausted" },
      });
      allWarnings.push(
        "Grasper could not verify this call in time. It was allowed. " +
          "Double-check the package names or file content yourself."
      );
      continue;
    }

    for (const event of verdict.events) {
      await appendEvent(event);
    }
    allWarnings.push(...verdict.warnings);

    if (verdict.action === "block") {
      return {
        action: "block",
        reason: verdict.reason,
        warnings: allWarnings,
        events: verdict.events,
      };
    }
  }

  return { action: "allow", warnings: allWarnings, events: [] };
}

export async function recordToolError(
  toolName: string,
  input: unknown,
  errorOutput: unknown
): Promise<void> {
  await appendEvent({
    ts: new Date().toISOString(),
    source: "guard",
    kind: "tool_error",
    summary: `Tool error in ${toolName}`,
    detail: {
      tool: toolName,
      input: short(input, 120),
      error: short(errorOutput, 300),
    },
  });
}
