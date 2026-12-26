import { describe, expect, it } from "vitest";

import { isGroupOpen, parseChoices, toggleGroup } from "./menu-groups";

describe("the household menu's submenus", () => {
  it("opens only the one holding the current page", () => {
    expect(isGroupOpen({}, "money", "/bills")).toBe(true);
    expect(isGroupOpen({}, "home")).toBe(false);
  });

  it("keeps an opened one open on other pages until it is shut", () => {
    const opened = toggleGroup({}, "home");
    expect(isGroupOpen(opened, "home")).toBe(true);
    expect(isGroupOpen(opened, "home", "/meals")).toBe(true);
    expect(isGroupOpen(toggleGroup(opened, "home"), "home")).toBe(false);
  });

  it("lets the current one be shut, for that page only", () => {
    const shut = toggleGroup({}, "money", "/bills");
    expect(isGroupOpen(shut, "money", "/bills")).toBe(false);
    expect(isGroupOpen(shut, "money", "/health")).toBe(true);
    expect(isGroupOpen(shut, "money")).toBe(false);
    expect(isGroupOpen(toggleGroup(shut, "money", "/bills"), "money", "/bills")).toBe(true);
  });

  it("ignores anything in the browser it did not write", () => {
    expect(parseChoices(null)).toEqual({});
    expect(parseChoices("{broken")).toEqual({});
    expect(parseChoices("[1]")).toEqual({});
    expect(parseChoices('{"home":"open","ai":3}')).toEqual({ home: "open" });
  });
});
