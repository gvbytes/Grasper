# Grasper Guardrails & Ownership Rules

When Grasper is enabled:

1. **Always call `log_decision` before acting on a technical decision** — choosing a framework, database, authentication method, session approach, or installing a package.
2. **Never hardcode secrets** in source files. Put secrets in `.env` and load them from environment variables.
3. **Never pipe `curl` or `wget` into a shell or interpreter** (`curl ... | sh`), and never run destructive recursive `rm` on `/` or `~`.
4. **Only install real, verified packages.** Grasper checks PyPI and npm before allowing package installs or dependency file writes.
5. **When asked to scan, teach, or grade**, use Grasper's MCP tools (`scan_project`, `get_teach_context`, `submit_lessons`, `submit_grade`, `get_readiness`) so the user's panel stays in sync.
