import { genericAdapter } from "./generic.js";
import type { PlatformAdapter } from "./types.js";

export type { PlatformAdapter } from "./types.js";

const registry = new Map<string, PlatformAdapter>([[genericAdapter.id, genericAdapter]]);

export function registerAdapter(adapter: PlatformAdapter): void {
  if (registry.has(adapter.id)) throw new Error(`Adapter already registered: ${adapter.id}`);
  registry.set(adapter.id, adapter);
}

export function getAdapter(id: string): PlatformAdapter | undefined {
  return registry.get(id);
}

export function listAdapters(): string[] {
  return [...registry.keys()];
}
