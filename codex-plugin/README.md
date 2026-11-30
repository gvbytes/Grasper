# Grasper for Codex

Grasper guards tool calls while Codex builds your app. It intercepts shell commands, `apply_patch`, and file writes before execution to block non-existent PyPI or npm packages, hardcoded secrets, and `curl | sh` pipes. It also bundles the `log_decision` MCP tool so Codex records why it chose each library or architecture pattern.

## Requirements

- Node.js 22 or newer on `PATH`

## Install

Load `codex-plugin/` as a Codex plugin, or copy `hooks/hooks.json` and `.mcp.json` into your `.codex/` or `~/.codex/` directory (updating paths to point to `codex-plugin/dist/`).

## Use as a subagent

Copy `agents/grasper.toml` into `~/.codex/agents/` (global) or `.codex/agents/` (project) to register `grasper` as a custom Codex subagent for security audits, lessons, explain-back grading, and readiness checks.

Events and decisions are written to `~/.grasper/data/events.jsonl` (or `$GRASPER_DATA_DIR`), which you can view live in the Grasper panel (`npm run panel`).
