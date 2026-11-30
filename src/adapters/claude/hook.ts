import {
  readStdinJson,
  recordToolError,
  runCommandGuard,
  runFileWriteGuard,
} from "../shared/hook-runner.js";

type ClaudePayload = {
  hook_event_name?: string;
  session_id?: string;
  cwd?: string;
  tool_name?: string;
  tool_input?: Record<string, unknown>;
  tool_response?: {
    is_error?: boolean;
    [key: string]: unknown;
  };
};

function extractFileWrites(
  toolName: string,
  toolInput: Record<string, unknown>
): Array<{ path?: string; new_text?: string }> {
  const path = typeof toolInput.file_path === "string" ? toolInput.file_path : undefined;

  if (toolName === "Write") {
    const text = typeof toolInput.content === "string" ? toolInput.content : "";
    return [{ path, new_text: text }];
  }

  if (toolName === "Edit") {
    const text = typeof toolInput.new_string === "string" ? toolInput.new_string : "";
    return [{ path, new_text: text }];
  }

  if (toolName === "MultiEdit") {
    const edits = Array.isArray(toolInput.edits) ? toolInput.edits : [];
    return edits.map((edit) => {
      const rec = (edit && typeof edit === "object" ? edit : {}) as Record<string, unknown>;
      return {
        path,
        new_text: typeof rec.new_string === "string" ? rec.new_string : "",
      };
    });
  }

  return [];
}

async function main(): Promise<void> {
  const payload = await readStdinJson<ClaudePayload>();
  if (!payload) process.exit(0);

  const eventName = payload.hook_event_name ?? "";
  const toolName = payload.tool_name ?? "";
  const toolInput = payload.tool_input ?? {};
  const sessionId = payload.session_id ?? "default";
  const cwd = payload.cwd ?? process.cwd();

  if (eventName === "PostToolUse") {
    if (payload.tool_response?.is_error) {
      await recordToolError(toolName || "unknown", toolInput, payload.tool_response);
    }
    process.exit(0);
  }

  if (eventName !== "PreToolUse") {
    process.exit(0);
  }

  if (toolName === "Bash") {
    const cmd = typeof toolInput.command === "string" ? toolInput.command : "";
    if (!cmd) process.exit(0);
    const verdict = await runCommandGuard([cmd], sessionId, cwd, toolName);
    if (verdict.action === "block") {
      process.stderr.write((verdict.reason ?? "Blocked by Grasper.") + "\n");
      process.exit(2);
    }
    if (verdict.warnings.length > 0) {
      process.stderr.write(verdict.warnings.join("\n") + "\n");
    }
    process.exit(0);
  }

  const writes = extractFileWrites(toolName, toolInput);
  if (writes.length > 0) {
    const verdict = await runFileWriteGuard(writes, toolName);
    if (verdict.action === "block") {
      process.stderr.write((verdict.reason ?? "Blocked by Grasper.") + "\n");
      process.exit(2);
    }
    if (verdict.warnings.length > 0) {
      process.stderr.write(verdict.warnings.join("\n") + "\n");
    }
    process.exit(0);
  }

  process.exit(0);
}

main().catch((error) => {
  console.error("[grasper-claude] hook failed:", error);
  process.exit(0);
});
