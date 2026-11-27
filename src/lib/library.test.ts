import { describe, expect, it } from "vitest";

import type { ConnectionConfig, Folder, Tag } from "../api/api";
import {
  byOrder,
  dropTarget,
  groupConnections,
  isSamePlace,
  moveConnection,
  reorderFolders,
  tagOf,
  uniqueName,
} from "./library";

function connection(id: string, patch: Partial<ConnectionConfig> = {}): ConnectionConfig {
  return {
    id,
    name: id.toUpperCase(),
    engine: "postgres",
    host: "localhost",
    port: 5432,
    username: "postgres",
    database: "",
    sslMode: "prefer",
    encrypt: false,
    trustCert: false,
    savePassword: false,
    ...patch,
  };
}

const folder = (id: string, order: number): Folder => ({ id, name: id, order, collapsed: false, color: "#6b7280" });

/** `id:folder:order` of each connection, in list order */
const layout = (connections: ConnectionConfig[]) =>
  connections.map((c) => `${c.id}:${c.folderId ?? "-"}:${c.order ?? 0}`);

describe("byOrder", () => {
  it("sorts by order and keeps the list order for ties and missing orders", () => {
    const items = [{ id: "a", order: 2 }, { id: "b" }, { id: "c", order: 1 }, { id: "d", order: 0 }];
    expect(byOrder(items).map((i) => i.id)).toEqual(["b", "d", "c", "a"]);
  });
});

describe("groupConnections", () => {
  it("puts each connection in its folder, in order, and the rest at the root", () => {
    const connections = [
      connection("a", { folderId: "f", order: 1 }),
      connection("b"),
      connection("c", { folderId: "f", order: 0 }),
      connection("d", { folderId: null, order: 1 }),
      connection("e", { folderId: "g" }),
    ];
    const groups = groupConnections(connections, [folder("g", 1), folder("f", 0), folder("empty", 2)]);
    expect(groups.folders.map((g) => [g.folder.id, g.connections.map((c) => c.id)])).toEqual([
      ["f", ["c", "a"]],
      ["g", ["e"]],
      ["empty", []],
    ]);
    expect(groups.root.map((c) => c.id)).toEqual(["b", "d"]);
  });

  it("treats connections in a folder that no longer exists as root connections", () => {
    const groups = groupConnections([connection("a", { folderId: "gone" }), connection("b")], []);
    expect(groups.folders).toEqual([]);
    expect(groups.root.map((c) => c.id)).toEqual(["a", "b"]);
  });
});

describe("tagOf", () => {
  const tags: Tag[] = [{ id: "production", name: "Production", color: "#ef4444", builtin: true }];

  it("finds the connection's tag and ignores missing or deleted ones", () => {
    expect(tagOf(connection("a", { tagId: "production" }), tags)?.name).toBe("Production");
    expect(tagOf(connection("a", { tagId: "deleted" }), tags)).toBeUndefined();
    expect(tagOf(connection("a"), tags)).toBeUndefined();
    expect(tagOf(undefined, tags)).toBeUndefined();
  });
});

describe("dropTarget", () => {
  const connections = [
    connection("a", { order: 0 }),
    connection("b", { order: 1 }),
    connection("c", { order: 2 }),
    connection("x", { folderId: "f", order: 0 }),
  ];

  it("drops before or after a connection, counting without the dragged one", () => {
    expect(dropTarget(connections, "a", { connectionId: "c", after: false })).toEqual({ folderId: null, index: 1 });
    expect(dropTarget(connections, "a", { connectionId: "c", after: true })).toEqual({ folderId: null, index: 2 });
    expect(dropTarget(connections, "c", { connectionId: "a", after: false })).toEqual({ folderId: null, index: 0 });
    expect(dropTarget(connections, "b", { connectionId: "x", after: true })).toEqual({ folderId: "f", index: 1 });
  });

  it("drops at the end of a folder or the root", () => {
    expect(dropTarget(connections, "a", { folderId: "f" })).toEqual({ folderId: "f", index: 1 });
    expect(dropTarget(connections, "x", { folderId: null })).toEqual({ folderId: null, index: 3 });
    expect(dropTarget(connections, "a", { folderId: null })).toEqual({ folderId: null, index: 2 });
  });

  it("ignores drops on itself or on unknown connections", () => {
    expect(dropTarget(connections, "a", { connectionId: "a", after: true })).toBeNull();
    expect(dropTarget(connections, "a", { connectionId: "nope", after: true })).toBeNull();
  });
});

describe("moveConnection", () => {
  const connections = [
    connection("a", { order: 0 }),
    connection("b", { order: 1 }),
    connection("c", { order: 2 }),
    connection("x", { folderId: "f", order: 0 }),
  ];

  it("reorders within a level", () => {
    expect(layout(moveConnection(connections, "c", null, 0))).toEqual(["a:-:1", "b:-:2", "c:-:0", "x:f:0"]);
  });

  it("moves between levels and closes the gap it leaves", () => {
    const moved = moveConnection(connections, "a", "f", 99);
    expect(layout(moved)).toEqual(["a:f:1", "b:-:0", "c:-:1", "x:f:0"]);
    expect(layout(moveConnection(moved, "x", null, 1))).toEqual(["a:f:0", "b:-:0", "c:-:2", "x:-:1"]);
  });

  it("matches what a drop computes", () => {
    const target = dropTarget(connections, "a", { connectionId: "c", after: true })!;
    const moved = moveConnection(connections, "a", target.folderId, target.index);
    expect(groupConnections(moved, [folder("f", 0)]).root.map((c) => c.id)).toEqual(["b", "c", "a"]);
  });
});

describe("isSamePlace", () => {
  const connections = [connection("a", { order: 0 }), connection("b", { order: 1 })];

  it("detects drops that wouldn't move anything", () => {
    expect(isSamePlace(connections, "a", null, 0)).toBe(true);
    expect(isSamePlace(connections, "b", null, 1)).toBe(true);
    expect(isSamePlace(connections, "b", null, 5)).toBe(true);
    expect(isSamePlace(connections, "a", null, 1)).toBe(false);
    expect(isSamePlace(connections, "a", "f", 0)).toBe(false);
  });
});

describe("reorderFolders", () => {
  const folders = [folder("a", 0), folder("b", 1), folder("c", 2)];

  it("moves a folder before or after another and renumbers", () => {
    expect(reorderFolders(folders, "c", "a", false).map((f) => `${f.id}${f.order}`)).toEqual(["c0", "a1", "b2"]);
    expect(reorderFolders(folders, "a", "b", true).map((f) => `${f.id}${f.order}`)).toEqual(["b0", "a1", "c2"]);
  });

  it("leaves the order alone for unknown or identical folders", () => {
    expect(reorderFolders(folders, "a", "a", true).map((f) => f.id)).toEqual(["a", "b", "c"]);
    expect(reorderFolders(folders, "a", "nope", true).map((f) => f.id)).toEqual(["a", "b", "c"]);
  });
});

describe("uniqueName", () => {
  it("numbers names that are taken", () => {
    expect(uniqueName("New folder", [])).toBe("New folder");
    expect(uniqueName("New folder", ["new folder"])).toBe("New folder 2");
    expect(uniqueName("New folder", ["New folder", "New folder 2"])).toBe("New folder 3");
  });
});
