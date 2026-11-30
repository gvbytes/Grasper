// src/lib/registry.ts
var TIMEOUT_MS = 6e3;
var METADATA_TIMEOUT_MS = 3e3;
var APP_TIMEOUT_MS = 1500;
var NEW_PACKAGE_DAYS = 30;
var FEW_RELEASES = 2;
var LOW_WEEKLY_DOWNLOADS = 1e3;
var appMode = false;
function enableAppMode() {
  appMode = true;
}
function computeSignals(meta) {
  const signals = [];
  if (meta.ageDays !== void 0 && meta.ageDays < NEW_PACKAGE_DAYS) {
    signals.push(`very new (${meta.ageDays} days old)`);
  }
  if (meta.releaseCount !== void 0 && meta.releaseCount <= FEW_RELEASES) {
    signals.push(`very few releases (${meta.releaseCount})`);
  }
  if (meta.weeklyDownloads !== void 0 && meta.weeklyDownloads < LOW_WEEKLY_DOWNLOADS) {
    signals.push(`low downloads (${meta.weeklyDownloads} per week)`);
  }
  if (meta.hasInstallScript === true) {
    signals.push("install scripts (preinstall/postinstall)");
  }
  if (meta.hasLinks === false) {
    signals.push("no homepage or repository");
  }
  if (meta.suggestion) {
    signals.push(`near-typo of "${meta.suggestion}"`);
  }
  return signals;
}
function riskAction(signals) {
  if (signals.length >= 2) return "block";
  if (signals.length === 1) return "warn";
  return "allow";
}
var POPULAR_PYPI = [
  "flask",
  "django",
  "fastapi",
  "requests",
  "numpy",
  "pandas",
  "scipy",
  "sqlalchemy",
  "celery",
  "pytest",
  "click",
  "boto3",
  "pillow",
  "matplotlib",
  "scikit-learn",
  "torch",
  "transformers",
  "openai",
  "anthropic",
  "pydantic",
  "uvicorn",
  "gunicorn",
  "aiohttp",
  "httpx",
  "redis",
  "pymongo",
  "psycopg2",
  "cryptography",
  "beautifulsoup4",
  "lxml",
  "jinja2",
  "werkzeug",
  "tqdm",
  "rich",
  "typer",
  "starlette"
];
var POPULAR_NPM = [
  "react",
  "react-dom",
  "vue",
  "angular",
  "svelte",
  "next",
  "express",
  "fastify",
  "lodash",
  "axios",
  "moment",
  "dayjs",
  "chalk",
  "commander",
  "typescript",
  "webpack",
  "vite",
  "eslint",
  "prettier",
  "jest",
  "vitest",
  "mocha",
  "zod",
  "yup",
  "prisma",
  "mongoose",
  "pg",
  "mysql2",
  "redis",
  "socket.io",
  "tailwindcss",
  "postcss",
  "dotenv",
  "cors",
  "helmet",
  "jsonwebtoken",
  "bcrypt"
];
function editDistance(a, b) {
  const rows = a.length + 1;
  const cols = b.length + 1;
  const grid = Array.from({ length: rows }, (_, i) => [i, ...Array(cols - 1).fill(0)]);
  for (let j = 0; j < cols; j++) grid[0][j] = j;
  for (let i = 1; i < rows; i++) {
    for (let j = 1; j < cols; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      grid[i][j] = Math.min(grid[i - 1][j] + 1, grid[i][j - 1] + 1, grid[i - 1][j - 1] + cost);
    }
  }
  return grid[a.length][b.length];
}
function findSuggestion(name, popular) {
  let best;
  let bestDistance = Infinity;
  for (const candidate of popular) {
    if (candidate === name) return void 0;
    const distance = editDistance(name, candidate);
    const allowed = candidate.length >= 5 ? 2 : 1;
    if (distance <= allowed && distance < bestDistance) {
      best = candidate;
      bestDistance = distance;
    }
  }
  return best;
}
async function fetchOnce(url, timeoutMs, abbreviated = false) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const headers = abbreviated ? { accept: "application/vnd.npm.install-v1+json" } : void 0;
    const response = await fetch(url, { signal: controller.signal, headers });
    if (response.status === 404) return { ok: false, status: 404 };
    if (!response.ok) return { ok: false, status: response.status };
    return { ok: true, status: response.status, body: await response.json() };
  } finally {
    clearTimeout(timer);
  }
}
async function fetchJson(url, abbreviated = false, timeoutMs) {
  const effective = appMode ? APP_TIMEOUT_MS : timeoutMs ?? TIMEOUT_MS;
  try {
    return await fetchOnce(url, effective, abbreviated);
  } catch (error) {
    if (appMode) throw error;
    const aborted = error instanceof Error && error.name === "AbortError";
    if (!aborted) throw error;
    return fetchOnce(url, effective, abbreviated);
  }
}
async function fetchStatus(url, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { signal: controller.signal });
    return response.status;
  } finally {
    clearTimeout(timer);
  }
}
async function appExists(url, suggestion) {
  try {
    const status = await fetchStatus(url, APP_TIMEOUT_MS);
    if (status === 404) return { status: "missing", suggestion, signals: [] };
    if (status >= 200 && status < 300) {
      const signals = suggestion ? computeSignals({ suggestion }) : [];
      return { status: "exists", suggestion, signals };
    }
    return { status: "unknown", suggestion, signals: [] };
  } catch {
    return { status: "unknown", suggestion, signals: [] };
  }
}
function daysSince(isoDate) {
  const ms = Date.now() - new Date(isoDate).getTime();
  return Math.floor(ms / 864e5);
}
async function pypiWeeklyDownloads(name) {
  try {
    const result = await fetchJson(`https://pypistats.org/api/packages/${encodeURIComponent(name)}/recent`);
    if (!result.ok) return void 0;
    const body = result.body;
    const week = body.data?.last_week;
    return typeof week === "number" ? week : void 0;
  } catch {
    return void 0;
  }
}
async function npmWeeklyDownloads(encoded) {
  try {
    const result = await fetchJson(`https://api.npmjs.org/downloads/point/last-week/${encoded}`);
    if (!result.ok) return void 0;
    const body = result.body;
    return typeof body.downloads === "number" ? body.downloads : void 0;
  } catch {
    return void 0;
  }
}
async function checkPypi(name) {
  const suggestion = findSuggestion(name, POPULAR_PYPI);
  if (appMode) {
    return appExists(`https://pypi.org/pypi/${encodeURIComponent(name)}/json`, suggestion);
  }
  try {
    const downloadsPromise = pypiWeeklyDownloads(name);
    const result = await fetchJson(`https://pypi.org/pypi/${encodeURIComponent(name)}/json`);
    if (result.status === 404) return { status: "missing", suggestion, signals: [] };
    if (!result.ok) return { status: "unknown", suggestion, signals: [] };
    const body = result.body;
    const releases = body.releases ?? {};
    const releaseCount = Object.keys(releases).length;
    let oldest;
    for (const files of Object.values(releases)) {
      for (const file of files) {
        if (!file.upload_time) continue;
        const time = new Date(file.upload_time).getTime();
        if (oldest === void 0 || time < oldest) oldest = time;
      }
    }
    const ageDays = oldest === void 0 ? void 0 : Math.floor((Date.now() - oldest) / 864e5);
    const info = body.info ?? {};
    const hasLinks = Boolean(
      info.home_page || info.project_url || info.project_urls && Object.keys(info.project_urls).length > 0
    );
    const weeklyDownloads = await downloadsPromise;
    const meta = { ageDays, releaseCount, weeklyDownloads, hasLinks, suggestion };
    return { status: "exists", ...meta, signals: computeSignals(meta) };
  } catch {
    return { status: "unknown", suggestion, signals: [] };
  }
}
async function checkNpm(name) {
  const suggestion = findSuggestion(name, POPULAR_NPM);
  if (appMode) {
    const encoded = name.startsWith("@") ? name.replace("/", "%2F") : name;
    return appExists(`https://registry.npmjs.org/${encoded}/latest`, suggestion);
  }
  try {
    const encoded = name.startsWith("@") ? name.replace("/", "%2F") : name;
    const latest = await fetchJson(`https://registry.npmjs.org/${encoded}/latest`);
    if (latest.status === 404) return { status: "missing", suggestion, signals: [] };
    if (!latest.ok) return { status: "unknown", suggestion, signals: [] };
    const manifest = latest.body ?? {};
    const hasInstallScript = Boolean(
      manifest.scripts && (manifest.scripts.preinstall || manifest.scripts.postinstall)
    );
    const hasLinks = Boolean(manifest.homepage || manifest.repository);
    let ageDays;
    let releaseCount;
    const downloadsPromise = npmWeeklyDownloads(encoded);
    try {
      const full = await fetchJson(`https://registry.npmjs.org/${encoded}`, true, METADATA_TIMEOUT_MS);
      if (full.ok) {
        const body = full.body;
        const time = body.time ?? {};
        const created = time.created;
        ageDays = created ? daysSince(created) : void 0;
        releaseCount = body.versions ? Object.keys(body.versions).length : Math.max(0, Object.keys(time).length - 2);
      }
    } catch {
    }
    const weeklyDownloads = await downloadsPromise;
    const meta = { ageDays, releaseCount, weeklyDownloads, hasInstallScript, hasLinks, suggestion };
    return { status: "exists", ...meta, signals: computeSignals(meta) };
  } catch {
    return { status: "unknown", suggestion, signals: [] };
  }
}
var cache = /* @__PURE__ */ new Map();
async function checkPackage(registry, name) {
  const key = `${registry}:${name}`;
  const cached = cache.get(key);
  if (cached) return cached;
  const check = registry === "pypi" ? await checkPypi(name) : await checkNpm(name);
  cache.set(key, check);
  return check;
}

// src/lib/store.ts
import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
var projectRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
var dataDir = process.env.GRASPER_DATA_DIR ?? join(homedir(), ".grasper", "data");
var snapshotDir = join(dirname(dataDir), "data-snapshot");
var demoAppDir = process.env.GRASPER_APP_DIR ?? join(projectRoot, "demo-app");
var eventsPath = join(dataDir, "events.jsonl");
async function appendEvent(event) {
  try {
    await mkdir(dataDir, { recursive: true });
    await appendFile(eventsPath, JSON.stringify(event) + "\n", "utf8");
  } catch (error) {
    console.error("[store] appendEvent failed:", error);
  }
}

// src/lib/install-parser.ts
function extractCommandStrings(input) {
  if (typeof input === "string") return [input];
  if (Array.isArray(input)) {
    return input.flatMap((item) => extractCommandStrings(item));
  }
  if (input && typeof input === "object") {
    const record = input;
    if (Array.isArray(record.commands)) return record.commands.flatMap((c) => extractCommandStrings(c));
    if (typeof record.commands === "string") return [record.commands];
    if (typeof record.command === "string") {
      const args = Array.isArray(record.args) ? record.args.join(" ") : "";
      return [args ? `${record.command} ${args}` : record.command];
    }
    if (typeof record.cmd === "string") return [record.cmd];
  }
  return [];
}
function splitSegments(command) {
  return command.split(/&&|\|\||[;|]/).map((part) => part.trim()).filter(Boolean);
}
function cleanName(token) {
  return token.split(/[=<>!~[\]]/)[0].trim();
}
function isFlag(token) {
  return token.startsWith("-");
}
function isRedirect(token) {
  return /^(\d*|&)[<>]/.test(token);
}
function redirectTakesNext(token) {
  return /^(\d*|&)?(<|>{1,2})$/.test(token);
}
function normalizePypi(name) {
  return name.toLowerCase().replace(/[-_.]+/g, "-");
}
var VALUE_FLAGS = /* @__PURE__ */ new Set([
  "-r",
  "--requirement",
  "-c",
  "--constraint",
  "-e",
  "--editable",
  "-i",
  "--index-url",
  "--extra-index-url",
  "-f",
  "--find-links",
  "-t",
  "--target",
  "-d",
  "--download",
  "--prefix",
  "--root",
  "--registry",
  "--cache-dir",
  "--proxy",
  "-p",
  "--package"
]);
function stripQuotes(token) {
  if (token.length >= 2) {
    const first = token[0];
    const last = token[token.length - 1];
    if (first === "'" && last === "'" || first === '"' && last === '"') {
      return token.slice(1, -1);
    }
  }
  return token;
}
function collectPackages(words, raw, registry) {
  const found = [];
  for (let i = 0; i < words.length; i++) {
    const word = stripQuotes(words[i]);
    if (isRedirect(word)) {
      if (redirectTakesNext(word)) i++;
      continue;
    }
    if (isFlag(word)) {
      if (!word.includes("=") && VALUE_FLAGS.has(word)) i++;
      continue;
    }
    if (word.endsWith(".txt") || word.endsWith(".in")) continue;
    let name;
    if (registry === "npm") {
      name = word.startsWith("@") ? word : word.split("@")[0];
    } else {
      name = cleanName(word);
    }
    name = cleanName(name);
    if (!name) continue;
    found.push({ registry, name: registry === "pypi" ? normalizePypi(name) : name.toLowerCase(), raw });
  }
  return found;
}
function programName(word) {
  const base = stripQuotes(word).split("/").pop() ?? "";
  if (/^pip\d*(\.\d+)?$/.test(base)) return "pip";
  if (/^python\d*(\.\d+)?$/.test(base)) return "python";
  return base;
}
function stripPrefixes(words) {
  let i = 0;
  while (i < words.length && (words[i] === "sudo" || words[i] === "env" || /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[i]))) i++;
  return words.slice(i);
}
function afterInstall(words, start) {
  for (let i = start; i < words.length; i++) {
    if (words[i] === "install") return words.slice(i + 1);
    if (!isFlag(words[i])) return null;
    if (!words[i].includes("=") && VALUE_FLAGS.has(words[i])) i++;
  }
  return null;
}
function parseSegment(segment) {
  const words = stripPrefixes(segment.split(/\s+/).filter(Boolean));
  if (words.length === 0) return [];
  const program = programName(words[0]);
  let pipWords = null;
  if (program === "pip") {
    pipWords = afterInstall(words, 1);
  } else if (program === "python" && words[1] === "-m" && words[2] === "pip") {
    pipWords = afterInstall(words, 3);
  }
  if (pipWords) return collectPackages(pipWords, segment, "pypi");
  if (program === "uv" && words[1] === "pip" && words[2] === "install") {
    return collectPackages(words.slice(3), segment, "pypi");
  }
  if (program === "uv" && words[1] === "add") {
    return collectPackages(words.slice(2), segment, "pypi");
  }
  if (program === "poetry" && words[1] === "add") {
    return collectPackages(words.slice(2), segment, "pypi");
  }
  if (program === "pipenv" && words[1] === "install") {
    return collectPackages(words.slice(2), segment, "pypi");
  }
  if (program === "npm") {
    const npmWords = words[1] === "i" ? words.slice(2) : afterInstall(words, 1);
    if (npmWords) return collectPackages(npmWords, segment, "npm");
  }
  if (program === "bun") {
    const bunWords = words[1] === "add" ? words.slice(2) : afterInstall(words, 1);
    if (bunWords) return collectPackages(bunWords, segment, "npm");
  }
  if ((program === "pnpm" || program === "yarn") && words[1] === "add") {
    return collectPackages(words.slice(2), segment, "npm");
  }
  if (program === "npx" || program === "bunx") return parseNpxStyle(words, 1, segment);
  if (program === "pnpm" && words[1] === "dlx") return parseNpxStyle(words, 2, segment);
  return [];
}
function parseNpxStyle(words, startIndex, raw) {
  for (let i = startIndex; i < words.length; i++) {
    const word = stripQuotes(words[i]);
    if (isFlag(word)) {
      if (!word.includes("=") && VALUE_FLAGS.has(word)) i++;
      continue;
    }
    const name = cleanName(word.startsWith("@") ? word : word.split("@")[0]);
    if (!name) return [];
    return [{ registry: "npm", name: name.toLowerCase(), raw }];
  }
  return [];
}
function findInstalls(input) {
  const commands = extractCommandStrings(input);
  return commands.flatMap((command) => splitSegments(command).flatMap(parseSegment));
}
function hasCurlPipeSh(input) {
  return extractCommandStrings(input).some(
    (command) => /\b(curl|wget)\b[^|]*\|\s*(sudo\s+)?((ba|z|da|k)?sh|python\d*|node|perl)\b/.test(command)
  );
}
function hasDestructiveRm(input) {
  return extractCommandStrings(input).some(
    (command) => splitSegments(command).some((seg) => {
      const cleaned = seg.replace(/^(sudo\s+|env\s+)+/, "").trim();
      if (!/^rm\s+/.test(cleaned)) return false;
      const hasRecursiveForce = /(?:^|\s)-[a-zA-Z]*r[a-zA-Z]*f|\s-[a-zA-Z]*f[a-zA-Z]*r|--recursive\b/.test(cleaned);
      if (!hasRecursiveForce) return false;
      return /(?:^|\s)(\/\*?|\~\/?\*?|\$HOME\/?\*?|\$\{HOME\}\/?\*?)(\s|$)/.test(cleaned);
    })
  );
}

// src/lib/requirements.ts
import { readFile as readFile2 } from "node:fs/promises";
import { isAbsolute, join as join2, resolve } from "node:path";
function findRequirementRefs(input, baseDir) {
  const refs = [];
  for (const command of extractCommandStrings(input)) {
    let cwd = baseDir;
    for (const segment of splitSegments(command)) {
      const cdMatch = /^cd\s+(['"]?)([^'"]+)\1$/.exec(segment.trim());
      if (cdMatch) {
        cwd = resolve(cwd, cdMatch[2]);
        continue;
      }
      for (const file of requirementFilesInSegment(segment)) {
        refs.push({ path: isAbsolute(file) ? file : join2(cwd, file) });
      }
    }
  }
  return refs;
}
function requirementFilesInSegment(segment) {
  let words = segment.split(/\s+/).filter(Boolean);
  while (words.length > 0 && (words[0] === "sudo" || words[0] === "env" || /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0]))) {
    words = words.slice(1);
  }
  if (words.length === 0) return [];
  const bin = stripQuotes(words[0]).split("/").pop() ?? "";
  let start = -1;
  if (/^pip\d*(\.\d+)?$/.test(bin)) {
    const idx = words.indexOf("install", 1);
    if (idx !== -1) start = idx + 1;
  } else if (/^python\d*(\.\d+)?$/.test(bin) && words[1] === "-m" && words[2] === "pip") {
    const idx = words.indexOf("install", 3);
    if (idx !== -1) start = idx + 1;
  } else if (bin === "uv" && words[1] === "pip" && words[2] === "install") {
    start = 3;
  }
  if (start === -1) return [];
  const files = [];
  for (let i = start; i < words.length; i++) {
    const word = stripQuotes(words[i]);
    if (word === "-r" || word === "--requirement") {
      const next = words[i + 1];
      if (next) {
        files.push(stripQuotes(next));
        i++;
      }
    } else if (word.startsWith("--requirement=")) {
      files.push(word.slice("--requirement=".length));
    }
  }
  return files;
}
function normalizePypiName(name) {
  return name.toLowerCase().replace(/[-_.]+/g, "-");
}
var VALID_NAME = /^[a-z0-9][a-z0-9._@/-]*$/i;
function parseRequirementNames(text) {
  const names = /* @__PURE__ */ new Set();
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith("-")) continue;
    const name = trimmed.split(/[=<>!~;\s[(]/)[0].replace(/^["']+|["']+$/g, "");
    if (name && VALID_NAME.test(name)) names.add(normalizePypiName(name));
  }
  return [...names];
}
function dependencyFileKind(path) {
  const base = ((path ?? "").split("/").pop() ?? "").toLowerCase();
  if (base === "requirements.txt" || base === "requirements.in" || /^requirements[\w.-]*\.(txt|in)$/.test(base)) {
    return "requirements";
  }
  if (base === "package.json") return "package-json";
  if (base === "pyproject.toml" || base === "pipfile") return "pyproject";
  return void 0;
}
function extractPackagesFromWrite(kind, content) {
  if (kind === "requirements") {
    return parseRequirementNames(content).map((name) => ({ registry: "pypi", name }));
  }
  if (kind === "package-json") {
    const deps = /* @__PURE__ */ new Set();
    try {
      const parsed = JSON.parse(content);
      for (const key of ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"]) {
        const section = parsed[key];
        if (section && typeof section === "object") {
          for (const name of Object.keys(section)) deps.add(name);
        }
      }
    } catch {
      for (const match of content.matchAll(/"(?:devDependencies|dependencies|optionalDependencies|peerDependencies)"\s*:\s*\{([^}]*)\}/g)) {
        for (const keyMatch of match[1].matchAll(/"([^"]+)"\s*:/g)) deps.add(keyMatch[1]);
      }
    }
    return [...deps].filter((name) => VALID_NAME.test(name)).map((name) => ({ registry: "npm", name: name.toLowerCase() }));
  }
  const names = /* @__PURE__ */ new Set();
  for (const match of content.matchAll(/([a-z-]*dependencies)\s*=\s*\[([^\]]*)\]/gi)) {
    for (const item of match[2].split(",")) {
      const name = item.trim().split(/[=<>!~;\s(]/)[0].replace(/^["']+|["']+$/g, "");
      if (name && VALID_NAME.test(name)) names.add(normalizePypiName(name));
    }
  }
  const poetry = /\[tool\.poetry\.dependencies\]([\s\S]*?)(?=\n\[|$)/.exec(content);
  if (poetry) {
    for (const line of poetry[1].split("\n")) {
      const name = line.split("=")[0].trim().replace(/^["']+|["']+$/g, "");
      if (name && VALID_NAME.test(name)) names.add(normalizePypiName(name));
    }
  }
  return [...names].map((name) => ({ registry: "pypi", name }));
}
async function readRequirementFile(path) {
  try {
    return await readFile2(path, "utf8");
  } catch {
    return null;
  }
}

// src/lib/secrets.ts
var PLACEHOLDERS = /* @__PURE__ */ new Set([
  "changeme",
  "change-me",
  "your-key-here",
  "your_api_key",
  "your-api-key",
  "example",
  "example-key",
  "placeholder",
  "xxxx",
  "xxxxxxxx",
  "test",
  "dummy",
  "sample",
  "todo",
  "none",
  "null",
  "secret"
]);
var KEY_PATTERNS = [
  { kind: "anthropic_key", regex: /sk-ant-[a-zA-Z0-9_-]{20,}/g },
  { kind: "openai_key", regex: /sk-(?:proj-)?[a-zA-Z0-9_-]{20,}/g },
  { kind: "google_api_key", regex: /AIza[0-9A-Za-z_-]{35}/g },
  { kind: "stripe_key", regex: /[sr]k_(?:live|test)_[0-9a-zA-Z]{16,}/g },
  { kind: "aws_access_key", regex: /AKIA[0-9A-Z]{16}/g },
  { kind: "github_token", regex: /gh[pousr]_[a-zA-Z0-9]{20,}/g },
  { kind: "slack_token", regex: /xox[baprs]-[0-9a-zA-Z-]{10,}/g },
  { kind: "hf_token", regex: /hf_[a-zA-Z0-9]{20,}/g },
  { kind: "pypi_token", regex: /pypi-[a-zA-Z0-9_-]{20,}/g },
  { kind: "npm_token", regex: /npm_[a-zA-Z0-9]{20,}/g },
  { kind: "db_url_password", regex: /(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis):\/\/[^:\s"']+:([^@\s"']+)@[a-zA-Z0-9.-]+/g },
  { kind: "private_key", regex: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/g }
];
var ASSIGNMENT_REGEX = /[a-z0-9_]*(?:api[-_]?key|secret|token|password|passwd)[a-z0-9_]*\s*[:=]\s*["']([^"']{8,})["']/gi;
function maskSecret(value) {
  if (value.length <= 4) return "****";
  return `${value.slice(0, 4)}****`;
}
function isPlaceholder(value) {
  const lowered = value.toLowerCase().replace(/[_\s]/g, "-");
  if (PLACEHOLDERS.has(lowered)) return true;
  if (/^(.)\1+$/.test(value)) return true;
  if (/^(process\.env|os\.environ|env\(|getenv)/.test(value)) return true;
  if (/^(\$?\{[^}]+\}|<[^>]+>|%\([^)]+\)s)$/.test(value.trim())) return true;
  return false;
}
function isEnvFile(path) {
  if (!path) return false;
  const base = path.split("/").pop() ?? "";
  return base === ".env" || base.startsWith(".env.");
}
function findSecrets(text) {
  const matches = [];
  const seenValues = /* @__PURE__ */ new Set();
  for (const { kind, regex } of KEY_PATTERNS) {
    for (const match of text.matchAll(regex)) {
      const raw = match[1] ?? match[0];
      if (kind === "db_url_password" && isPlaceholder(raw)) continue;
      if (seenValues.has(raw)) continue;
      seenValues.add(raw);
      matches.push({ kind, masked: maskSecret(raw) });
    }
  }
  for (const match of text.matchAll(ASSIGNMENT_REGEX)) {
    const value = match[1];
    if (isPlaceholder(value) || seenValues.has(value)) continue;
    seenValues.add(value);
    const name = match[0].split(/[:=]/)[0].trim();
    matches.push({ kind: "assignment", masked: `${name} = "${maskSecret(value)}"` });
  }
  return matches;
}

// src/plugin/guard.ts
function packageKey(install) {
  return `${install.registry}:${install.name}`;
}
function hasDecisionFor(state, install) {
  return state.decisions.some(
    (decision) => decision.packageName === install.name || decision.choice.toLowerCase().includes(install.name)
  );
}
async function evaluateInstall(install, state, events) {
  const warnings = [];
  const check = await checkPackage(install.registry, install.name);
  if (check.status === "missing") {
    const hint = check.suggestion ? ` Did you mean "${check.suggestion}"?` : "";
    const reason = `Grasper blocked this install: "${install.name}" does not exist on ${install.registry === "pypi" ? "PyPI" : "npm"}.${hint} AI agents sometimes invent package names. Pick a real, existing package instead.`;
    events.push({
      ts: (/* @__PURE__ */ new Date()).toISOString(),
      source: "guard",
      kind: "block",
      summary: `BLOCKED install of "${install.name}": not on ${install.registry}`,
      detail: { registry: install.registry, package: install.name, suggestion: check.suggestion }
    });
    return { blockReason: reason, warnings };
  }
  if (check.status === "unknown") {
    const warning = `Grasper warning: could not reach the ${install.registry} registry to verify "${install.name}". Allowed, but double-check this package name.`;
    warnings.push(warning);
    events.push({
      ts: (/* @__PURE__ */ new Date()).toISOString(),
      source: "guard",
      kind: "warn",
      summary: `WARNING: registry unreachable while checking "${install.name}"`,
      detail: { registry: install.registry, package: install.name }
    });
  } else {
    const signals = check.signals;
    const action = riskAction(signals);
    if (action === "block") {
      const reason = `Grasper blocked this install: "${install.name}" exists but shows ${signals.length} risk signals: ${signals.join("; ")}. Fake or hijacked packages often look like this. Pick a well-known package instead.`;
      events.push({
        ts: (/* @__PURE__ */ new Date()).toISOString(),
        source: "guard",
        kind: "block",
        summary: `BLOCKED install of "${install.name}": ${signals.join("; ")}`,
        detail: { registry: install.registry, package: install.name, signals }
      });
      return { blockReason: reason, warnings };
    }
    if (action === "warn") {
      const warning = `Grasper warning: "${install.name}" shows one risk signal: ${signals[0]}.`;
      warnings.push(warning);
      events.push({
        ts: (/* @__PURE__ */ new Date()).toISOString(),
        source: "guard",
        kind: "warn",
        summary: `WARNING: package "${install.name}": ${signals[0]}`,
        detail: { registry: install.registry, package: install.name, signals }
      });
    }
  }
  if (!hasDecisionFor(state, install)) {
    const key = packageKey(install);
    if (!state.nagged.has(key)) {
      state.nagged.add(key);
      const reason = `Grasper needs a reason first: call log_decision with topic "package", choice "${install.name}", and why you chose it. Then retry the install.`;
      events.push({
        ts: (/* @__PURE__ */ new Date()).toISOString(),
        source: "guard",
        kind: "block",
        summary: `BLOCKED install of "${install.name}": call log_decision first`,
        detail: { registry: install.registry, package: install.name, enforcement: "log_decision" }
      });
      return { blockReason: reason, warnings };
    }
    const inferred = {
      topic: "package",
      choice: install.name,
      reason: "reason not stated",
      inferred: true,
      packageName: install.name
    };
    state.decisions.push(inferred);
    events.push({
      ts: (/* @__PURE__ */ new Date()).toISOString(),
      source: "guard",
      kind: "decision",
      summary: `Decision (inferred): install ${install.name} \u2014 reason not stated`,
      detail: { ...inferred }
    });
  }
  return { warnings };
}
async function evaluateRunCommands(input, state, baseDir = process.cwd()) {
  const events = [];
  const warnings = [];
  if (hasCurlPipeSh(input)) {
    const reason = "Grasper blocked this command: piping curl/wget into a shell or interpreter runs unknown code. Download the script, read it, then run it.";
    events.push({
      ts: (/* @__PURE__ */ new Date()).toISOString(),
      source: "guard",
      kind: "block",
      summary: "BLOCKED curl|sh command",
      detail: {}
    });
    return { action: "block", reason, warnings, events };
  }
  if (hasDestructiveRm(input)) {
    const reason = "Grasper blocked this command: recursive rm targeting root (/) or home (~/$HOME) can wipe the machine.";
    events.push({
      ts: (/* @__PURE__ */ new Date()).toISOString(),
      source: "guard",
      kind: "block",
      summary: "BLOCKED destructive rm command",
      detail: {}
    });
    return { action: "block", reason, warnings, events };
  }
  const installs = findInstalls(input);
  for (const install of installs) {
    const verdict = await evaluateInstall(install, state, events);
    warnings.push(...verdict.warnings);
    if (verdict.blockReason) {
      return { action: "block", reason: verdict.blockReason, warnings, events };
    }
  }
  for (const ref of findRequirementRefs(input, baseDir)) {
    const text = await readRequirementFile(ref.path);
    if (text === null) {
      const warning = `Grasper warning: could not read the requirements file "${ref.path}". Allowed, but check its package names yourself.`;
      warnings.push(warning);
      events.push({
        ts: (/* @__PURE__ */ new Date()).toISOString(),
        source: "guard",
        kind: "warn",
        summary: `WARNING: could not read requirements file "${ref.path}"`,
        detail: { file: ref.path }
      });
      continue;
    }
    for (const name of parseRequirementNames(text)) {
      const check = await checkPackage("pypi", name);
      if (check.status === "missing") {
        const hint = check.suggestion ? ` Did you mean "${check.suggestion}"?` : "";
        const reason = `Grasper blocked this install: the requirements file "${ref.path}" lists "${name}", which does not exist on PyPI.${hint} Fix the file: remove or replace the invented package name.`;
        events.push({
          ts: (/* @__PURE__ */ new Date()).toISOString(),
          source: "guard",
          kind: "block",
          summary: `BLOCKED install: requirements file lists missing package "${name}"`,
          detail: { file: ref.path, package: name, registry: "pypi", suggestion: check.suggestion }
        });
        return { action: "block", reason, warnings, events };
      }
    }
  }
  return { action: "allow", warnings, events };
}
function extractWrite(input) {
  if (!input || typeof input !== "object") {
    return { text: typeof input === "string" ? input : "", isPatch: false };
  }
  const record = input;
  if (typeof record.new_text === "string") {
    return {
      path: typeof record.path === "string" ? record.path : void 0,
      text: record.new_text,
      isPatch: false
    };
  }
  if (typeof record.input === "string") {
    const pathMatch = /\*\*\*\s*(?:Add|Update) File:\s*(\S+)/.exec(record.input);
    return { path: pathMatch?.[1], text: record.input, isPatch: true };
  }
  return { text: "", isPatch: false };
}
function fileName(path) {
  return (path ?? "").split("/").pop() ?? "(unknown file)";
}
function addedPatchLines(patch) {
  return patch.split("\n").filter((line) => line.startsWith("+") && !line.startsWith("+++")).map((line) => line.slice(1)).join("\n");
}
async function evaluateFileWrite(input) {
  const events = [];
  const warnings = [];
  const { path, text, isPatch } = extractWrite(input);
  const kind = dependencyFileKind(path);
  if (kind && text) {
    const content = isPatch ? addedPatchLines(text) : text;
    const packages = extractPackagesFromWrite(kind, content);
    for (const pkg of packages) {
      const check = await checkPackage(pkg.registry, pkg.name);
      if (check.status === "missing") {
        const registryName = pkg.registry === "pypi" ? "PyPI" : "npm";
        const reason2 = `Grasper blocked this file write: it adds "${pkg.name}" to ${fileName(path)}, but that package does not exist on ${registryName}. AI agents sometimes invent package names. Pick a real, existing package.`;
        events.push({
          ts: (/* @__PURE__ */ new Date()).toISOString(),
          source: "guard",
          kind: "block",
          summary: `BLOCKED write to ${fileName(path)}: missing package "${pkg.name}"`,
          detail: { file: fileName(path), package: pkg.name, registry: pkg.registry, suggestion: check.suggestion }
        });
        return { action: "block", reason: reason2, warnings, events };
      }
    }
  }
  if (!text || isEnvFile(path)) return { action: "allow", warnings, events };
  const matches = findSecrets(text);
  if (matches.length === 0) return { action: "allow", warnings, events };
  const kinds = matches.map((match) => `${match.kind} (${match.masked})`).join(", ");
  const reason = `Grasper blocked this file write: it contains a secret (${kinds}). Move the secret to a .env file and read it with an environment variable. Then retry.`;
  events.push({
    ts: (/* @__PURE__ */ new Date()).toISOString(),
    source: "guard",
    kind: "block",
    summary: `BLOCKED secret in file write: ${kinds}`,
    detail: { path, matches }
  });
  return { action: "block", reason, warnings, events };
}

// src/adapters/shared/guard-state-store.ts
import { mkdir as mkdir2, readFile as readFile3, rename, writeFile as writeFile2 } from "node:fs/promises";
import { join as join3 } from "node:path";
var STATE_FILE = join3(dataDir, "guard-state.json");
var MAX_DECISIONS = 200;
var MAX_NAGGED_PER_SESSION = 100;
async function readPersistedState() {
  try {
    const raw = await readFile3(STATE_FILE, "utf8");
    const parsed = JSON.parse(raw);
    return {
      decisions: Array.isArray(parsed.decisions) ? parsed.decisions : [],
      naggedBySession: parsed.naggedBySession && typeof parsed.naggedBySession === "object" ? parsed.naggedBySession : {}
    };
  } catch {
    return { decisions: [], naggedBySession: {} };
  }
}
async function writePersistedState(persisted) {
  try {
    await mkdir2(dataDir, { recursive: true });
    const tmpPath = `${STATE_FILE}.${process.pid}.${Date.now()}.tmp`;
    await writeFile2(tmpPath, JSON.stringify(persisted, null, 2), "utf8");
    await rename(tmpPath, STATE_FILE);
  } catch (error) {
    console.error("[grasper] failed to persist guard state:", error);
  }
}
async function loadGuardState(sessionId = "default") {
  const persisted = await readPersistedState();
  const naggedList = persisted.naggedBySession[sessionId] ?? [];
  return {
    decisions: [...persisted.decisions],
    nagged: new Set(naggedList)
  };
}
async function saveGuardState(state, sessionId = "default") {
  const persisted = await readPersistedState();
  persisted.decisions = state.decisions.slice(-MAX_DECISIONS);
  persisted.naggedBySession[sessionId] = Array.from(state.nagged).slice(-MAX_NAGGED_PER_SESSION);
  await writePersistedState(persisted);
}

// src/adapters/shared/hook-runner.ts
enableAppMode();
var parsedTimeout = Number(process.env.GRASPER_TIMEOUT_MS);
var HOOK_BUDGET_MS = Number.isFinite(parsedTimeout) && parsedTimeout > 0 ? parsedTimeout : 2200;
async function readStdinJson() {
  const chunks = [];
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}
async function withBudget(work, budgetMs) {
  let timer;
  const timeout = new Promise((resolve2) => {
    timer = setTimeout(() => resolve2(null), budgetMs);
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
function short(value, max) {
  try {
    return JSON.stringify(value ?? "").slice(0, max);
  } catch {
    return "(unserializable)";
  }
}
async function runCommandGuard(commands, sessionId, cwd, toolName) {
  const state = await loadGuardState(sessionId);
  const verdict = await withBudget(
    evaluateRunCommands({ commands }, state, cwd),
    HOOK_BUDGET_MS
  );
  if (verdict === null) {
    await appendEvent({
      ts: (/* @__PURE__ */ new Date()).toISOString(),
      source: "guard",
      kind: "warn",
      summary: `WARNING: could not verify ${toolName} in time. Allowed.`,
      detail: { tool: toolName, reason: "budget_exhausted" }
    });
    return {
      action: "allow",
      warnings: [
        "Grasper could not verify this call in time. It was allowed. Double-check the package names or file content yourself."
      ],
      events: []
    };
  }
  for (const event of verdict.events) {
    await appendEvent(event);
  }
  await saveGuardState(state, sessionId);
  return verdict;
}
async function runFileWriteGuard(inputs, toolName) {
  const allWarnings = [];
  for (const item of inputs) {
    const verdict = await withBudget(evaluateFileWrite(item), HOOK_BUDGET_MS);
    if (verdict === null) {
      await appendEvent({
        ts: (/* @__PURE__ */ new Date()).toISOString(),
        source: "guard",
        kind: "warn",
        summary: `WARNING: could not verify ${toolName} in time. Allowed.`,
        detail: { tool: toolName, reason: "budget_exhausted" }
      });
      allWarnings.push(
        "Grasper could not verify this call in time. It was allowed. Double-check the package names or file content yourself."
      );
      continue;
    }
    for (const event of verdict.events) {
      await appendEvent(event);
    }
    allWarnings.push(...verdict.warnings);
    if (verdict.action === "block") {
      return {
        action: "block",
        reason: verdict.reason,
        warnings: allWarnings,
        events: verdict.events
      };
    }
  }
  return { action: "allow", warnings: allWarnings, events: [] };
}
async function recordToolError(toolName, input, errorOutput) {
  await appendEvent({
    ts: (/* @__PURE__ */ new Date()).toISOString(),
    source: "guard",
    kind: "tool_error",
    summary: `Tool error in ${toolName}`,
    detail: {
      tool: toolName,
      input: short(input, 120),
      error: short(errorOutput, 300)
    }
  });
}

// src/adapters/antigravity/hook.ts
function respond(output) {
  process.stdout.write(JSON.stringify(output) + "\n");
}
function extractFileWrites(toolName, args) {
  if (toolName === "write_file" || toolName === "write_to_file") {
    const path = typeof args.Path === "string" ? args.Path : typeof args.TargetFile === "string" ? args.TargetFile : void 0;
    const text = typeof args.Content === "string" ? args.Content : typeof args.CodeContent === "string" ? args.CodeContent : "";
    return [{ path, new_text: text }];
  }
  if (toolName === "edit_file" || toolName === "replace_file_content") {
    const path = typeof args.Path === "string" ? args.Path : typeof args.TargetFile === "string" ? args.TargetFile : void 0;
    const text = typeof args.Replacement === "string" ? args.Replacement : typeof args.ReplacementContent === "string" ? args.ReplacementContent : "";
    return [{ path, new_text: text }];
  }
  if (toolName === "multi_replace_file_content") {
    const path = typeof args.TargetFile === "string" ? args.TargetFile : void 0;
    const chunks = Array.isArray(args.ReplacementChunks) ? args.ReplacementChunks : [];
    return chunks.map((chunk) => {
      const rec = chunk && typeof chunk === "object" ? chunk : {};
      return {
        path,
        new_text: typeof rec.ReplacementContent === "string" ? rec.ReplacementContent : ""
      };
    });
  }
  return [];
}
async function main() {
  const payload = await readStdinJson();
  if (!payload) {
    respond({ decision: "allow" });
    return;
  }
  const eventName = payload.hookEventName ?? "";
  const toolName = payload.toolCall?.name ?? "";
  const args = payload.toolCall?.args ?? {};
  const sessionId = payload.conversationId ?? "default";
  const cwd = payload.cwd ?? process.cwd();
  if (eventName === "PostToolUse") {
    if (payload.error) {
      await recordToolError(toolName || "unknown", args, payload.error);
    }
    respond({});
    return;
  }
  if (eventName !== "PreToolUse") {
    respond({ decision: "allow" });
    return;
  }
  if (toolName === "run_command") {
    const cmd = typeof args.CommandLine === "string" ? args.CommandLine : "";
    if (!cmd) {
      respond({ decision: "allow" });
      return;
    }
    const verdict = await runCommandGuard([cmd], sessionId, cwd, toolName);
    if (verdict.action === "block") {
      respond({ decision: "deny", reason: verdict.reason ?? "Blocked by Grasper." });
      return;
    }
    respond(
      verdict.warnings.length > 0 ? { decision: "allow", reason: verdict.warnings.join("\n") } : { decision: "allow" }
    );
    return;
  }
  const writes = extractFileWrites(toolName, args);
  if (writes.length > 0) {
    const verdict = await runFileWriteGuard(writes, toolName);
    if (verdict.action === "block") {
      respond({ decision: "deny", reason: verdict.reason ?? "Blocked by Grasper." });
      return;
    }
    respond(
      verdict.warnings.length > 0 ? { decision: "allow", reason: verdict.warnings.join("\n") } : { decision: "allow" }
    );
    return;
  }
  respond({ decision: "allow" });
}
main().catch((error) => {
  console.error("[grasper-antigravity] hook failed:", error);
  respond({ decision: "allow" });
});
