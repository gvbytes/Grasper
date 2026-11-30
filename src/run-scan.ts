import { scanProject } from "./lib/scanner.js";
import { demoAppDir } from "./lib/store.js";

const result = await scanProject(demoAppDir, { persist: true });
console.log(
  `Scan complete: ${result.findings.length} findings (${result.highCount} high, ${result.mediumCount} medium, ${result.lowCount} low).`
);
