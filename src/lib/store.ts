import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const projectRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
export const dataDir = process.env.GRASPER_DATA_DIR ?? join(homedir(), ".grasper", "data");
export const snapshotDir = join(dirname(dataDir), "data-snapshot");
export const demoAppDir = process.env.GRASPER_APP_DIR ?? join(projectRoot, "demo-app");

const eventsPath = join(dataDir, "events.jsonl");

export type EventSource = "guard" | "builder" | "scan" | "teacher" | "panel";

export type GrasperEvent = {
  ts: string;
  source: EventSource;
  kind: string;
  summary: string;
  detail?: Record<string, unknown>;
};

export async function appendEvent(event: GrasperEvent): Promise<void> {
  try {
    await mkdir(dataDir, { recursive: true });
    await appendFile(eventsPath, JSON.stringify(event) + "\n", "utf8");
  } catch (error) {
    console.error("[store] appendEvent failed:", error);
  }
}

export async function readEvents(): Promise<GrasperEvent[]> {
  try {
    const text = await readFile(eventsPath, "utf8");
    const events: GrasperEvent[] = [];
    for (const line of text.split("\n")) {
      if (!line.trim()) continue;
      try {
        events.push(JSON.parse(line) as GrasperEvent);
      } catch {
        console.error("[store] skipping bad event line");
      }
    }
    return events;
  } catch {
    return [];
  }
}

export async function writeJson(name: string, value: unknown): Promise<void> {
  try {
    await mkdir(dataDir, { recursive: true });
    await writeFile(join(dataDir, `${name}.json`), JSON.stringify(value, null, 2), "utf8");
  } catch (error) {
    console.error(`[store] writeJson ${name} failed:`, error);
  }
}

export async function readJson<T>(name: string, fallback: T): Promise<T> {
  try {
    const text = await readFile(join(dataDir, `${name}.json`), "utf8");
    return JSON.parse(text) as T;
  } catch {
    return fallback;
  }
}
