# Grasper for Claude Code

Grasper guards tool calls while Claude Code builds your app. It intercepts shell commands and file edits to block non-existent PyPI or npm packages, hardcoded API keys or secrets, and `curl | sh` pipes before they run. It also exposes a `log_decision` MCP tool so Claude records why it chose each library or architecture pattern, which shows up live in the Grasper panel.

## Requirements

- Node.js 22 or newer on `PATH`

## Run locally

Load the plugin directly with the Claude Code CLI:

```bash
claude --plugin-dir /path/to/Grasper/claude-plugin
```

## Use as a subagent

`agents/grasper.md` registers the `grasper` subagent in Claude Code. Delegate security scans, risk-first lessons, explain-back grading, or launch-readiness checks to `@grasper` (or ask Claude to use the Grasper agent).

Events and decisions are written to `~/.grasper/data/events.jsonl` (or `$GRASPER_DATA_DIR`). Start the Grasper panel with `npm run panel` from the repo root to view everything live at `http://127.0.0.1:4000`.
