import { build } from "esbuild";

const sharedEsm = {
  bundle: true,
  platform: "node" as const,
  format: "esm" as const,
};

await Promise.all([
  build({
    ...sharedEsm,
    entryPoints: ["src/adapters/cline/plugin.ts"],
    outfile: "cline-plugin/grasper.js",
    external: ["@cline/core", "@cline/sdk", "@cline/shared", "@cline/agents"],
  }),
  build({
    ...sharedEsm,
    entryPoints: ["src/adapters/antigravity/hook.ts"],
    outfile: "antigravity-plugin/dist/hook.js",
  }),
  build({
    ...sharedEsm,
    entryPoints: ["src/adapters/shared/mcp-server.ts"],
    outfile: "antigravity-plugin/dist/mcp-server.js",
  }),
  build({
    ...sharedEsm,
    entryPoints: ["src/adapters/claude/hook.ts"],
    outfile: "claude-plugin/dist/hook.js",
  }),
  build({
    ...sharedEsm,
    entryPoints: ["src/adapters/shared/mcp-server.ts"],
    outfile: "claude-plugin/dist/mcp-server.js",
  }),
  build({
    ...sharedEsm,
    entryPoints: ["src/adapters/codex/hook.ts"],
    outfile: "codex-plugin/dist/hook.js",
  }),
  build({
    ...sharedEsm,
    entryPoints: ["src/adapters/shared/mcp-server.ts"],
    outfile: "codex-plugin/dist/mcp-server.js",
  }),
]);

console.log("Built all plugins: cline-plugin, antigravity-plugin, claude-plugin, codex-plugin");
