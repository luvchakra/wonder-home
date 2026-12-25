import { describe, expect, it } from "vitest";

import { connectorOffered, schoolPortalOffered } from "./offered";
import { connectorCatalog } from "./registry";

const offered = (env: Record<string, string | undefined>) => connectorCatalog().filter((type) => connectorOffered(type, env)).map((type) => type.id);

describe("the school portal's switch (HOME-18)", () => {
  it("is off until staff turn it on, and takes only the website reader with it", () => {
    expect(schoolPortalOffered({})).toBe(false);
    expect(schoolPortalOffered({ WONDERHOME_SCHOOL_PORTAL: "" })).toBe(false);
    expect(offered({})).toEqual(["rest", "whatsapp"]);
    expect(offered({ WONDERHOME_SCHOOL_PORTAL: "on" })).toEqual(["browser-automation", "rest", "whatsapp"]);
  });
});
