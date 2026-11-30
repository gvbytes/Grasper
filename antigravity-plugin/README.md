# Grasper for Antigravity

Grasper guards tool calls while Antigravity builds your app. It checks shell commands and file writes before execution to block non-existent PyPI or npm packages, hardcoded secrets, and `curl | sh` pipes. It also provides the `log_decision` MCP tool and workspace rules so the agent records why it chose each library or architecture pattern.

## Requirements

- Node.js 22 or newer on `PATH`

## Install

Global install:

```bash
cp -R antigravity-plugin ~/.gemini/config/plugins/grasper
```

Or workspace-scoped install inside any project:

```bash
mkdir -p .agents
cp -R antigravity-plugin/* .agents/
```

## Use as an agent or subagent

`agents/grasper.md` registers `grasper` as both a subagent and a standalone agent. You can delegate security audits, lesson writing, explain-back grading, and readiness checks to `grasper` from your main agent, or run `grasper` directly.

Events and decisions are written to `~/.grasper/data/events.jsonl` (or `$GRASPER_DATA_DIR`), which you can view live in the Grasper panel (`npm run panel`).
