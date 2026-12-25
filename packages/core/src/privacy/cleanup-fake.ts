/** The in-memory Supabase the cleanup tests run against (never shipped: only `*.test.ts` import it). */
export type Row = Record<string, unknown>;
export type Tables = Record<string, Row[]>;

/** A tiny in-memory Supabase fake supporting the chains cleanup.ts uses. */
export function makeDb(tables: Tables, options: { failing?: Record<string, string>; removed?: string[]; storageFails?: boolean } = {}) {
  function from(name: string) {
    const table = tables[name] ?? (tables[name] = []);
    const state: { mode: string; filters: [string, string, unknown][]; patch: Row | null; inserted: Row[] | null; limit: number; from: number } = {
      mode: "select",
      filters: [],
      patch: null,
      inserted: null,
      limit: 1000,
      from: 0,
    };
    const match = (row: Row) =>
      state.filters.every(([op, col, val]) => {
        const cell = row[col];
        if (op === "eq") return cell === val;
        if (op === "is") return val === null ? cell === null || cell === undefined : cell === val;
        if (op === "lt") return cell != null && (cell as never) < (val as never);
        if (op === "gt") return cell != null && (cell as never) > (val as never);
        if (op === "in") return (val as unknown[]).includes(cell);
        if (op === "not-is") return val === null ? cell !== null && cell !== undefined : true;
        if (op === "not-in") {
          const list = String(val).replace(/^\(|\)$/g, "").split(",").filter(Boolean);
          return !list.includes(String(cell));
        }
        return true;
      });
    const run = () => {
      const failure = options.failing?.[`${name}.${state.mode}`];
      if (failure) return { data: null, error: { code: failure } };
      if (state.mode === "insert") {
        for (const r of state.inserted ?? []) table.push({ ...r });
        return { data: null, error: null };
      }
      if (state.mode === "update") {
        const hit = table.filter(match);
        for (const r of hit) Object.assign(r, state.patch);
        return { data: hit.map((r) => ({ ...r })), error: null };
      }
      if (state.mode === "delete") {
        const hit = table.filter(match);
        for (const r of hit) table.splice(table.indexOf(r), 1);
        return { data: hit.map((r) => ({ ...r })), error: null };
      }
      const hit = table.filter(match).sort((a, b) => (String(a.id) < String(b.id) ? -1 : 1));
      return { data: hit.slice(state.from, state.from + state.limit).map((r) => ({ ...r })), error: null };
    };
    const api: Record<string, unknown> = {
      select: () => api,
      insert: (rows: Row | Row[]) => {
        state.mode = "insert";
        state.inserted = Array.isArray(rows) ? rows : [rows];
        return api;
      },
      update: (patch: Row) => {
        state.mode = "update";
        state.patch = patch;
        return api;
      },
      delete: () => {
        state.mode = "delete";
        return api;
      },
      eq: (col: string, val: unknown) => (state.filters.push(["eq", col, val]), api),
      is: (col: string, val: unknown) => (state.filters.push(["is", col, val]), api),
      lt: (col: string, val: unknown) => (state.filters.push(["lt", col, val]), api),
      in: (col: string, val: unknown) => (state.filters.push(["in", col, val]), api),
      not: (col: string, op: string, val: unknown) => (state.filters.push([`not-${op}`, col, val]), api),
      gt: (col: string, val: unknown) => (state.filters.push(["gt", col, val]), api),
      order: () => api,
      limit: (count: number) => ((state.limit = Math.min(count, 1000)), api),
      range: (from: number, to: number) => ((state.from = from), (state.limit = to - from + 1), api),
      then: (resolve: (v: unknown) => void, reject: (e: unknown) => void) => {
        try {
          resolve(run());
        } catch (e) {
          reject(e);
        }
      },
    };
    return api;
  }
  const storage = {
    from: () => ({
      remove: async (paths: string[]) => {
        if (options.storageFails) return { data: null, error: { message: "down" } };
        options.removed?.push(...paths);
        return { data: [], error: null };
      },
    }),
  };
  return { from, storage } as never;
}
