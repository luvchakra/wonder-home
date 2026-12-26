import { describe, expect, it } from "vitest";

import { editedText } from "./form-text";

describe("editedText (HOME-61)", () => {
  it("tells an emptied box from one the form never had", () => {
    const form = new FormData();
    form.set("notes", "  ");
    form.set("label", "Fever");
    expect(editedText(form, "notes")).toBeNull();
    expect(editedText(form, "label")).toBe("Fever");
    expect(editedText(form, "description")).toBeUndefined();
  });
});
