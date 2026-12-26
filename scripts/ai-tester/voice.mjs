/**
 * Talks to HomeTalk by voice through the real screen: taps the talk button,
 * "says" each line and listens to what WonderHome says back.
 *
 * The browser's own ears and mouth are replaced, so no microphone, speaker or
 * paid speech service is needed. Everything between them is the real thing:
 * the button, the turn-taking, the words it chooses to say aloud. How well a
 * phone hears a real voice in a real kitchen still needs a person.
 */
import { openBrowser } from "./browser.mjs";

/** Runs in the page before any of its own scripts. */
function fakeEarsAndMouth() {
  const state = { listening: null, spoken: [] };
  window.__aiTester = state;
  class Ears {
    start() {
      state.listening = this;
      setTimeout(() => this.onstart?.(), 0);
    }
    stop() {
      if (state.listening === this) state.listening = null;
      this.onend?.();
    }
    abort() {
      this.stop();
    }
  }
  for (const name of ["SpeechRecognition", "webkitSpeechRecognition"]) Object.defineProperty(window, name, { value: Ears, configurable: true });
  const mouth = {
    speaking: false, pending: false, paused: false,
    getVoices: () => [], addEventListener() {}, removeEventListener() {}, cancel() {}, pause() {}, resume() {},
    speak(utterance) {
      state.spoken.push(utterance.text);
      setTimeout(() => utterance.onend?.(new Event("end")), 20);
    },
  };
  Object.defineProperty(window, "speechSynthesis", { value: mouth, configurable: true });
}

export async function openVoice(app, family, who) {
  const member = await family.admin.from("household_members").update({ live_engine: "wonderhome" }).eq("id", family.id[who]);
  if (member.error) throw member.error;
  const browser = await openBrowser();
  try {
    const context = await browser.newContext({ viewport: { width: 360, height: 740 } });
    await context.addCookies(family.people[who].cookies().map((cookie) => ({ ...cookie, url: app.url })));
    await context.addInitScript(fakeEarsAndMouth);
    const page = await context.newPage();
    await page.goto(`${app.url}/ai`, { timeout: 120_000 });
    const talk = page.getByRole("button", { name: /Start a voice conversation/ });
    // `next dev` compiles the voice code on its first use, and React's development double mount drops a tap made
    // before that code is in (a built app does not). So the page settles before the tap, longer on each new try.
    let listening = false;
    for (let tries = 0; tries < 6 && !listening; tries += 1) {
      if (tries) await page.reload({ timeout: 60_000 });
      await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => undefined);
      await page.waitForTimeout(1_000 + 2_000 * tries);
      await talk.click({ timeout: 15_000 }).catch(() => undefined);
      listening = await page.waitForFunction(() => window.__aiTester.listening, null, { timeout: 6_000 }).then(() => true, () => false);
    }
    if (!listening) throw new Error(`The voice conversation never started listening. The screen says: ${(await page.locator("main").innerText().catch(() => "nothing")).slice(0, 300)}`);
    return {
      async say(step) {
        await page.waitForFunction(() => window.__aiTester.listening, null, { timeout: 30_000 });
        const started = Date.now();
        await page.evaluate(({ words, sure }) => {
          const state = window.__aiTester;
          const ears = state.listening;
          state.listening = null;
          state.spoken = [];
          ears.onresult?.({ results: [[{ transcript: words, confidence: sure }]] });
          ears.onend?.();
        }, { words: step.say, sure: step.heard ?? 0.92 });
        // It listens again once it has finished speaking.
        await page.waitForFunction(() => window.__aiTester.listening, null, { timeout: 60_000 });
        const spoken = await page.evaluate(() => window.__aiTester.spoken);
        return { ms: Date.now() - started, text: spoken.join(" ") || "[said nothing]", did: "spoken aloud", action: null, failed: spoken.length === 0 };
      },
      close: () => browser.close(),
    };
  } catch (error) {
    await browser.close();
    throw error;
  }
}
