import { afterEach, describe, expect, it } from "vitest";

import { translatorFor } from "../i18n/translate";
import { interactiveMessage } from "../notifications/whatsapp";
import { pushPayload } from "../notifications/web-push";
import { normaliseUtterance } from "../conversation/normalise";
import { platformMailConfig } from "../email/mailer";
import { renderEmailLayout } from "../email/layout";
import { overlayOf } from "../platform/settings/overlay";
import { refreshRuntimeEnv, forgetRuntimeEnv, useSettingsLoader } from "../platform/settings/runtime-env";
import { localAlexaResponse, ALEXA_WELCOME } from "../voicelink/alexa";
import { geminiLiveConfig } from "../voicelink/gemini-live";
import { brand, rebrand } from "./identity";
import { brandForBrowser, rebrandDeep, unbrand } from "./words";

const use = async (saved: Record<string, string>) => {
  forgetRuntimeEnv();
  useSettingsLoader(async () => saved, overlayOf);
  await refreshRuntimeEnv();
};

afterEach(() => {
  forgetRuntimeEnv();
  useSettingsLoader(null);
});

describe("with nothing saved", () => {
  it("leaves every word alone and tells the browser nothing", () => {
    expect(brand().name).toBe("WonderHome");
    expect(rebrand("Back to WonderHome")).toBe("Back to WonderHome");
    expect(brandForBrowser()).toBeUndefined();
    const value = { a: "WonderHome" };
    expect(rebrandDeep(value)).toBe(value);
  });
});

describe("with a name saved in Platform admin → Branding", () => {
  it("replaces the product's word, and never part of an identifier or an address", async () => {
    await use({ WONDERHOME_BRAND_NAME: "Nestly" });
    expect(rebrand("WonderHome's key; two WonderHomes")).toBe("Nestly's key; two Nestlys");
    expect(rebrand("WonderHomeAddIntent https://home.wonderapps.biz wonderhome")).toBe("WonderHomeAddIntent https://home.wonderapps.biz wonderhome");
  });

  it("comes out the same however many places a sentence passes", async () => {
    await use({ WONDERHOME_BRAND_NAME: "WonderHome Plus" });
    const once = rebrand("Open WonderHome.");
    expect(once).toBe("Open WonderHome Plus.");
    expect(rebrand(rebrand(once))).toBe(once);
  });

  it("writes a name with a $ in it as it is", async () => {
    await use({ WONDERHOME_BRAND_NAME: "Home$&Co" });
    expect(rebrand("WonderHome")).toBe("Home$&Co");
  });

  it("reaches catalog messages in every language, and not what they are filled with", async () => {
    await use({ WONDERHOME_BRAND_NAME: "Nestly", WONDERHOME_BRAND_TAGLINE: "Home, handled." });
    for (const language of ["en", "hi", "mr", "es", "fr", "de", "ar", "zh"]) {
      const t = await translatorFor(language);
      expect(t("recipes.share.closing"), language).toContain("Nestly");
      expect(t("recipes.share.closing"), language).not.toContain("WonderHome");
      expect(t("more.quote"), language).toBe("Home, handled.");
    }
  });

  it("reaches email, push, WhatsApp and voice", async () => {
    await use({ WONDERHOME_BRAND_NAME: "Nestly", WONDERHOME_BRAND_TAGLINE: "Home, handled.", WONDERHOME_BRAND_PRIMARY: "#0f766e", WONDERHOME_BRAND_FILES: "abcdef0123456789" });
    expect(platformMailConfig({ WONDERHOME_SMTP_HOST: "h", WONDERHOME_SMTP_USER: "a@b.co", WONDERHOME_SMTP_PASSWORD: "p" })?.from).toBe("Nestly <a@b.co>");
    const mail = renderEmailLayout({ origin: "https://x.example", bodyHtml: "", bodyText: "", reason: "" });
    expect(mail.html).toContain("Home, handled.");
    expect(JSON.parse(pushPayload({ title: "WonderHome", body: "From WonderHome", priority: "normal" } as Parameters<typeof pushPayload>[0]))).toMatchObject({ title: "Nestly", body: "From Nestly", icon: "/brand/abcdef0123456789/icon-192.png" });
    expect(JSON.stringify(rebrandDeep(interactiveMessage("+911", "WonderHome asks", [{ label: "Yes", say: "yes" }], "Pick")))).toContain("Nestly asks");
    expect(localAlexaResponse(ALEXA_WELCOME, false).response.outputSpeech?.text).toMatch(/^Nestly here/);
    expect(JSON.stringify(geminiLiveConfig())).not.toMatch(/WonderHome(?![A-Z])/);
  });

  it("answers to its new name", async () => {
    await use({ WONDERHOME_BRAND_NAME: "HappyNest" });
    expect(normaliseUtterance("Hey HappyNest, add milk to the list").canonical).toBe(normaliseUtterance("Hey WonderHome, add milk to the list").canonical);
    expect(unbrand("what can happynest do?")).toBe("what can WonderHome do?");
  });

  it("leaves an ordinary word alone in the middle of a sentence", async () => {
    await use({ WONDERHOME_BRAND_NAME: "Nest" });
    expect(unbrand("hey nest, add milk")).toBe("hey WonderHome, add milk");
    expect(unbrand("thanks Nest!")).toBe("thanks WonderHome!");
    expect(unbrand("buy a nest of tables")).toBe("buy a nest of tables");
    expect(unbrand("clean the nest")).toBe("clean the nest");
    expect(unbrand("Nesting tables")).toBe("Nesting tables");
  });
});
