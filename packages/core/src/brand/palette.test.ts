import { describe, expect, it } from "vitest";

import { DEFAULT_COLORS, actionColor, brandCss, colorProblem, contrast, hexOf, oklchOf } from "./palette";

describe("brand colours", () => {
  it("survive the trip through OKLCH", () => {
    for (const hex of ["#6366f1", "#10b981", "#ffffff", "#0f172a", "#ffcc00"]) expect(hexOf(oklchOf(hex))).toBe(hex);
  });

  it("keep white text readable on a button, whatever was picked", () => {
    for (const hex of ["#ffcc00", "#6366f1", "#00ffaa", "#ffffff", "#ff0000", "#000000"]) expect(contrast(actionColor(hex), "#ffffff"), hex).toBeGreaterThanOrEqual(4.5);
    expect(actionColor("#0f766e")).toBe("#0f766e");
  });

  it("add no rule until a colour is saved, and only checked values after", () => {
    expect(brandCss({})).toBe("");
    expect(brandCss({ name: "Nestly" })).toBe("");
    const css = brandCss({ primary: "#0f766e", background: "#f5faf9", ink: "#102a2a" });
    expect(css).toContain("--wh-primary:#0f766e");
    expect(css).not.toMatch(/[<>]|NaN|undefined/);
    expect(brandCss({ primary: "red}</style>" })).not.toContain("</style>");
  });

  it("refuse a page or text colour that can't be read", () => {
    expect(colorProblem({})).toBeNull();
    expect(colorProblem({ ...DEFAULT_COLORS })).toBeNull();
    expect(colorProblem({ background: "#123456" })).toMatch(/background/);
    expect(colorProblem({ ink: "#999999" })).toMatch(/text colour/i);
  });
});
