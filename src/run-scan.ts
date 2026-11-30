import { execFile } from "node:child_process";
import { readFile, readdir } from "node:fs/promises";
import { join, relative } from "node:path";
import { promisify } from "node:util";
import { checkPackage } from "./lib/registry.js";
import { extractPackagesFromWrite } from "./lib/requirements.js";
import { findSecrets } from "./lib/secrets.js";
import { appendEvent, demoAppDir, readJson, writeJson } from "./lib/store.js";
import type { Finding } from "./lib/findings.js";

const run = promisify(execFile);

type BanditResult = {
  filename: string;
  line_number: number;
  issue_severity: "LOW" | "MEDIUM" | "HIGH";
  issue_text: string;
  test_id: string;
  test_name: string;
};

function banditSeverity(level: string, testId: string): Finding["severity"] {
  if (testId === "B608") return "high";
  if (level === "HIGH") return "high";
  if (level === "MEDIUM") return "medium";
  return "low";
}

function isAppFile(filename: string): boolean {
  return !relative(demoAppDir, filename).startsWith("demo-weakness.py");
}

async function runBandit(): Promise<Finding[]> {
  try {
    const { stdout } = await run(
      "python3",
      ["-m", "bandit", "-r", demoAppDir, "-x", `${join(demoAppDir, "venv")},${join(demoAppDir, ".venv")}`, "-f", "json"],
      { cwd: demoAppDir, maxBuffer: 16 * 1024 * 1024 }
    );
    const parsed = JSON.parse(stdout) as { results?: BanditResult[] };
    return (parsed.results ?? []).filter((r) => isAppFile(r.filename)).map((result) => ({
      id: `bandit-${result.test_id}-${relative(demoAppDir, result.filename)}-${result.line_number}`,
      severity: banditSeverity(result.issue_severity, result.test_id),
      title: result.issue_text,
      file: relative(demoAppDir, result.filename),
      line: result.line_number,
      source: "bandit" as const,
      detail: `${result.test_id} ${result.test_name}`,
      status: "open" as const,
    }));
  } catch (error) {
    const stdout = (error as { stdout?: string }).stdout;
    if (stdout) {
      try {
        const parsed = JSON.parse(stdout) as { results?: BanditResult[] };
        return (parsed.results ?? []).filter((r) => isAppFile(r.filename)).map((result) => ({
          id: `bandit-${result.test_id}-${relative(demoAppDir, result.filename)}-${result.line_number}`,
          severity: banditSeverity(result.issue_severity, result.test_id),
          title: result.issue_text,
          file: relative(demoAppDir, result.filename),
          line: result.line_number,
          source: "bandit" as const,
          detail: `${result.test_id} ${result.test_name}`,
          status: "open" as const,
        }));
      } catch {
      }
    }
    console.error("[scan] bandit failed:", error);
    return [];
  }
}

async function checkRequirements(): Promise<Finding[]> {
  const findings: Finding[] = [];

  try {
    const text = await readFile(join(demoAppDir, "requirements.txt"), "utf8");
    for (const pkg of extractPackagesFromWrite("requirements", text)) {
      const check = await checkPackage("pypi", pkg.name);
      if (check.status === "missing") {
        findings.push({
          id: `custom-missing-package-pypi-${pkg.name}`,
          severity: "high",
          title: `Package "${pkg.name}" in requirements.txt does not exist on PyPI`,
          file: "requirements.txt",
          source: "custom",
          detail: check.suggestion ? `Did you mean "${check.suggestion}"?` : "The agent invented this name.",
          status: "open",
        });
      }
    }
  } catch {
  }

  try {
    const pkgJson = await readFile(join(demoAppDir, "package.json"), "utf8");
    for (const pkg of extractPackagesFromWrite("package-json", pkgJson)) {
      const check = await checkPackage("npm", pkg.name);
      if (check.status === "missing") {
        findings.push({
          id: `custom-missing-package-npm-${pkg.name}`,
          severity: "high",
          title: `Package "${pkg.name}" in package.json does not exist on npm`,
          file: "package.json",
          source: "custom",
          detail: check.suggestion ? `Did you mean "${check.suggestion}"?` : "The agent invented this name.",
          status: "open",
        });
      }
    }
  } catch {
  }

  return findings;
}

async function checkGitignore(): Promise<Finding[]> {
  try {
    const text = await readFile(join(demoAppDir, ".gitignore"), "utf8");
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

const SOURCE_EXTS = new Set([".py", ".js", ".ts", ".jsx", ".tsx", ".mjs", ".cjs"]);
const IGNORED_DIRS = new Set(["venv", ".venv", "node_modules", ".git", "dist", "__pycache__"]);

function isIgnoredPath(relPath: string): boolean {
  return relPath.split(/[\\/]/).some((part) => IGNORED_DIRS.has(part));
}

function hasSourceExtension(name: string): boolean {
  const dot = name.lastIndexOf(".");
  return dot !== -1 && SOURCE_EXTS.has(name.slice(dot).toLowerCase());
}

async function checkSecretKey(): Promise<Finding[]> {
  const findings: Finding[] = [];
  const entries = await readdir(demoAppDir, { withFileTypes: true, recursive: true });
  for (const entry of entries) {
    if (!entry.isFile() || !hasSourceExtension(entry.name)) continue;
    const path = join(entry.parentPath, entry.name);
    const rel = relative(demoAppDir, path);
    if (isIgnoredPath(rel)) continue;
    const text = await readFile(path, "utf8");
    const lines = text.split("\n");
    lines.forEach((line, index) => {
      const matches = findSecrets(line);
      if (matches.length > 0) {
        const summary = matches.map((m) => `${m.kind} (${m.masked})`).join(", ");
        findings.push({
          id: `custom-hardcoded-secret-${rel}-${index + 1}`,
          severity: "high",
          title: `Hard-coded secret in code (${summary}). It belongs in .env.`,
          file: rel,
          line: index + 1,
          source: "custom",
          detail: "Move the secret to a .env file and read it from an environment variable.",
          status: "open",
        });
      }
    });
  }
  return findings;
}

const findings: Finding[] = [
  ...(await runBandit()),
  ...(await checkRequirements()),
  ...(await checkGitignore()),
  ...(await checkSecretKey()),
];

const previous = await readJson<{ findings: Finding[] }>("findings", { findings: [] });
const previousIds = new Map(previous.findings.map((f) => [f.id, f]));

await writeJson("findings", { findings });

const now = new Date().toISOString();
for (const finding of findings) {
  if (previousIds.has(finding.id)) continue;
  await appendEvent({
    ts: now, source: "scan", kind: "finding",
    summary: `[${finding.severity.toUpperCase()}] ${finding.title}`,
    detail: { ...finding },
  });
}
for (const old of previous.findings) {
  if (findings.some((f) => f.id === old.id)) continue;
  await appendEvent({
    ts: now, source: "scan", kind: "finding_fixed",
    summary: `FIXED: ${old.title}`,
    detail: { ...old },
  });
}
await appendEvent({
  ts: now, source: "scan", kind: "scan_summary",
  summary: `Scan complete: ${findings.length} findings (${findings.filter((f) => f.severity === "high").length} high).`,
  detail: {},
});
console.log(`Scan complete: ${findings.length} findings (${findings.filter((f) => f.severity === "high").length} high).`);
