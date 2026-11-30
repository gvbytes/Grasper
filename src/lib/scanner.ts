import { execFile } from "node:child_process";
import { readFile, readdir } from "node:fs/promises";
import { join, relative } from "node:path";
import { promisify } from "node:util";
import type { Finding } from "./findings.js";
import { checkPackage } from "./registry.js";
import { extractPackagesFromWrite } from "./requirements.js";
import { findSecrets } from "./secrets.js";
import { appendEvent, readJson, writeJson } from "./store.js";

const run = promisify(execFile);

type BanditResult = {
  filename: string;
  line_number: number;
  issue_severity: "LOW" | "MEDIUM" | "HIGH";
  issue_text: string;
  test_id: string;
  test_name: string;
};

const SOURCE_EXTS = new Set([".py", ".js", ".ts", ".jsx", ".tsx", ".mjs", ".cjs", ".html", ".jinja", ".jinja2"]);
const CODE_EXTS = new Set([".py", ".js", ".ts", ".jsx", ".tsx", ".mjs", ".cjs"]);
const IGNORED_DIRS = new Set(["venv", ".venv", "node_modules", ".git", "dist", "build", "__pycache__", ".next"]);

function isIgnoredPath(relPath: string): boolean {
  return relPath.split(/[\\/]/).some((part) => IGNORED_DIRS.has(part));
}

function getExt(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot === -1 ? "" : name.slice(dot).toLowerCase();
}

function isAppFile(appDir: string, filename: string): boolean {
  const rel = relative(appDir, filename);
  return !rel.startsWith("demo-weakness.py") && !rel.startsWith("fix-demo.py");
}

function banditSeverity(level: string, testId: string): Finding["severity"] {
  if (testId === "B608") return "high";
  if (level === "HIGH") return "high";
  if (level === "MEDIUM") return "medium";
  return "low";
}

function parseBandit(stdout: string, appDir: string): Finding[] {
  const parsed = JSON.parse(stdout) as { results?: BanditResult[] };
  return (parsed.results ?? [])
    .filter((r) => isAppFile(appDir, r.filename))
    .map((result) => ({
      id: `bandit-${result.test_id}-${relative(appDir, result.filename)}-${result.line_number}`,
      severity: banditSeverity(result.issue_severity, result.test_id),
      title: result.issue_text,
      file: relative(appDir, result.filename),
      line: result.line_number,
      source: "bandit" as const,
      detail: `${result.test_id} ${result.test_name}`,
      status: "open" as const,
    }));
}

async function runBandit(appDir: string): Promise<Finding[]> {
  try {
    const { stdout } = await run(
      "python3",
      ["-m", "bandit", "-r", appDir, "-x", `${join(appDir, "venv")},${join(appDir, ".venv")}`, "-f", "json"],
      { cwd: appDir, maxBuffer: 16 * 1024 * 1024 }
    );
    return parseBandit(stdout, appDir);
  } catch (error) {
    const stdout = (error as { stdout?: string }).stdout;
    if (stdout) {
      try {
        return parseBandit(stdout, appDir);
      } catch {
      }
    }
    return [];
  }
}

async function checkDependencyFiles(appDir: string): Promise<Finding[]> {
  const findings: Finding[] = [];
  const files: Array<{ name: string; kind: "requirements" | "package-json" | "pyproject"; registry: "pypi" | "npm" }> = [
    { name: "requirements.txt", kind: "requirements", registry: "pypi" },
    { name: "pyproject.toml", kind: "pyproject", registry: "pypi" },
    { name: "package.json", kind: "package-json", registry: "npm" },
  ];

  for (const file of files) {
    let text: string;
    try {
      text = await readFile(join(appDir, file.name), "utf8");
    } catch {
      continue;
    }
    const pkgs = extractPackagesFromWrite(file.kind, text);
    for (const pkg of pkgs) {
      if (pkg.name === "python") continue;
      const check = await checkPackage(file.registry, pkg.name);
      if (check.status === "missing") {
        const regLabel = file.registry === "pypi" ? "PyPI" : "npm";
        findings.push({
          id: `custom-missing-package-${file.registry}-${pkg.name}`,
          severity: "high",
          title: `Package "${pkg.name}" in ${file.name} does not exist on ${regLabel}`,
          file: file.name,
          source: "custom",
          detail: check.suggestion ? `Did you mean "${check.suggestion}"?` : "The agent invented this name.",
          status: "open",
        });
      }
    }
  }
  return findings;
}

async function checkGitignore(appDir: string): Promise<Finding[]> {
  try {
    const text = await readFile(join(appDir, ".gitignore"), "utf8");
    const lines = text.split("\n").map((line) => line.trim());
    if (lines.includes(".env")) return [];
  } catch {
  }
  return [{
    id: "custom-env-not-gitignored",
    severity: "medium",
    title: ".env is not excluded by .gitignore. Secrets could be committed.",
    file: ".gitignore",
    source: "custom",
    detail: "Add a line with .env to .gitignore.",
    status: "open",
  }];
}

type StaticRule = {
  id: string;
  severity: Finding["severity"];
  title: string;
  detail: string;
  exts: Set<string>;
  pattern: RegExp;
};

const PY_EXTS = new Set([".py"]);
const JS_EXTS = new Set([".js", ".ts", ".jsx", ".tsx", ".mjs", ".cjs"]);
const HTML_EXTS = new Set([".html", ".jinja", ".jinja2"]);

const STATIC_RULES: StaticRule[] = [
  {
    id: "sqli-fstring",
    severity: "high",
    title: "Possible SQL injection: string interpolation in SQL query.",
    detail: "Use parameterized queries (? or %s placeholders) instead of interpolating user input into SQL.",
    exts: PY_EXTS,
    pattern: /\bf"\s*(?:SELECT|INSERT|UPDATE|DELETE)\b[^"]*\{[^}]+\}|\bf'\s*(?:SELECT|INSERT|UPDATE|DELETE)\b[^']*\{[^}]+\}/i,
  },
  {
    id: "sqli-js-template",
    severity: "high",
    title: "Possible SQL injection: template literal interpolation in SQL query.",
    detail: "Use parameterized query bindings instead of ${...} inside SQL strings.",
    exts: JS_EXTS,
    pattern: /`\s*(?:SELECT|INSERT|UPDATE|DELETE)\b[^`]*\$\{[^}]+\}/i,
  },
  {
    id: "cmd-shell-true",
    severity: "high",
    title: "Subprocess call with shell=True risks command injection.",
    detail: "Pass an argument list without shell=True.",
    exts: PY_EXTS,
    pattern: /\bsubprocess\.\w+\([^)]*shell\s*=\s*True/,
  },
  {
    id: "os-system",
    severity: "high",
    title: "os.system() executes through a shell and risks command injection.",
    detail: "Use subprocess.run([...], shell=False) instead.",
    exts: PY_EXTS,
    pattern: /\bos\.system\s*\(/,
  },
  {
    id: "js-exec",
    severity: "high",
    title: "child_process.exec() invokes a shell and risks command injection.",
    detail: "Use execFile() with an argument array instead of exec() with interpolated strings.",
    exts: JS_EXTS,
    pattern: /\bexec(?:Sync)?\s*\(\s*`[^`]*\$\{/,
  },
  {
    id: "code-eval",
    severity: "high",
    title: "Dynamic code execution (eval/exec/new Function) risks code injection.",
    detail: "Avoid evaluating dynamic strings as code; use structured parsers like JSON.parse.",
    exts: CODE_EXTS,
    pattern: /\b(?:eval|new\s+Function)\s*\(/,
  },
  {
    id: "pickle-loads",
    severity: "high",
    title: "Unsafe deserialization with pickle can execute arbitrary code.",
    detail: "Use JSON or another safe serialization format for untrusted data.",
    exts: PY_EXTS,
    pattern: /\bpickle\.loads?\s*\(/,
  },
  {
    id: "yaml-unsafe-load",
    severity: "medium",
    title: "yaml.load() without SafeLoader can execute arbitrary Python objects.",
    detail: "Use yaml.safe_load() instead.",
    exts: PY_EXTS,
    pattern: /\byaml\.load\s*\((?![^)]*SafeLoader)/,
  },
  {
    id: "xss-innerhtml",
    severity: "medium",
    title: "Unescaped HTML injection (innerHTML / dangerouslySetInnerHTML) risks XSS.",
    detail: "Use textContent or sanitize HTML before rendering untrusted data.",
    exts: JS_EXTS,
    pattern: /\b(?:dangerouslySetInnerHTML|\.innerHTML\s*=)/,
  },
  {
    id: "xss-jinja-safe",
    severity: "medium",
    title: "Template uses |safe filter which disables HTML auto-escaping.",
    detail: "Remove |safe unless the content is strictly sanitized.",
    exts: HTML_EXTS,
    pattern: /\{\{[^}]*\|\s*safe\b[^}]*\}\}/,
  },
  {
    id: "flask-debug",
    severity: "high",
    title: "App runs with debug=True, which exposes an interactive debugger in production.",
    detail: "Disable debug mode or gate it behind an environment variable.",
    exts: PY_EXTS,
    pattern: /\bapp\.run\s*\([^)]*debug\s*=\s*True/,
  },
  {
    id: "weak-password-hash",
    severity: "medium",
    title: "Weak hash algorithm (MD5/SHA1) used near password handling.",
    detail: "Use bcrypt, argon2, scrypt, or werkzeug.security.generate_password_hash.",
    exts: CODE_EXTS,
    pattern: /\b(?:md5|sha1)\b.*password|password.*\b(?:md5|sha1)\b/i,
  },
];

async function scanSourceFiles(appDir: string, coveredFileLines: Set<string>): Promise<Finding[]> {
  const findings: Finding[] = [];
  let entries;
  try {
    entries = await readdir(appDir, { withFileTypes: true, recursive: true });
  } catch {
    return findings;
  }

  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const ext = getExt(entry.name);
    if (!SOURCE_EXTS.has(ext)) continue;
    const fullPath = join(entry.parentPath, entry.name);
    if (!isAppFile(appDir, fullPath)) continue;
    const rel = relative(appDir, fullPath);
    if (isIgnoredPath(rel)) continue;

    let text: string;
    try {
      text = await readFile(fullPath, "utf8");
    } catch {
      continue;
    }

    const lines = text.split("\n");
    lines.forEach((line, index) => {
      const lineNum = index + 1;
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith("//")) return;

      if (CODE_EXTS.has(ext)) {
        const secrets = findSecrets(line);
        if (secrets.length > 0) {
          const summary = secrets.map((m) => `${m.kind} (${m.masked})`).join(", ");
          findings.push({
            id: `custom-hardcoded-secret-${rel}-${lineNum}`,
            severity: "high",
            title: `Hard-coded secret in code (${summary}). It belongs in .env.`,
            file: rel,
            line: lineNum,
            source: "custom",
            detail: "Move the secret to a .env file and read it from an environment variable.",
            status: "open",
          });
        }
      }

      if (coveredFileLines.has(`${rel}:${lineNum}`)) return;

      for (const rule of STATIC_RULES) {
        if (!rule.exts.has(ext)) continue;
        if (rule.pattern.test(line)) {
          findings.push({
            id: `custom-${rule.id}-${rel}-${lineNum}`,
            severity: rule.severity,
            title: rule.title,
            file: rel,
            line: lineNum,
            source: "custom",
            detail: rule.detail,
            status: "open",
          });
        }
      }
    });
  }

  return findings;
}

export type ScanResult = {
  findings: Finding[];
  highCount: number;
  mediumCount: number;
  lowCount: number;
  fixedCount: number;
};

export async function scanProject(
  appDir: string,
  options: { persist?: boolean } = { persist: true }
): Promise<ScanResult> {
  const banditFindings = await runBandit(appDir);
  const coveredFileLines = new Set(
    banditFindings
      .filter((f) => f.file && f.line)
      .map((f) => `${f.file}:${f.line}`)
  );

  const [depFindings, gitignoreFindings, staticFindings] = await Promise.all([
    checkDependencyFiles(appDir),
    checkGitignore(appDir),
    scanSourceFiles(appDir, coveredFileLines),
  ]);

  const findings: Finding[] = [
    ...banditFindings,
    ...depFindings,
    ...gitignoreFindings,
    ...staticFindings,
  ];

  let fixedCount = 0;

  if (options.persist !== false) {
    const previous = await readJson<{ findings: Finding[] }>("findings", { findings: [] });
    const previousIds = new Map(previous.findings.map((f) => [f.id, f]));

    await writeJson("findings", { findings });

    const now = new Date().toISOString();
    for (const finding of findings) {
      if (previousIds.has(finding.id)) continue;
      await appendEvent({
        ts: now,
        source: "scan",
        kind: "finding",
        summary: `[${finding.severity.toUpperCase()}] ${finding.title}`,
        detail: { ...finding },
      });
    }
    for (const old of previous.findings) {
      if (findings.some((f) => f.id === old.id)) continue;
      fixedCount++;
      await appendEvent({
        ts: now,
        source: "scan",
        kind: "finding_fixed",
        summary: `FIXED: ${old.title}`,
        detail: { ...old },
      });
    }
    await appendEvent({
      ts: now,
      source: "scan",
      kind: "scan_summary",
      summary: `Scan complete: ${findings.length} findings (${findings.filter((f) => f.severity === "high").length} high).`,
      detail: { total: findings.length, high: findings.filter((f) => f.severity === "high").length },
    });
  }

  return {
    findings,
    highCount: findings.filter((f) => f.severity === "high").length,
    mediumCount: findings.filter((f) => f.severity === "medium").length,
    lowCount: findings.filter((f) => f.severity === "low").length,
    fixedCount,
  };
}
