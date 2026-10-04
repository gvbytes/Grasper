
export type InstallRequest = {
  registry: "pypi" | "npm";
  name: string;
  raw: string;
};

export function extractCommandStrings(input: unknown): string[] {
  if (typeof input === "string") return [input];
  if (Array.isArray(input)) {
    return input.flatMap((item) => extractCommandStrings(item));
  }
  if (input && typeof input === "object") {
    const record = input as Record<string, unknown>;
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

export function splitSegments(command: string): string[] {
  return command.split(/&&|\|\||[;|]/).map((part) => part.trim()).filter(Boolean);
}

function cleanName(token: string): string {
  return token.split(/[=<>!~[\]]/)[0].trim();
}

function isFlag(token: string): boolean {
  return token.startsWith("-");
}

function normalizePypi(name: string): string {
  return name.toLowerCase().replace(/[-_.]+/g, "-");
}

const VALUE_FLAGS = new Set([
  "-r", "--requirement", "-c", "--constraint", "-e", "--editable",
  "-i", "--index-url", "--extra-index-url", "-f", "--find-links",
  "-t", "--target", "-d", "--download", "--prefix", "--root",
  "--registry", "--cache-dir", "--proxy",
  "-p", "--package",
]);

export function stripQuotes(token: string): string {
  if (token.length >= 2) {
    const first = token[0];
    const last = token[token.length - 1];
    if ((first === "'" && last === "'") || (first === '"' && last === '"')) {
      return token.slice(1, -1);
    }
  }
  return token;
}

function collectPackages(words: string[], raw: string, registry: "pypi" | "npm"): InstallRequest[] {
  const found: InstallRequest[] = [];
  for (let i = 0; i < words.length; i++) {
    const word = stripQuotes(words[i]);
    if (isFlag(word)) {
      if (!word.includes("=") && VALUE_FLAGS.has(word)) i++;
      continue;
    }
    if (word.endsWith(".txt") || word.endsWith(".in")) continue;
    let name: string;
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

function parseSegment(segment: string): InstallRequest[] {
  const words = segment.split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];

  let pipWords: string[] | null = null;
  if ((words[0] === "pip" || words[0] === "pip3") && words[1] === "install") {
    pipWords = words.slice(2);
  } else if (
    (words[0] === "python" || words[0] === "python3") &&
    words[1] === "-m" && words[2] === "pip" && words[3] === "install"
  ) {
    pipWords = words.slice(4);
  }
  if (pipWords) return collectPackages(pipWords, segment, "pypi");

  if (words[0] === "uv" && words[1] === "pip" && words[2] === "install") {
    return collectPackages(words.slice(3), segment, "pypi");
  }
  if (words[0] === "uv" && words[1] === "add") {
    return collectPackages(words.slice(2), segment, "pypi");
  }

  if (words[0] === "npm" && (words[1] === "install" || words[1] === "i")) {
    return collectPackages(words.slice(2), segment, "npm");
  }
  if ((words[0] === "pnpm" || words[0] === "yarn") && words[1] === "add") {
    return collectPackages(words.slice(2), segment, "npm");
  }

  if (words[0] === "npx" || words[0] === "bunx") return parseNpxStyle(words, 1, segment);
  if (words[0] === "pnpm" && words[1] === "dlx") return parseNpxStyle(words, 2, segment);

  return [];
}

function parseNpxStyle(words: string[], startIndex: number, raw: string): InstallRequest[] {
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

export function findInstalls(input: unknown): InstallRequest[] {
  const commands = extractCommandStrings(input);
  return commands.flatMap((command) => splitSegments(command).flatMap(parseSegment));
}

export function hasCurlPipeSh(input: unknown): boolean {
  return extractCommandStrings(input).some((command) =>
    /\b(curl|wget)\b[^|]*\|\s*(sudo\s+)?(ba)?sh\b/.test(command)
  );
}
