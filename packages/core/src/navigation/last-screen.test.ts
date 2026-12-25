import { beforeEach, describe, expect, it } from "vitest";

import { forgetScreen, LAST_SCREEN_MS, lastScreen, rememberScreen } from "./last-screen";

const kept = new Map<string, string>();
const store = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key) };

describe("the screen HomeTalk was opened from", () => {
  beforeEach(() => kept.clear());

  it("is the last one that was not HomeTalk itself", () => {
    rememberScreen("/bills", store, 1000);
    rememberScreen("/ai", store, 2000);
    expect(lastScreen(store, 3000)).toBe("/bills");
    forgetScreen(store);
    expect(lastScreen(store, 3000)).toBeNull();
  });

  it("is forgotten after a while, and never an address outside the app", () => {
    rememberScreen("/bills", store, 0);
    expect(lastScreen(store, LAST_SCREEN_MS + 1)).toBeNull();
    kept.set("wh.last-screen", JSON.stringify({ path: "//evil.example", at: 0 }));
    expect(lastScreen(store, 1)).toBeNull();
    kept.set("wh.last-screen", "not json");
    expect(lastScreen(store, 1)).toBeNull();
  });

  it("does nothing where storage is refused", () => {
    const refused = { getItem: () => { throw new Error("no"); }, setItem: () => { throw new Error("no"); }, removeItem: () => { throw new Error("no"); } };
    expect(() => rememberScreen("/bills", refused)).not.toThrow();
    expect(lastScreen(refused)).toBeNull();
    expect(() => forgetScreen(refused)).not.toThrow();
  });
});
