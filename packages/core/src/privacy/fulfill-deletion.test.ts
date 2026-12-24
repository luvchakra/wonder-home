import { beforeEach, describe, expect, it, vi } from "vitest";

const dispatch = vi.hoisted(() => vi.fn(async (event: unknown) => void event));
vi.mock("../webhooks/dispatch", () => ({ dispatchWebhookEvent: dispatch }));

import { fulfillMaturedDeletions, removeWaitingFiles } from "./fulfill-deletion";

type File = { id: string; bucket: string; path: string };

/** What the deletion itself removes is proven against a real database in scripts/test-member-deletion-rls.mjs. */
function fakeAdminClient(options: { requests?: Record<string, unknown>[]; files?: File[]; failFor?: string[]; waitsFor?: string; closes?: boolean; stuckBucket?: string } = {}) {
  const requests = options.requests ?? [{ id: "r-1", household_id: "h-1", subject_member_id: "m-1" }];
  let files = options.files ?? [];
  const called: string[] = [];
  const removed: string[] = [];
  const filters: string[] = [];

  const client = {
    from(table: string) {
      if (table === "privacy_requests") {
        const query = {
          select: () => query,
          eq: (column: string, value: string) => (filters.push(`${column}=${value}`), query),
          lte: (column: string, value: string) => (filters.push(`${column}<=${value}`), Promise.resolve({ data: requests, error: null })),
        };
        return query;
      }
      if (table === "privacy_file_removals") {
        return {
          select: () => ({ order: () => ({ limit: async () => ({ data: files, error: null }) }) }),
          delete: () => ({
            in: async (_column: string, ids: string[]) => {
              files = files.filter((file) => !ids.includes(file.id));
              return { error: null };
            },
          }),
        };
      }
      throw new Error(`unexpected table: ${table}`);
    },
    rpc: async (name: string, args: { p_request_id: string }) => {
      called.push(`${name}:${args.p_request_id}`);
      if (options.waitsFor) return { data: null, error: { code: "42501", message: options.waitsFor } };
      return { data: { home_closed: options.closes ?? false }, error: options.failFor?.includes(args.p_request_id) ? { code: "42501" } : null };
    },
    storage: {
      from: (bucket: string) => ({
        remove: async (paths: string[]) => {
          if (bucket === options.stuckBucket) return { error: { message: "unavailable" } };
          removed.push(...paths.map((path) => `${bucket}/${path}`));
          return { error: null };
        },
      }),
    },
  };
  return { client: client as never, called, removed, filters, waiting: () => files };
}

beforeEach(() => dispatch.mockClear());

describe("fulfillMaturedDeletions", () => {
  it("asks only for pending deletions past their date, and hands each to the database", async () => {
    const { client, called, filters } = fakeAdminClient();
    const outcomes = await fulfillMaturedDeletions(client, new Date("2026-10-05T00:00:00.000Z"));
    expect(filters).toEqual(["kind=deletion", "status=pending", "acts_at<=2026-10-05T00:00:00.000Z"]);
    expect(called).toEqual(["fulfill_member_deletion:r-1"]);
    expect(outcomes).toEqual([{ requestId: "r-1", householdId: "h-1", subjectMemberId: "m-1", fulfilled: true }]);
    expect(dispatch).toHaveBeenCalledTimes(1);
  });

  it("reports a refused request without stopping the others or announcing it", async () => {
    const { client, called } = fakeAdminClient({
      requests: [
        { id: "r-1", household_id: "h-1", subject_member_id: "m-1" },
        { id: "r-2", household_id: "h-1", subject_member_id: "m-2" },
      ],
      failFor: ["r-1"],
    });
    const outcomes = await fulfillMaturedDeletions(client);
    expect(called).toHaveLength(2);
    expect(outcomes.map((outcome) => [outcome.fulfilled, outcome.error])).toEqual([[false, "42501"], [true, undefined]]);
    expect(dispatch).toHaveBeenCalledTimes(1);
  });

  it.each(["is_owner", "paid_plan"])("lets an owner's request wait on %s, to be tried again", async (waitsFor) => {
    const [outcome] = await fulfillMaturedDeletions(fakeAdminClient({ waitsFor }).client);
    expect(outcome).toMatchObject({ fulfilled: false, error: waitsFor });
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("announces nothing to a home that closed with its owner", async () => {
    const [outcome] = await fulfillMaturedDeletions(fakeAdminClient({ closes: true }).client);
    expect(outcome?.fulfilled).toBe(true);
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("removes files left from an earlier night even when nothing has matured", async () => {
    const { client, removed, waiting } = fakeAdminClient({ requests: [], files: [{ id: "f-1", bucket: "health-records", path: "h-1/scan.pdf" }] });
    expect(await fulfillMaturedDeletions(client)).toEqual([]);
    expect(removed).toEqual(["health-records/h-1/scan.pdf"]);
    expect(waiting()).toEqual([]);
  });
});

describe("removeWaitingFiles", () => {
  it("keeps a file on the list until storage has really removed it", async () => {
    const { client, waiting } = fakeAdminClient({
      files: [
        { id: "f-1", bucket: "avatars", path: "h-1/a.jpg" },
        { id: "f-2", bucket: "health-records", path: "h-1/scan.pdf" },
      ],
      stuckBucket: "health-records",
    });
    expect(await removeWaitingFiles(client)).toEqual({ removed: 1, left: 1 });
    expect(waiting().map((file) => file.id)).toEqual(["f-2"]);
  });
});
