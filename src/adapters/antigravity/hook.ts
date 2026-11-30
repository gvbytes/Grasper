import {
  readStdinJson,
  recordToolError,
  runCommandGuard,
  runFileWriteGuard,
} from "../shared/hook-runner.js";

type AntigravityPayload = {
  hookEventName?: string;
  conversationId?: string;
  cwd?: string;
  error?: unknown;
  toolCall?: {
    id?: string;
    name?: string;
    args?: Record<string, unknown>;
  };
};

function respond(output: Record<string, unknown>): void {
  process.stdout.write(JSON.stringify(output) + "\n");
}

function extractFileWrites(
  toolName: string,
  args: Record<string, unknown>
): Array<{ path?: string; new_text?: string }> {
  if (toolName === "write_file" || toolName === "write_to_file") {
    const path = typeof args.Path === "string"
      ? args.Path
      : typeof args.TargetFile === "string"
        ? args.TargetFile
        : undefined;
    const text = typeof args.Content === "string"
      ? args.Content
      : typeof args.CodeContent === "string"
        ? args.CodeContent
        : "";
    return [{ path, new_text: text }];
  }

  if (toolName === "edit_file" || toolName === "replace_file_content") {
    const path = typeof args.Path === "string"
      ? args.Path
      : typeof args.TargetFile === "string"
        ? args.TargetFile
        : undefined;
    const text = typeof args.Replacement === "string"
      ? args.Replacement
      : typeof args.ReplacementContent === "string"
        ? args.ReplacementContent
        : "";
    return [{ path, new_text: text }];
  }

  if (toolName === "multi_replace_file_content") {
    const path = typeof args.TargetFile === "string" ? args.TargetFile : undefined;
    const chunks = Array.isArray(args.ReplacementChunks) ? args.ReplacementChunks : [];
    return chunks.map((chunk) => {
      const rec = (chunk && typeof chunk === "object" ? chunk : {}) as Record<string, unknown>;
      return {
        path,
        new_text: typeof rec.ReplacementContent === "string" ? rec.ReplacementContent : "",
      };
    });
  }

  return [];
}

async function main(): Promise<void> {
  const payload = await readStdinJson<AntigravityPayload>();
  if (!payload) {
    respond({ decision: "allow" });
    return;
  }

  const eventName = payload.hookEventName ?? "";
  const toolName = payload.toolCall?.name ?? "";
  const args = payload.toolCall?.args ?? {};
  const sessionId = payload.conversationId ?? "default";
  const cwd = payload.cwd ?? process.cwd();

  if (eventName === "PostToolUse") {
    if (payload.error) {
      await recordToolError(toolName || "unknown", args, payload.error);
    }
    respond({});
    return;
  }

  if (eventName !== "PreToolUse") {
    respond({ decision: "allow" });
    return;
  }

  if (toolName === "run_command") {
    const cmd = typeof args.CommandLine === "string" ? args.CommandLine : "";
    if (!cmd) {
      respond({ decision: "allow" });
      return;
    }
    const verdict = await runCommandGuard([cmd], sessionId, cwd, toolName);
    if (verdict.action === "block") {
      respond({ decision: "deny", reason: verdict.reason ?? "Blocked by Grasper." });
      return;
    }
    respond(
      verdict.warnings.length > 0
        ? { decision: "allow", reason: verdict.warnings.join("\n") }
        : { decision: "allow" }
    );
    return;
  }

  const writes = extractFileWrites(toolName, args);
  if (writes.length > 0) {
    const verdict = await runFileWriteGuard(writes, toolName);
    if (verdict.action === "block") {
      respond({ decision: "deny", reason: verdict.reason ?? "Blocked by Grasper." });
      return;
    }
    respond(
      verdict.warnings.length > 0
        ? { decision: "allow", reason: verdict.warnings.join("\n") }
        : { decision: "allow" }
    );
    return;
  }

  respond({ decision: "allow" });
}

main().catch((error) => {
  console.error("[grasper-antigravity] hook failed:", error);
  respond({ decision: "allow" });
});
