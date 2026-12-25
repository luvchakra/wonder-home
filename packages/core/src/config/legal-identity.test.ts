import { describe, expect, it } from "vitest";

import { settingDefinition, validateSetting } from "../platform/settings/registry";
import { legalIdentity } from "./legal-identity";

describe("who the public pages name as running WonderHome (HOME-03)", () => {
  it("is Wonder Apps with no address until staff save them", () => {
    expect(legalIdentity({})).toEqual({ name: "Wonder Apps", address: null });
    expect(legalIdentity({ WONDERHOME_LEGAL_NAME: " ", WONDERHOME_LEGAL_ADDRESS: " " })).toEqual({ name: "Wonder Apps", address: null });
    expect(settingDefinition("WONDERHOME_LEGAL_NAME")!.defaultValue).toBe("Wonder Apps");
    expect(settingDefinition("WONDERHOME_LEGAL_ADDRESS")!.defaultValue).toBeNull();
  });

  it("is what staff saved, without a second full stop after the address", () => {
    expect(legalIdentity({ WONDERHOME_LEGAL_NAME: "Example Pvt Ltd", WONDERHOME_LEGAL_ADDRESS: "1 Example Road, Example City 000000. " })).toEqual({
      name: "Example Pvt Ltd",
      address: "1 Example Road, Example City 000000",
    });
  });

  it("can be changed by the platform owner only, and never saved blank", () => {
    for (const key of ["WONDERHOME_LEGAL_NAME", "WONDERHOME_LEGAL_ADDRESS"]) {
      const entry = settingDefinition(key)!;
      expect(entry.editableBy).toBe("owner");
      expect(validateSetting(entry, "   ").ok).toBe(false);
      expect(validateSetting(entry, "Example, 1 Example Road").ok).toBe(true);
    }
  });
});
