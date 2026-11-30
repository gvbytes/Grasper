export type SecretMatch = {
  kind: string;
  masked: string;
};

const PLACEHOLDERS = new Set([
  "changeme", "change-me", "your-key-here", "your_api_key", "your-api-key",
  "example", "example-key", "placeholder", "xxxx", "xxxxxxxx", "test",
  "dummy", "sample", "todo", "none", "null", "secret",
]);

const KEY_PATTERNS: { kind: string; regex: RegExp }[] = [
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
  { kind: "private_key", regex: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/g },
];

const ASSIGNMENT_REGEX =
  /[a-z0-9_]*(?:api[-_]?key|secret|token|password|passwd)[a-z0-9_]*\s*[:=]\s*["']([^"']{8,})["']/gi;

export function maskSecret(value: string): string {
  if (value.length <= 4) return "****";
  return `${value.slice(0, 4)}****`;
}

function isPlaceholder(value: string): boolean {
  const lowered = value.toLowerCase().replace(/[_\s]/g, "-");
  if (PLACEHOLDERS.has(lowered)) return true;
  if (/^(.)\1+$/.test(value)) return true;
  if (/^(process\.env|os\.environ|env\(|getenv)/.test(value)) return true;
  if (/^(\$?\{[^}]+\}|<[^>]+>|%\([^)]+\)s)$/.test(value.trim())) return true;
  return false;
}

export function isEnvFile(path: string | undefined): boolean {
  if (!path) return false;
  const base = path.split("/").pop() ?? "";
  return base === ".env" || base.startsWith(".env.");
}

export function findSecrets(text: string): SecretMatch[] {
  const matches: SecretMatch[] = [];
  const seenValues = new Set<string>();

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
