import { readFile } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import { extractCommandStrings, splitSegments, stripQuotes } from "./install-parser.js";

export type RequirementRef = { path: string };

export function findRequirementRefs(input: unknown, baseDir: string): RequirementRef[] {
  const refs: RequirementRef[] = [];
  for (const command of extractCommandStrings(input)) {
    let cwd = baseDir;
    for (const segment of splitSegments(command)) {
      const cdMatch = /^cd\s+(['"]?)([^'"]+)\1$/.exec(segment.trim());
      if (cdMatch) {
        cwd = resolve(cwd, cdMatch[2]);
        continue;
      }
      for (const file of requirementFilesInSegment(segment)) {
        refs.push({ path: isAbsolute(file) ? file : join(cwd, file) });
      }
    }
  }
  return refs;
}

function requirementFilesInSegment(segment: string): string[] {
  let words = segment.split(/\s+/).filter(Boolean);
  while (
    words.length > 0 &&
    (words[0] === "sudo" || words[0] === "env" || /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0]))
  ) {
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

  const files: string[] = [];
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

function normalizePypiName(name: string): string {
  return name.toLowerCase().replace(/[-_.]+/g, "-");
}

const VALID_NAME = /^[a-z0-9][a-z0-9._@/-]*$/i;

export function parseRequirementNames(text: string): string[] {
  const names = new Set<string>();
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith("-")) continue;
    const name = trimmed.split(/[=<>!~;\s[(]/)[0].replace(/^["']+|["']+$/g, "");
    if (name && VALID_NAME.test(name)) names.add(normalizePypiName(name));
  }
  return [...names];
}

export type DependencyFileKind = "requirements" | "package-json" | "pyproject";

export function dependencyFileKind(path: string | undefined): DependencyFileKind | undefined {
  const base = ((path ?? "").split("/").pop() ?? "").toLowerCase();
  if (base === "requirements.txt" || base === "requirements.in" || /^requirements[\w.-]*\.(txt|in)$/.test(base)) {
    return "requirements";
  }
  if (base === "package.json") return "package-json";
  if (base === "pyproject.toml" || base === "pipfile") return "pyproject";
  return undefined;
}

export type AddedPackage = { registry: "pypi" | "npm"; name: string };

export function extractPackagesFromWrite(kind: DependencyFileKind, content: string): AddedPackage[] {
  if (kind === "requirements") {
    return parseRequirementNames(content).map((name) => ({ registry: "pypi" as const, name }));
  }

  if (kind === "package-json") {
    const deps = new Set<string>();
    try {
      const parsed = JSON.parse(content) as Record<string, Record<string, unknown>>;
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
    return [...deps]
      .filter((name) => VALID_NAME.test(name))
      .map((name) => ({ registry: "npm" as const, name: name.toLowerCase() }));
  }

  const names = new Set<string>();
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
  return [...names].map((name) => ({ registry: "pypi" as const, name }));
}

export async function readRequirementFile(path: string): Promise<string | null> {
  try {
    return await readFile(path, "utf8");
  } catch {
    return null;
  }
}
