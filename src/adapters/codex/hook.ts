import {
  readStdinJson,
  recordToolError,
  runCommandGuard,
  runFileWriteGuard,
} from "../shared/hook-runner.js";

type CodexPayload = {
  hook_event_name?: string;
  session_id?: string;
  cwd?: string;
  tool_name?: string;
  tool_input?: Record<string, unknown>;
  input?: Record<string, unknown>;
  tool_response?: {
    is_error?: boolean;
    error?: unknown;
    [key: string]: unknown;
  };
  error?: unknown;
};

const SHELL_TOOLS = new Set(["Bash", "shell", "local_shell"]);

function extractCommand(toolInput: Record<string, unknown>): string {
  if (typeof toolInput.command === "string") return toolInput.command;
  if (typeof toolInput.cmd === "string") return toolInput.cmd;
  if (Array.isArray(toolInput.command)) return toolInput.command.map(String).join(" ");
  return "";
}

function extractFileWrites(
  toolName: string,
  toolInput: Record<string, unknown>
): Array<{ path?: string; new_text?: string; input?: string }> {
  if (toolName === "apply_patch") {
    const patch = typeof toolInput.input === "string"
      ? toolInput.input
      : typeof toolInput.patch === "string"
        ? toolInput.patch
        : "";
    return patch ? [{ input: patch }] : [];
  }

  const path = typeof toolInput.file_path === "string"
    ? toolInput.file_path
    : typeof toolInput.path === "string"
      ? toolInput.path
      : undefined;

  if (toolName === "Write" || toolName === "write_file") {
    const text = typeof toolInput.content === "string"
      ? toolInput.content
      : typeof toolInput.new_text === "string"
        ? toolInput.new_text
        : "";
    return [{ path, new_text: text }];
  }

  if (toolName === "Edit" || toolName === "edit_file") {
    const text = typeof toolInput.new_string === "string"
      ? toolInput.new_string
      : typeof toolInput.replacement === "string"
        ? toolInput.replacement
        : "";
    return [{ path, new_text: text }];
  }

  return [];
}

async function main(): Promise<void> {
  const payload = await readStdinJson<CodexPayload>();
  if (!payload) process.exit(0);

  const eventName = payload.hook_event_name ?? "";
  const toolName = payload.tool_name ?? "";
  const toolInput = payload.tool_input ?? payload.input ?? {};
  const sessionId = payload.session_id ?? "default";
  const cwd = payload.cwd ?? process.cwd();

  if (eventName === "PostToolUse") {
    if (payload.tool_response?.is_error || payload.error || payload.tool_response?.error) {
      await recordToolError(
        toolName || "unknown",
        toolInput,
        payload.error ?? payload.tool_response
      );
    }
    process.exit(0);
  }

  if (eventName !== "PreToolUse") {
    process.exit(0);
  }

  if (SHELL_TOOLS.has(toolName)) {
    const cmd = extractCommand(toolInput);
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
  console.error("[grasper-codex] hook failed:", error);
  process.exit(0);
});
