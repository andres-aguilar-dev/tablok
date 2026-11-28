import { describe, expect, it } from "vitest";

import type { ConnectionConfig } from "../api/api";
import type { Tab } from "../stores/workspace";
import { restoredTabs, sessionOf } from "./session";

const tab = (id: string, patch: Partial<Tab> = {}): Tab => ({
  id,
  title: id,
  connectionId: "pg",
  database: "app",
  view: "data",
  sql: "SELECT 1",
  status: "done",
  saving: false,
  edits: { 0: { 1: "x" } },
  panel: "messages",
  log: [{ at: 1, kind: "info", text: "ok" }],
  ...patch,
});
const connections = [{ id: "pg" }, { id: "ms" }] as ConnectionConfig[];

describe("session", () => {
  it("keeps what a tab points to, not its results or edits", () => {
    const filters = [{ id: "f1", column: "id", op: "gt" as const, value: "3" }];
    const saved = sessionOf(
      [
        tab("a", {
          table: { schema: "public", name: "users", kind: "table" },
          filters,
          sort: { column: "id", descending: true },
        }),
      ],
      "a",
    );
    const json = JSON.parse(JSON.stringify(saved));
    expect(json.tabs[0]).not.toHaveProperty("edits");
    expect(json.tabs[0]).not.toHaveProperty("log");
    const { tabs, activeTabId } = restoredTabs(json, connections);
    expect(activeTabId).toBe("a");
    expect(tabs[0]).toMatchObject({ id: "a", status: "idle", edits: {}, log: [], panel: "results", filters });
    expect(tabs[0].sort).toEqual({ column: "id", descending: true });
  });

  it("drops tabs of deleted connections and falls back to the first tab", () => {
    const saved = sessionOf([tab("a", { connectionId: "gone" }), tab("b"), tab("c", { connectionId: "ms" })], "a");
    const { tabs, activeTabId } = restoredTabs(saved, connections);
    expect(tabs.map((t) => t.id)).toEqual(["b", "c"]);
    expect(activeTabId).toBe("b");
  });

  it("ignores anything that isn't a saved session", () => {
    expect(restoredTabs(null, connections).tabs).toEqual([]);
    expect(restoredTabs({ version: 2, tabs: [] }, connections).tabs).toEqual([]);
    expect(restoredTabs({ version: 1, tabs: [{ id: 3 }, null] }, connections).tabs).toEqual([]);
  });

  it("keeps diagram tabs", () => {
    const saved = sessionOf([tab("a", { sql: "", diagram: { schema: "public" } })], "a");
    const [restored] = restoredTabs(JSON.parse(JSON.stringify(saved)), connections).tabs;
    expect(restored).toMatchObject({ id: "a", diagram: { schema: "public" }, status: "idle" });
  });

  it("a structure view needs a table", () => {
    const saved = sessionOf([tab("a", { view: "structure" })], "a");
    expect(restoredTabs(saved, connections).tabs[0].view).toBe("data");
  });
});
