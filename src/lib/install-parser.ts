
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

function isRedirect(token: string): boolean {
  return /^(\d*|&)[<>]/.test(token);
}

function redirectTakesNext(token: string): boolean {
  return /^(\d*|&)?(<|>{1,2})$/.test(token);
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
    if (isRedirect(word)) {
      if (redirectTakesNext(word)) i++;
      continue;
    }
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

function programName(word: string): string {
  const base = stripQuotes(word).split("/").pop() ?? "";
  if (/^pip\d*(\.\d+)?$/.test(base)) return "pip";
  if (/^python\d*(\.\d+)?$/.test(base)) return "python";
  return base;
}

function stripPrefixes(words: string[]): string[] {
  let i = 0;
  while (i < words.length && (words[i] === "sudo" || words[i] === "env" || /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[i]))) i++;
  return words.slice(i);
}

function afterInstall(words: string[], start: number): string[] | null {
  for (let i = start; i < words.length; i++) {
    if (words[i] === "install") return words.slice(i + 1);
    if (!isFlag(words[i])) return null;
    if (!words[i].includes("=") && VALUE_FLAGS.has(words[i])) i++;
  }
  return null;
}

function parseSegment(segment: string): InstallRequest[] {
  const words = stripPrefixes(segment.split(/\s+/).filter(Boolean));
  if (words.length === 0) return [];
  const program = programName(words[0]);

  let pipWords: string[] | null = null;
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
    /\b(curl|wget)\b[^|]*\|\s*(sudo\s+)?((ba|z|da|k)?sh|python\d*|node|perl)\b/.test(command)
  );
}

export function hasDestructiveRm(input: unknown): boolean {
  return extractCommandStrings(input).some((command) =>
    splitSegments(command).some((seg) => {
      const cleaned = seg.replace(/^(sudo\s+|env\s+)+/, "").trim();
      if (!/^rm\s+/.test(cleaned)) return false;
      const hasRecursiveForce =
        /(?:^|\s)-[a-zA-Z]*r[a-zA-Z]*f|\s-[a-zA-Z]*f[a-zA-Z]*r|--recursive\b/.test(cleaned);
      if (!hasRecursiveForce) return false;
      return /(?:^|\s)(\/\*?|\~\/?\*?|\$HOME\/?\*?|\$\{HOME\}\/?\*?)(\s|$)/.test(cleaned);
    })
  );
}
