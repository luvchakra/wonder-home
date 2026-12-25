import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it } from "vitest";

import { overlayOf } from "../platform/settings/overlay";
import { forgetRuntimeEnv, refreshRuntimeEnv, useSettingsLoader } from "../platform/settings/runtime-env";

beforeEach(async () => {
  useSettingsLoader(async () => ({ WONDERHOME_BRAND_NAME: "Nestly" }), overlayOf);
  await refreshRuntimeEnv();
});
afterEach(() => {
  forgetRuntimeEnv();
  useSettingsLoader(null);
});

it("shows the saved name in text and spoken attributes, and never touches what someone types", () => {
  const html = renderToStaticMarkup(
    <div aria-label="WonderHome home">
      <>Ask WonderHome {"about"} WonderHome</>
      <input placeholder="Message WonderHome" defaultValue="WonderHome" />
      <a href="/WonderHome">WonderHome</a>
    </div>,
  );
  expect(html).toContain('aria-label="Nestly home"');
  expect(html).toContain("Ask Nestly about Nestly");
  expect(html).toContain('placeholder="Message Nestly"');
  expect(html).toContain('value="WonderHome"');
  expect(html).toContain('href="/WonderHome">Nestly<');
});
