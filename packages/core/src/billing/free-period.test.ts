import { describe, expect, it } from "vitest";

import { LANGUAGE_CODES } from "../i18n/locales";
import { loadCatalog, translator } from "../i18n/translate";
import { freePeriodOpen, freeUntilWords } from "./free-period";

describe("free until 31 March 2027", () => {
  it("runs to the end of 31 March in India, then stops", () => {
    expect(freePeriodOpen(new Date("2026-12-26T00:00:00+05:30"))).toBe(true);
    expect(freePeriodOpen(new Date("2027-03-31T23:59:59+05:30"))).toBe(true);
    expect(freePeriodOpen(new Date("2027-04-01T00:00:00+05:30"))).toBe(false);
  });

  it("names the date in every language", async () => {
    expect(freeUntilWords("en")).toBe("31 March 2027");
    for (const language of LANGUAGE_CODES) {
      const title = translator(language, await loadCatalog(language))("entry.free.title", { date: freeUntilWords(language) });
      expect(title, language).toContain("31");
      expect(title, language).toContain("2027");
      expect(title, language).not.toContain("{");
    }
  });
});
