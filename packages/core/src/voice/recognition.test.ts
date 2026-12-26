import { afterEach, describe, expect, it, vi } from "vitest";

import { recognitionConstructor } from "./recognition";

const FIREFOX = "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:162.0) Gecko/20100101 Firefox/162.0";
const CHROME = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36";
class Recogniser {}

describe("the browser's own recogniser", () => {
  afterEach(() => vi.unstubAllGlobals());
  const inBrowser = (userAgent: string, extra: object = { SpeechRecognition: Recogniser }) => vi.stubGlobal("window", { navigator: { userAgent }, ...extra });

  it("is used where it returns words", () => {
    inBrowser(CHROME);
    expect(recognitionConstructor()).toBe(Recogniser);
    inBrowser(CHROME, { webkitSpeechRecognition: Recogniser });
    expect(recognitionConstructor()).toBe(Recogniser);
  });

  it("is not used in Firefox, which has one that returns none", () => {
    inBrowser(FIREFOX);
    expect(recognitionConstructor()).toBeNull();
  });

  it("is absent on the server and in a browser without one", () => {
    expect(recognitionConstructor()).toBeNull();
    inBrowser(CHROME, {});
    expect(recognitionConstructor()).toBeNull();
  });
});
