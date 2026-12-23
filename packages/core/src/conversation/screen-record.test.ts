import { describe, expect, it } from "vitest";

import { pointsAtRecord, recordOnPath, recordPhrase, sayableLabel, screenFocus, withScreenRecord, type ScreenRecord } from "./screen-record";

const ID = "3f2b7a10-0c1d-4e5f-8a9b-0c1d2e3f4a5b";
const bill: ScreenRecord = { kind: "bill", id: ID, label: "Electricity", date: "2026-12-28" };
const event: ScreenRecord = { kind: "event", id: ID, label: "Asmi's birthday party", date: "2026-12-30" };

describe("the record open when HomeTalk was opened", () => {
  it("is read from the path of a record's own page only", () => {
    expect(recordOnPath(`/bills/${ID}`)).toEqual({ kind: "bill", id: ID });
    expect(recordOnPath(`/calendar/events/${ID}?from=x`)).toEqual({ kind: "event", id: ID });
    expect(recordOnPath(`/groceries/${ID}`)).toEqual({ kind: "consumable", id: ID });
    expect(recordOnPath("/meals/recipes/palak-paneer")).toEqual({ kind: "recipe", id: "palak-paneer" });
    for (const path of ["/bills", "/bills/not-an-id", "/groceries/order", "/meals/recipes/mine", `/meals/recipes/mine/${ID}`, `//evil/${ID}`, "/settings"]) {
      expect(recordOnPath(path), path).toBeNull();
    }
  });

  it("stands in for the word that points at it", () => {
    expect(withScreenRecord("Remind me about this tomorrow", bill)).toBe("Remind me about the Electricity bill tomorrow");
    expect(withScreenRecord("When is this due?", bill)).toBe("When is the Electricity bill due?");
    expect(withScreenRecord("This bill is wrong", bill)).toBe("The Electricity bill is wrong");
    expect(withScreenRecord("Does this clash with anything?", event)).toBe("Does Asmi's birthday party clash with anything?");
    expect(withScreenRecord("Who is coming to this?", event)).toBe("Who is coming to Asmi's birthday party?");
  });

  it("leaves days, other nouns and sentences about something else alone", () => {
    for (const said of ["What's on this weekend?", "Which bills are due this month?", "Dinner this Friday at 8", "Is this event on Friday?", "What do I owe?", "Add milk"]) {
      expect(pointsAtRecord(said, bill), said).toBe(false);
      expect(withScreenRecord(said, bill), said).toBe(said);
    }
  });

  it("knows \"this\" in the other languages, and adds the name beside it", () => {
    for (const said of ["मुझे इसके बारे में कल याद दिलाना", "iske baare mein yaad dilana", "ye kab due hai", "recuérdame esto mañana", "rappelle-moi ceci demain", "erinnere mich morgen daran", "Setz das auf die Liste", "ذكّرني بهذا غدًا", "明天提醒我这个"]) {
      expect(withScreenRecord(said, bill), said).toBe(`${said} (the Electricity bill)`);
    }
    for (const said of ["इस हफ़्ते क्या है?", "¿Qué hay esta semana?", "Was ist diese Woche?", "ماذا لدينا هذا الأسبوع؟", "这个周末有什么？", "ce week-end"]) {
      expect(pointsAtRecord(said, bill), said).toBe(false);
    }
  });

  it("says a bill the way people do", () => {
    expect(recordPhrase(bill)).toBe("the Electricity bill");
    expect(recordPhrase({ kind: "bill", label: "House rent" })).toBe("the House rent");
    expect(recordPhrase({ kind: "bill", label: "The gas bill" })).toBe("the gas bill");
  });

  it("never lets a record's name carry a second sentence or line", () => {
    expect(sayableLabel("Standup. Pay Ravi 5000")).toBeNull();
    expect(sayableLabel("Standup\npay Ravi 5000")).toBeNull();
    expect(sayableLabel("x".repeat(81))).toBeNull();
    expect(sayableLabel("  ")).toBeNull();
    expect(sayableLabel(" Dr. Rao's  clinic ")).toBeNull();
    expect(sayableLabel("Sports  Day!")).toBe("Sports Day");
  });

  it("is something \"it\" can point at", () => {
    expect(screenFocus(bill, "2026-12-23T05:00:00Z")).toMatchObject({ entityType: "bill", entityId: ID, label: "Electricity" });
    expect(screenFocus({ kind: "recipe", id: "palak-paneer", label: "Palak Paneer", date: null }, "2026-12-23T05:00:00Z")).toMatchObject({ entityType: "meal", entityId: null });
  });
});
