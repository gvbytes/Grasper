import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { dataDir } from "../../lib/store.js";
import { newGuardState, type Decision, type GuardState } from "../../plugin/guard.js";

const STATE_FILE = join(dataDir, "guard-state.json");
const MAX_DECISIONS = 200;
const MAX_NAGGED_PER_SESSION = 100;

type PersistedState = {
  decisions: Decision[];
  naggedBySession: Record<string, string[]>;
};

async function readPersistedState(): Promise<PersistedState> {
  try {
    const raw = await readFile(STATE_FILE, "utf8");
    const parsed = JSON.parse(raw) as Partial<PersistedState>;
    return {
      decisions: Array.isArray(parsed.decisions) ? parsed.decisions : [],
      naggedBySession:
        parsed.naggedBySession && typeof parsed.naggedBySession === "object"
          ? parsed.naggedBySession
          : {},
    };
  } catch {
    return { decisions: [], naggedBySession: {} };
  }
}

async function writePersistedState(persisted: PersistedState): Promise<void> {
  try {
    await mkdir(dataDir, { recursive: true });
    const tmpPath = `${STATE_FILE}.${process.pid}.${Date.now()}.tmp`;
    await writeFile(tmpPath, JSON.stringify(persisted, null, 2), "utf8");
    await rename(tmpPath, STATE_FILE);
  } catch (error) {
    console.error("[grasper] failed to persist guard state:", error);
  }
}

export async function loadGuardState(sessionId: string = "default"): Promise<GuardState> {
  const persisted = await readPersistedState();
  const naggedList = persisted.naggedBySession[sessionId] ?? [];
  return {
    decisions: [...persisted.decisions],
    nagged: new Set(naggedList),
  };
}

export async function saveGuardState(
  state: GuardState,
  sessionId: string = "default"
): Promise<void> {
  const persisted = await readPersistedState();
  persisted.decisions = state.decisions.slice(-MAX_DECISIONS);
  persisted.naggedBySession[sessionId] = Array.from(state.nagged).slice(-MAX_NAGGED_PER_SESSION);
  await writePersistedState(persisted);
}

export async function recordDecision(decision: Decision): Promise<void> {
  const persisted = await readPersistedState();
  persisted.decisions.push(decision);
  persisted.decisions = persisted.decisions.slice(-MAX_DECISIONS);
  await writePersistedState(persisted);
}

export { newGuardState };
