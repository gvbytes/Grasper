import { demoAppDir } from "./store.js";
import { getAppContext } from "./codebase.js";

export async function readAppSource(): Promise<string> {
  return (await getAppContext(demoAppDir)).text;
}
