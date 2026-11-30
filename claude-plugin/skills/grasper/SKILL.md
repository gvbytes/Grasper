---
name: grasper
description: Guardrails and decision logging for AI-built apps using Grasper's log_decision MCP tool and PreToolUse/PostToolUse hooks.
---

# Grasper

Grasper monitors tool calls to block fake/hallucinated packages, hardcoded secrets, and `curl | sh` commands, while recording your architectural and package decisions for the Grasper panel (`http://127.0.0.1:4000`).

## Usage

1. Before installing a package or making an architectural choice (framework, database, auth, sessions, structure), call the `log_decision` MCP tool (`mcp__grasper__log_decision`) with:
   - `topic`: e.g. `"package"`, `"framework"`, `"database"`, `"auth"`, `"sessions"`, `"structure"`
   - `choice`: e.g. `"flask"`
   - `reason`: 1–2 plain sentences explaining why
   - `package_name` (optional): the package name when `topic` is `"package"`
2. Optionally call `check_package` (`mcp__grasper__check_package`) with `registry` (`"pypi"` or `"npm"`) and `name` to verify a package before installing it.
3. If Grasper blocks a command or file write, read the block reason and fix the issue (replace the invented package, move the secret to `.env`, or call `log_decision` first).
