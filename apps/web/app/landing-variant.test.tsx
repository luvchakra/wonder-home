import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { LANGUAGE_CODES } from "@wonderhome/core/i18n/locales";

vi.mock("server-only", () => ({}));
const state = vi.hoisted(() => ({ language: "en" }));
vi.mock("./_lib/entry-locale", async () => {
  const { loadCatalog, translator } = await import("@wonderhome/core/i18n/translate");
  return { visitorLocale: async () => ({ language: state.language, dir: state.language === "ar" ? "rtl" : "ltr", t: translator(state.language, await loadCatalog(state.language)) }) };
});

const { NewLanding } = await import("./_screens/landing-new");
const { ClassicLanding } = await import("./_screens/landing-classic");

describe.each([
  ["new", NewLanding],
  ["classic", ClassicLanding],
])("the landing page, %s opening", (_name, Landing) => {
  it("has one h1, landmarks, one primary call to action above the fold, and a skip link", async () => {
    const html = renderToStaticMarkup(await Landing());
    expect(html.match(/<h1/g)).toHaveLength(1);
    expect(html).toContain("<main id=\"wh-main\"");
    expect(html).toContain("<header");
    expect(html).toContain("<footer");
    expect(html).toContain('href="/sign-up"');
    expect(html).toContain('href="#wh-main"');
    expect(html).not.toContain("<script");
  });

  it("speaks every language, right to left for Arabic", async () => {
    for (const code of LANGUAGE_CODES) {
      state.language = code;
      const html = renderToStaticMarkup(await Landing());
      expect(html, code).toContain(`lang="${code}"`);
      expect(html, code).not.toMatch(/landing\.[a-z]+\./);
      if (code === "ar") expect(html).toContain('dir="rtl"');
    }
    state.language = "en";
  });

  it("says it is free until 31 March 2027, and stops saying so after that day", async () => {
    vi.useFakeTimers({ now: new Date("2027-03-31T12:00:00+05:30") });
    try {
      expect(renderToStaticMarkup(await Landing())).toContain("Free to use until 31 March 2027");
      vi.setSystemTime(new Date("2027-04-01T00:00:00+05:30"));
      expect(renderToStaticMarkup(await Landing())).not.toContain("31 March 2027");
    } finally {
      vi.useRealTimers();
    }
  });

  it("says which features need the Pro plan while switching is free, and that nothing is paid or ordered for anyone", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-27T12:00:00+05:30") });
    try {
      const html = renderToStaticMarkup(await Landing());
      expect(html).toContain("are in the Pro plan");
      expect(html).toContain("never pays or orders anything for you");
      vi.setSystemTime(new Date("2027-04-01T00:00:00+05:30"));
      expect(renderToStaticMarkup(await Landing())).not.toContain("Nothing is charged");
    } finally {
      vi.useRealTimers();
    }
  });

  it("carries no invented families, prices or plans to come", async () => {
    const html = renderToStaticMarkup(await Landing());
    expect(html).not.toMatch(/[₹$€]\s?\d|coming soon|illustrative|testimonial/i);
    for (const [, id] of html.matchAll(/href="#([^"]+)"/g)) expect(html, `#${id}`).toContain(`id="${id}"`);
  });
});
