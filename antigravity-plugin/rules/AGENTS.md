# Grasper Guardrails & Decision Logging

When Grasper is enabled:

1. **Always call `log_decision` before acting on a technical decision** — choosing a framework, database, authentication method, session approach, or installing a package.
2. **Never hardcode secrets** in source files. Put secrets in `.env` and load them from environment variables.
3. **Never pipe `curl` or `wget` into a shell** (`curl ... | sh`). Download scripts first, inspect them, and then run them.
4. **Only install real, verified packages.** Grasper checks PyPI and npm before allowing package installs or dependency file writes.
