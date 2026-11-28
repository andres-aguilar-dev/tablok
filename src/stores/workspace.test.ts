import { beforeEach, describe, expect, it, vi } from "vitest";

import { api, type ConnectionConfig, type QueryResult, type TableDetails } from "../api/api";
import { queryClient } from "../api/queries";
import { useConfirm } from "./feedback";
import { useSettings } from "./settings";
import { editCount, type Tab, useWorkspace } from "./workspace";

// The store talks to the backend through `api`: replace it so no Tauri runtime is needed
vi.mock("../api/api", async (importOriginal) => {
  const original = await importOriginal<typeof import("../api/api")>();
  const api = Object.fromEntries(Object.keys(original.api).map((name) => [name, vi.fn()]));
  return { ...original, api };
});

const mocked = vi.mocked(api);
const store = () => useWorkspace.getState();
const tabById = (id: string) => store().tabs.find((t) => t.id === id)!;
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const lastLog = (id: string) => tabById(id).log[tabById(id).log.length - 1];

function result(patch: Partial<QueryResult> = {}): QueryResult {
  return {
    kind: "rows",
    columns: [],
    rows: [],
    hasMore: false,
    rowsAffected: null,
    elapsedMs: 12,
    messages: [],
    ...patch,
  };
}

const pg: ConnectionConfig = {
  id: "pg",
  name: "Local",
  engine: "postgres",
  host: "localhost",
  port: 5432,
  username: "postgres",
  database: "app",
  sslMode: "prefer",
  encrypt: false,
  trustCert: false,
  savePassword: true,
};

beforeEach(() => {
  vi.clearAllMocks();
  mocked.closeTab.mockResolvedValue(undefined);
  mocked.cancelQuery.mockResolvedValue(undefined);
  queryClient.clear();
  useSettings.setState({ selectStyle: "star", defaultLimit: 100 });
  useWorkspace.setState({ connections: [pg], focus: null, tabs: [], activeTabId: null });
});

function newTab(): Tab {
  store().newQueryTab("pg", "app");
  return store().tabs[store().tabs.length - 1];
}

describe("edit tracking", () => {
  it("counts edited cells across rows", () => {
    const tab = newTab();
    expect(editCount(tab)).toBe(0);
    expect(editCount({ ...tab, edits: { 0: { 1: "a", 2: null }, 5: { 1: "b" } } })).toBe(3);
  });

  it("records, overwrites and reverts cell edits", () => {
    const { id } = newTab();
    store().setEdit(id, 0, 1, "Ann");
    store().setEdit(id, 0, 2, null); // NULL is an edit too
    store().setEdit(id, 3, 1, "Bob");
    store().setEdit(id, 0, 1, "Anna");
    expect(tabById(id).edits).toEqual({ 0: { 1: "Anna", 2: null }, 3: { 1: "Bob" } });

    // `undefined` reverts the cell, and a row with no edits left disappears
    store().setEdit(id, 3, 1, undefined);
    expect(tabById(id).edits).toEqual({ 0: { 1: "Anna", 2: null } });
    expect(editCount(tabById(id))).toBe(2);
  });

  it("doesn't mutate the previous edits object", () => {
    const { id } = newTab();
    store().setEdit(id, 0, 1, "a");
    const before = tabById(id).edits;
    store().setEdit(id, 0, 2, "b");
    expect(before).toEqual({ 0: { 1: "a" } });
  });

  it("discards every edit", () => {
    const { id } = newTab();
    store().setEdit(id, 0, 1, "a");
    store().discard(id);
    expect(tabById(id).edits).toEqual({});
  });
});

describe("tabs", () => {
  it("numbers query tabs, ignoring table tabs, and activates the new one", () => {
    useWorkspace.setState({
      tabs: [{ ...newTab(), id: "table", table: { schema: "public", name: "users", kind: "table" } }],
    });
    const first = newTab();
    const second = newTab();
    expect([first.title, second.title]).toEqual(["Query 1", "Query 2"]);
    expect(store().activeTabId).toBe(second.id);
    expect(first.id).not.toBe(second.id);
  });

  it("opens a schema's diagram once, without counting it as a query tab", () => {
    store().openDiagram("pg", "app", "public");
    const diagram = store().tabs[0];
    expect(diagram).toMatchObject({ title: "public", diagram: { schema: "public" }, sql: "" });
    newTab();
    store().openDiagram("pg", "app", "public");
    expect(store().tabs).toHaveLength(2);
    expect(store().activeTabId).toBe(diagram.id);
    expect(store().tabs[1].title).toBe("Query 1");
  });

  it("activates the neighbour when closing the active tab", async () => {
    const [a, b, c] = [newTab(), newTab(), newTab()];
    store().setActive(b.id);
    await store().closeTab(b.id);
    expect(store().tabs.map((t) => t.id)).toEqual([a.id, c.id]);
    expect(store().activeTabId).toBe(c.id);

    await store().closeTab(c.id);
    expect(store().activeTabId).toBe(a.id);
    await store().closeTab(a.id);
    expect(store().activeTabId).toBeNull();
    expect(mocked.closeTab).toHaveBeenCalledTimes(3);
  });

  it("keeps the active tab when closing another one", async () => {
    const [a, b] = [newTab(), newTab()];
    await store().closeTab(a.id);
    expect(store().activeTabId).toBe(b.id);
  });

  it("asks before closing a tab with unsaved edits", async () => {
    const tab = newTab();
    store().setEdit(tab.id, 0, 0, "x");

    const closing = store().closeTab(tab.id);
    expect(useConfirm.getState().request?.message).toMatch(/1 unsaved change/);
    useConfirm.getState().request!.resolve(false);
    await closing;
    expect(store().tabs).toHaveLength(1);

    const again = store().closeTab(tab.id);
    useConfirm.getState().request!.resolve(true);
    await again;
    expect(store().tabs).toHaveLength(0);
  });

  it("cancels the running query of a closed tab", async () => {
    const tab = newTab();
    store().updateTab(tab.id, { status: "running" });
    await store().closeTab(tab.id);
    expect(mocked.cancelQuery).toHaveBeenCalledWith(tab.id);
  });

  it("closes every tab of a connection", () => {
    const a = newTab();
    store().newQueryTab("other", "db");
    const other = store().tabs[1];
    const b = newTab();

    store().setActive(other.id);
    store().closeConnectionTabs("pg");
    expect(store().tabs.map((t) => t.id)).toEqual([other.id]);
    expect(store().activeTabId).toBe(other.id);

    useWorkspace.setState({ tabs: [a, other, b], activeTabId: b.id });
    store().closeConnectionTabs("pg");
    expect(store().activeTabId).toBe(other.id);
    store().closeConnectionTabs("other");
    expect(store().activeTabId).toBeNull();
  });
});

describe("run", () => {
  it("ignores empty SQL", async () => {
    const tab = newTab();
    store().updateTab(tab.id, { sql: "  \n " });
    await store().run(tab.id);
    expect(mocked.runQuery).not.toHaveBeenCalled();
    expect(tabById(tab.id).status).toBe("idle");
  });

  it("stores the result, clears the edits and logs a summary", async () => {
    const tab = newTab();
    store().updateTab(tab.id, { sql: "select 1" });
    store().setEdit(tab.id, 0, 0, "x");
    mocked.runQuery.mockResolvedValue(result({ rows: [["1"], ["2"]], hasMore: true, messages: ["NOTICE: hi"] }));

    await store().run(tab.id);
    expect(mocked.runQuery).toHaveBeenCalledWith({
      tabId: tab.id,
      connectionId: "pg",
      database: "app",
      sql: "select 1",
      record: false,
    });
    const done = tabById(tab.id);
    expect(done).toMatchObject({ status: "done", executedSql: "select 1", edits: {}, panel: "results" });
    expect(done.log.map((entry) => entry.text)).toEqual(["NOTICE: hi", "2 row(s) in 0.012 s (truncated at 10,000)"]);
  });

  it("shows the messages panel for commands", async () => {
    const tab = newTab();
    mocked.runQuery.mockResolvedValue(result({ kind: "command", rowsAffected: 3, elapsedMs: 1500 }));
    await store().run(tab.id, { sql: "delete from t" });
    expect(tabById(tab.id).panel).toBe("messages");
    expect(lastLog(tab.id)?.text).toBe("Executed in 1.500 s · 3 row(s) affected");
  });

  it("logs errors and keeps the previous result", async () => {
    const tab = newTab();
    mocked.runQuery.mockResolvedValueOnce(result({ rows: [["1"]] }));
    await store().run(tab.id, { sql: "select 1" });
    mocked.runQuery.mockRejectedValueOnce('relation "nope" does not exist');
    await store().run(tab.id, { sql: "select * from nope" });

    const failed = tabById(tab.id);
    expect(failed).toMatchObject({ status: "error", panel: "messages", executedSql: "select 1" });
    expect(failed.result?.rows).toEqual([["1"]]);
    expect(lastLog(tab.id)).toMatchObject({ kind: "error", text: 'relation "nope" does not exist' });
  });

  it("records user runs in the history and refreshes it, even when they fail", async () => {
    const tab = newTab();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    mocked.runQuery.mockRejectedValueOnce("syntax error");
    await store().run(tab.id, { sql: "selec 1", record: true });
    expect(mocked.runQuery).toHaveBeenCalledWith(expect.objectContaining({ sql: "selec 1", record: true }));
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["history"] });

    invalidate.mockClear();
    mocked.runQuery.mockResolvedValueOnce(result());
    await store().run(tab.id, { sql: "select 1" });
    expect(mocked.runQuery).toHaveBeenLastCalledWith(expect.objectContaining({ record: false }));
    expect(invalidate).not.toHaveBeenCalledWith({ queryKey: ["history"] });
  });

  it("doesn't start a second run while one is in progress", async () => {
    const tab = newTab();
    store().updateTab(tab.id, { status: "running" });
    await store().run(tab.id, { sql: "select 1" });
    expect(mocked.runQuery).not.toHaveBeenCalled();
  });
});

describe("openQuery", () => {
  it("opens the SQL in a new tab on its connection, and runs it as a user run", async () => {
    mocked.runQuery.mockResolvedValue(result());
    store().openQuery("pg", "school", "select 2");
    const opened = store().tabs[0];
    expect(opened).toMatchObject({ connectionId: "pg", database: "school", sql: "select 2", status: "idle" });
    expect(store().activeTabId).toBe(opened.id);
    expect(mocked.runQuery).not.toHaveBeenCalled();

    store().openQuery("pg", "school", "select 3", { run: true });
    await flush();
    expect(mocked.runQuery).toHaveBeenCalledWith(expect.objectContaining({ sql: "select 3", record: true }));
  });

  it("does nothing for a connection that no longer exists", () => {
    store().openQuery("gone", "app", "select 1", { run: true });
    expect(store().tabs).toEqual([]);
    expect(mocked.runQuery).not.toHaveBeenCalled();
  });
});

describe("saved queries", () => {
  const saved = {
    id: "q1",
    connectionId: "pg",
    database: "school",
    name: "Active users",
    sql: "select 1",
    createdAt: 1,
    updatedAt: 1,
  };

  it("opens a saved query in a linked tab, and focuses that tab the next time", async () => {
    mocked.runQuery.mockResolvedValue(result());
    store().openSaved(saved);
    const tab = store().tabs[0];
    expect(tab).toMatchObject({ title: "Active users", sql: "select 1", savedQueryId: "q1", savedSql: "select 1" });

    newTab();
    store().openSaved(saved, { run: true });
    await flush();
    expect(store().tabs).toHaveLength(2);
    expect(store().activeTabId).toBe(tab.id);
    expect(mocked.runQuery).toHaveBeenCalledWith(expect.objectContaining({ tabId: tab.id, record: true }));
  });

  it("links a query tab to a new saved query, but not a table tab", () => {
    const tab = newTab();
    store().updateTab(tab.id, { sql: "select 2" });
    store().syncSaved({ ...saved, sql: "select 2" }, tab.id);
    expect(tabById(tab.id)).toMatchObject({ title: "Active users", savedQueryId: "q1", savedSql: "select 2" });

    const table = { ...tab, id: "table-tab", table: { schema: "public", name: "users", kind: "table" as const } };
    useWorkspace.setState((state) => ({
      tabs: [...state.tabs, { ...table, title: "users", savedQueryId: undefined }],
    }));
    store().syncSaved({ ...saved, id: "q2" }, "table-tab");
    expect(tabById("table-tab")).toMatchObject({ title: "users", savedQueryId: undefined });
  });

  it("unlinks the tabs of a deleted saved query and keeps them open", () => {
    store().openSaved(saved);
    const tab = store().tabs[0];
    store().unlinkSaved("q1");
    expect(tabById(tab.id)).toMatchObject({ title: "Active users", savedQueryId: undefined, savedSql: undefined });
  });
});

describe("browseTable", () => {
  const users = { schema: "public", name: "users", kind: "table" as const };
  const details = {
    columns: [
      { name: "id", isPrimaryKey: true },
      { name: "name", isPrimaryKey: false },
    ],
  } as TableDetails;

  it("opens the table ordered by its primary key and runs the query", async () => {
    mocked.tableDetails.mockResolvedValue(details);
    mocked.runQuery.mockResolvedValue(result());

    store().browseTable("pg", "app", users);
    const tab = store().tabs[0];
    expect(tab).toMatchObject({ title: "users", sql: "SELECT *\nFROM public.users\nLIMIT 100" });
    expect(store().focus).toEqual({ connectionId: "pg", database: "app" });

    await flush();
    expect(tabById(tab.id).sql).toBe("SELECT *\nFROM public.users\nORDER BY id\nLIMIT 100");
    expect(mocked.runQuery).toHaveBeenCalledWith(expect.objectContaining({ sql: tabById(tab.id).sql }));
    // Opening a table runs its query automatically: that's not a run for the history
    expect(mocked.runQuery).toHaveBeenCalledWith(expect.objectContaining({ record: false }));
  });

  it("still runs the plain query when the details can't be loaded", async () => {
    mocked.tableDetails.mockRejectedValue("permission denied");
    mocked.runQuery.mockResolvedValue(result());
    store().browseTable("pg", "app", users);
    await flush();
    expect(mocked.runQuery).toHaveBeenCalledWith(
      expect.objectContaining({ sql: "SELECT *\nFROM public.users\nLIMIT 100" }),
    );
  });

  it("reuses the tab of a table that is already open", async () => {
    mocked.tableDetails.mockResolvedValue(details);
    mocked.runQuery.mockResolvedValue(result());
    store().browseTable("pg", "app", users);
    await flush();
    newTab();

    store().browseTable("pg", "app", users, "structure");
    expect(store().tabs).toHaveLength(2);
    expect(store().activeTabId).toBe(store().tabs[0].id);
    expect(store().tabs[0].view).toBe("structure");
    expect(mocked.runQuery).toHaveBeenCalledTimes(1);
  });

  it("doesn't run the query when opened on the structure view", async () => {
    mocked.tableDetails.mockResolvedValue(details);
    store().browseTable("pg", "app", users, "structure");
    await flush();
    expect(mocked.runQuery).not.toHaveBeenCalled();
    expect(store().tabs[0].status).toBe("idle");
  });
});

describe("save", () => {
  const target = { schema: "public", table: "users" };
  const changes = [{ key: [{ column: "id", value: "1" }], values: [{ column: "name", value: "Ann" }] }];

  it("applies the changes and reloads the last executed query", async () => {
    const tab = newTab();
    mocked.runQuery.mockResolvedValue(result());
    await store().run(tab.id, { sql: "select * from users" });
    store().updateTab(tab.id, { sql: "edited in the editor" });
    mocked.applyChanges.mockResolvedValue(1);

    await store().save(tab.id, target, changes);
    expect(mocked.applyChanges).toHaveBeenCalledWith({
      tabId: tab.id,
      connectionId: "pg",
      database: "app",
      ...target,
      changes,
    });
    expect(mocked.runQuery).toHaveBeenLastCalledWith(expect.objectContaining({ sql: "select * from users" }));
    expect(tabById(tab.id).saving).toBe(false);
  });

  it("keeps the edits and logs the error when saving fails", async () => {
    const tab = newTab();
    store().setEdit(tab.id, 0, 1, "Ann");
    mocked.applyChanges.mockRejectedValue("Row 1 would affect 2 rows (expected 1). No changes were saved.");

    await store().save(tab.id, target, changes);
    const failed = tabById(tab.id);
    expect(failed).toMatchObject({ saving: false, panel: "messages", edits: { 0: { 1: "Ann" } } });
    expect(lastLog(tab.id)).toMatchObject({ kind: "error", text: expect.stringMatching(/would affect 2 rows/) });
    expect(mocked.runQuery).not.toHaveBeenCalled();
  });

  it("does nothing without changes", async () => {
    const tab = newTab();
    await store().save(tab.id, target, []);
    expect(mocked.applyChanges).not.toHaveBeenCalled();
  });
});

describe("restoreSession", () => {
  it("reopens the saved tabs of existing connections, idle (they load once shown)", async () => {
    useWorkspace.setState({
      tabs: [],
      activeTabId: null,
      connections: [{ id: "pg", engine: "postgres" } as ConnectionConfig],
    });
    localStorage.setItem(
      "tablok-session",
      JSON.stringify({
        version: 1,
        activeTabId: "t1",
        tabs: [
          {
            id: "t1",
            title: "users",
            connectionId: "pg",
            database: "app",
            view: "data",
            sql: "SELECT 1",
            table: { schema: "public", name: "users", kind: "table" },
          },
          { id: "t2", title: "Old", connectionId: "deleted", database: "app", view: "data", sql: "SELECT 2" },
        ],
      }),
    );
    mocked.runQuery.mockResolvedValue(result());
    store().restoreSession();
    expect(store().tabs.map((t) => t.id)).toEqual(["t1"]);
    expect(store().activeTabId).toBe("t1");
    await flush();
    expect(store().tabs[0].status).toBe("idle");
    expect(mocked.runQuery).not.toHaveBeenCalled();
  });
});
