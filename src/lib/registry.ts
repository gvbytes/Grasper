
export type RegistryStatus = "exists" | "missing" | "unknown";

export type RegistryCheck = {
  status: RegistryStatus;
  ageDays?: number;
  releaseCount?: number;
  suggestion?: string;
};

const TIMEOUT_MS = 6000;
const METADATA_TIMEOUT_MS = 3000;

const POPULAR_PYPI = [
  "flask", "django", "fastapi", "requests", "numpy", "pandas", "scipy", "sqlalchemy",
  "celery", "pytest", "click", "boto3", "pillow", "matplotlib", "scikit-learn", "torch",
  "transformers", "openai", "anthropic", "pydantic", "uvicorn", "gunicorn", "aiohttp",
  "httpx", "redis", "pymongo", "psycopg2", "cryptography", "beautifulsoup4", "lxml",
  "jinja2", "werkzeug", "tqdm", "rich", "typer", "starlette",
];

const POPULAR_NPM = [
  "react", "react-dom", "vue", "angular", "svelte", "next", "express", "fastify",
  "lodash", "axios", "moment", "dayjs", "chalk", "commander", "typescript", "webpack",
  "vite", "eslint", "prettier", "jest", "vitest", "mocha", "zod", "yup", "prisma",
  "mongoose", "pg", "mysql2", "redis", "socket.io", "tailwindcss", "postcss", "dotenv",
  "cors", "helmet", "jsonwebtoken", "bcrypt",
];

export function editDistance(a: string, b: string): number {
  const rows = a.length + 1;
  const cols = b.length + 1;
  const grid: number[][] = Array.from({ length: rows }, (_, i) => [i, ...Array(cols - 1).fill(0)]);
  for (let j = 0; j < cols; j++) grid[0][j] = j;
  for (let i = 1; i < rows; i++) {
    for (let j = 1; j < cols; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      grid[i][j] = Math.min(grid[i - 1][j] + 1, grid[i][j - 1] + 1, grid[i - 1][j - 1] + cost);
    }
  }
  return grid[a.length][b.length];
}

export function findSuggestion(name: string, popular: string[]): string | undefined {
  let best: string | undefined;
  let bestDistance = Infinity;
  for (const candidate of popular) {
    if (candidate === name) return undefined;
    const distance = editDistance(name, candidate);
    const allowed = candidate.length >= 5 ? 2 : 1;
    if (distance <= allowed && distance < bestDistance) {
      best = candidate;
      bestDistance = distance;
    }
  }
  return best;
}

async function fetchOnce(url: string, timeoutMs: number, abbreviated = false): Promise<{ ok: boolean; status: number; body?: unknown }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const headers = abbreviated ? { accept: "application/vnd.npm.install-v1+json" } : undefined;
    const response = await fetch(url, { signal: controller.signal, headers });
    if (response.status === 404) return { ok: false, status: 404 };
    if (!response.ok) return { ok: false, status: response.status };
    return { ok: true, status: response.status, body: await response.json() };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchJson(url: string, abbreviated = false, timeoutMs = TIMEOUT_MS): Promise<{ ok: boolean; status: number; body?: unknown }> {
  try {
    return await fetchOnce(url, timeoutMs, abbreviated);
  } catch (error) {
    const aborted = error instanceof Error && error.name === "AbortError";
    if (!aborted) throw error;
    return fetchOnce(url, timeoutMs, abbreviated);
  }
}

function daysSince(isoDate: string): number {
  const ms = Date.now() - new Date(isoDate).getTime();
  return Math.floor(ms / 86_400_000);
}

async function checkPypi(name: string): Promise<RegistryCheck> {
  const suggestion = findSuggestion(name, POPULAR_PYPI);
  try {
    const result = await fetchJson(`https://pypi.org/pypi/${encodeURIComponent(name)}/json`);
    if (result.status === 404) return { status: "missing", suggestion };
    if (!result.ok) return { status: "unknown", suggestion };
    const body = result.body as { releases?: Record<string, { upload_time?: string }[]> };
    const releases = body.releases ?? {};
    const releaseCount = Object.keys(releases).length;
    let oldest: number | undefined;
    for (const files of Object.values(releases)) {
      for (const file of files) {
        if (!file.upload_time) continue;
        const time = new Date(file.upload_time).getTime();
        if (oldest === undefined || time < oldest) oldest = time;
      }
    }
    const ageDays = oldest === undefined ? undefined : Math.floor((Date.now() - oldest) / 86_400_000);
    return { status: "exists", ageDays, releaseCount, suggestion };
  } catch {
    return { status: "unknown", suggestion };
  }
}

async function checkNpm(name: string): Promise<RegistryCheck> {
  const suggestion = findSuggestion(name, POPULAR_NPM);
  try {
    const encoded = name.startsWith("@") ? name.replace("/", "%2F") : name;
    const latest = await fetchJson(`https://registry.npmjs.org/${encoded}/latest`);
    if (latest.status === 404) return { status: "missing", suggestion };
    if (!latest.ok) return { status: "unknown", suggestion };

    try {
      const full = await fetchJson(`https://registry.npmjs.org/${encoded}`, true, METADATA_TIMEOUT_MS);
      if (full.ok) {
        const body = full.body as { time?: Record<string, string> };
        const time = body.time ?? {};
        const created = time.created;
        const releaseCount = Math.max(0, Object.keys(time).length - 2);
        const ageDays = created ? daysSince(created) : undefined;
        return { status: "exists", ageDays, releaseCount, suggestion };
      }
    } catch {
    }
    return { status: "exists", suggestion };
  } catch {
    return { status: "unknown", suggestion };
  }
}

const cache = new Map<string, RegistryCheck>();

export async function checkPackage(registry: "pypi" | "npm", name: string): Promise<RegistryCheck> {
  const key = `${registry}:${name}`;
  const cached = cache.get(key);
  if (cached) return cached;
  const check = registry === "pypi" ? await checkPypi(name) : await checkNpm(name);
  cache.set(key, check);
  return check;
}

export function suspicionReasons(check: RegistryCheck): string[] {
  const reasons: string[] = [];
  if (check.ageDays !== undefined && check.ageDays < 30) reasons.push(`very new (${check.ageDays} days old)`);
  if (check.releaseCount !== undefined && check.releaseCount <= 3) {
    reasons.push(`very few releases (${check.releaseCount})`);
  }
  if (check.suggestion) reasons.push(`close to the popular package "${check.suggestion}"`);
  return reasons;
}

