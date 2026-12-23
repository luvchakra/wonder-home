import { describe, expect, it } from "vitest";

import { listHomeSendItems } from "./repository";
import { fakeSupabase } from "./testing";

const item = (id: string, household: string, updated: string) => ({ id, household_id: household, status: "routed", source: "pasted_text", created_at: "2026-11-01T00:00:00Z", updated_at: updated });

describe("reading some of a household's HomeSend items", () => {
  const items = () => fakeSupabase({ home_send_items: [item("old", "h1", "2026-11-01T00:00:00Z"), item("new", "h1", "2026-12-22T00:00:00Z"), item("theirs", "h2", "2026-12-22T00:00:00Z")] }).client;
  const ids = async (options: Parameters<typeof listHomeSendItems>[2]) => (await listHomeSendItems(items(), "h1", options)).map((entry) => entry.id);

  it("reads what was touched since a day, and by id what was not", async () => {
    expect(await ids({ touchedSince: new Date("2026-12-16T00:00:00Z") })).toEqual(["new"]);
    expect(await ids({ ids: ["old"] })).toEqual(["old"]);
  });

  it("never reads another household's item, even by its id", async () => {
    expect(await ids({ ids: ["theirs", "unknown"] })).toEqual([]);
  });

  it("reads nothing for an empty list of ids, never everything", async () => {
    expect(await ids({ ids: [] })).toEqual([]);
  });
});
