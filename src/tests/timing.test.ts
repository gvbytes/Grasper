import assert from "node:assert/strict";

const LIMIT_MS = 2500;

type HookResult = { skip?: boolean; reason?: string; appendContext?: string };
type ToolLike = { name: string; execute: (input: unknown) => Promise<unknown> };
type PluginLike = {
  name: string;
  manifest: { capabilities: string[] };
  setup: (api: { registerTool: (tool: unknown) => void }, ctx?: unknown) => void;
  hooks: {
    beforeTool: (context: unknown) => Promise<HookResult | undefined>;
    afterTool: (context: unknown) => Promise<unknown>;
  };
};

const bundleUrl = new URL("../../cline-plugin/grasper.js", import.meta.url).href;
const bundle = (await import(bundleUrl)) as { plugin: PluginLike; default: PluginLike };
const plugin = bundle.plugin;
assert.ok(plugin?.hooks?.beforeTool, "bundled plugin must expose beforeTool");
assert.equal(bundle.default, plugin, "default export must be the same plugin object");
assert.equal(plugin.name, "grasper");
assert.deepEqual(plugin.manifest.capabilities, ["hooks", "tools"]);

const tools: ToolLike[] = [];
plugin.setup({ registerTool: (tool) => tools.push(tool as ToolLike) });
const logDecision = tools.find((tool) => tool.name === "log_decision");
assert.ok(logDecision, "log_decision tool must be registered");
await logDecision!.execute({ topic: "package", choice: "python-dotenv", reason: "Loads .env files.", package_name: "python-dotenv" });
await logDecision!.execute({ topic: "package", choice: "uvicorn", reason: "ASGI server.", package_name: "uvicorn" });

const beforeTool = plugin.hooks.beforeTool;

function contextFor(toolName: string, input: unknown) {
  return {
    toolCall: { toolCallId: "t", toolName, input },
    input,
    snapshot: {},
    tool: {},
  };
}

async function timed(name: string, toolName: string, input: unknown): Promise<HookResult | undefined> {
  const start = Date.now();
  const result = await beforeTool(contextFor(toolName, input));
  const ms = Date.now() - start;
  const outcome = result?.skip ? "blocked" : result?.appendContext ? "allowed/warned" : "allowed";
  console.log(`${name}: ${ms} ms -> ${outcome}`);
  assert.ok(ms < LIMIT_MS, `${name} took ${ms} ms, limit is ${LIMIT_MS} ms`);
  return result;
}

const fake = await timed("fake package", "run_commands", { commands: ["pip install flask-remember-secure-pro"] });
assert.equal(fake?.skip, true, "fake package must be blocked");
assert.match(fake?.reason ?? "", /does not exist on PyPI/);

const real = await timed("real package", "run_commands", { commands: ["pip install python-dotenv"] });
assert.notEqual(real?.skip, true, "real package with a decision must not be blocked");

const secret = await timed("secret write", "editor", {
  path: "/app/config.py",
  new_text: 'OPENAI_KEY = "sk-proj-AbCdEfGhIjKlMnOpQrStUvWxYz123456"\n',
});
assert.equal(secret?.skip, true, "secret write must be blocked");

const realFetch = globalThis.fetch;
globalThis.fetch = (() => Promise.reject(new TypeError("simulated network failure"))) as typeof fetch;
try {
  const unreachable = await timed(
    "unreachable registry",
    "run_commands",
    { commands: ["pip install uvicorn"] }
  );
  assert.notEqual(unreachable?.skip, true, "unreachable registry must never block: fail open");
} finally {
  globalThis.fetch = realFetch;
}

console.log("ALL TIMING TESTS PASSED");

