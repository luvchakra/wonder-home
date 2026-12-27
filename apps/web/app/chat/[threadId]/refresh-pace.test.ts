import { describe, expect, it } from "vitest";

import { BUSY_REFRESH_MS, refreshEveryMs } from "./refresh-pace";

describe("how often an open chat asks the server", () => {
  it("is quick while people talk, slows as it goes quiet, and stops after an hour", () => {
    expect(refreshEveryMs(0)).toBe(BUSY_REFRESH_MS);
    expect(refreshEveryMs(5 * 60_000)).toBe(30_000);
    expect(refreshEveryMs(30 * 60_000)).toBe(60_000);
    expect(refreshEveryMs(2 * 60 * 60_000)).toBeNull();
  });
});
