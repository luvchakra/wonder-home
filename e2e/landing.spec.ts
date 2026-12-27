import { expect } from "@playwright/test";
import { test } from "./own-address";
import { open } from "./streaming";

/**
 * The public landing page. It has two openings the portal can choose between
 * (Platform admin → Landing page) and one body they share. These specs name the
 * opening with `?landing=`, because which one "/" serves is a setting in
 * whichever database the run uses.
 */
const OPENINGS = [
  { variant: "classic", headline: "WonderHome takes care, so you can live more." },
  { variant: "new", headline: "Home runs better when someone is keeping track." },
] as const;

for (const { variant, headline } of OPENINGS) {
  test.describe(`the ${variant} opening`, () => {
    test("says what WonderHome is and leads to sign-up and sign-in", async ({ page }) => {
      await open(page, `/?landing=${variant}`);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(headline);

      const start = page.getByRole("main").getByRole("link", { name: /Get started free/ }).first();
      await expect(start).toBeVisible();
      const box = await start.boundingBox();
      expect(box!.y + box!.height).toBeLessThanOrEqual(page.viewportSize()!.height);
      await start.click();
      await expect(page).toHaveURL(/\/sign-up$/);
      await expect(page.getByRole("heading", { level: 1, name: "Create your account" })).toBeVisible();

      await open(page, `/?landing=${variant}`);
      await page.getByRole("banner").getByRole("link", { name: "Sign in" }).click();
      await expect(page).toHaveURL(/\/sign-in$/);
    });

    test("never scrolls sideways at phone width", async ({ page }) => {
      await page.setViewportSize({ width: 360, height: 780 });
      await open(page, `/?landing=${variant}`);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow).toBeLessThanOrEqual(0);
    });
  });
}

test("the questions open", async ({ page }) => {
  await open(page, "/?landing=classic");
  await page.locator("summary", { hasText: "Can my children use it?" }).click();
  await expect(page.getByText("Children get their own simpler view")).toBeVisible();
});

test("every link goes somewhere that exists", async ({ page, request }) => {
  await open(page, "/?landing=classic");
  const hrefs = await page.locator("a[href]").evaluateAll((links) => [...new Set(links.map((link) => link.getAttribute("href") ?? ""))]);
  expect(hrefs.length).toBeGreaterThan(5);

  for (const href of hrefs) {
    if (href.startsWith("mailto:")) continue;
    if (href.startsWith("#")) {
      await expect(page.locator(href), `anchor ${href}`).toHaveCount(1);
      continue;
    }
    const response = await request.get(href, { maxRedirects: 0 });
    expect(response.status(), href).toBe(200);
  }
});

test("a visitor reads it in their own language, right to left for Arabic", async ({ browser }) => {
  for (const { locale, dir, start } of [
    { locale: "hi-IN", dir: "ltr", start: "मुफ़्त शुरू करें" },
    { locale: "ar", dir: "rtl", start: "ابدأ مجانًا" },
  ]) {
    const context = await browser.newContext({ locale });
    const page = await context.newPage();
    await open(page, "/?landing=classic");
    await expect(page.getByRole("main").getByRole("link", { name: start }).first()).toBeVisible();
    await expect(page.locator(`div[dir="${dir}"][lang="${locale.slice(0, 2)}"]`)).toHaveCount(1);
    await context.close();
  }
});

test("with reduced motion, nothing floats", async ({ browser }) => {
  const context = await browser.newContext({ reducedMotion: "reduce" });
  const page = await context.newPage();
  await open(page, "/?landing=classic");
  const floating = await page.locator(".wh-float").first().evaluate((element) => getComputedStyle(element).animationName);
  expect(floating).toBe("none");
  await context.close();
});
