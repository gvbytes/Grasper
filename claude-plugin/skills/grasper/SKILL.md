---
name: grasper
description: Full Grasper workflow — guardrails, decision logging, security scanning, lessons, explain-back grading, and readiness tracking.
---

# Grasper

Grasper helps the user own what AI builds: it blocks fake packages, hardcoded secrets, `curl | sh`, and destructive `rm` commands, logs architectural decisions, scans for security issues, writes risk-first lessons, and grades explain-back answers.

## Tools (`mcp__grasper__*`)

1. **During a build:**
   - Call `log_decision` (`topic`, `choice`, `reason`, optional `package_name`) BEFORE choosing a framework, database, auth approach, or installing a package.
   - Optionally call `check_package` (`registry`, `name`) to verify a PyPI or npm package before installing.
   - If a hook blocks a command or file write, fix the root cause (replace the invented package, move secrets to `.env`, or log the decision first).

2. **After a build (Scan -> Teach -> Explain-back -> Readiness):**
   - Call `scan_project` (`app_dir`) to run static security checks, secret checks, and dependency verification.
   - Call `get_teach_context` (`app_dir`), write risk-first lessons citing real files and line numbers (Lesson 1 = "How your app works", followed by high/medium findings, blocked events, and key decisions), and save them with `submit_lessons`.
   - When the user answers an explain-back question, verify their explanation against the real code and save the result with `submit_grade` (`lesson_id`, `score`, `got_right`, `missed`). Security accuracy counts most (cap score at 40 on wrong security claims).
   - Call `get_readiness` anytime to show the user's current readiness score, open high-risk findings, and remaining lessons.
