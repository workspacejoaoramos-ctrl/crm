import type { PlatformAdapter } from "./types.js";

/** Pass-through adapter: the source already sends canonical events (one or an array). */
export const genericAdapter: PlatformAdapter = {
  id: "generic",
  toCanonical(payload) {
    return Array.isArray(payload) ? payload : [payload];
  },
};
