import { describe, expect, it } from "vitest";

import type { ColumnCategory, ColumnDetail, QueryResult, ResultColumn, TableDetails } from "../api/api";
import { buildChanges, type EditTarget, editability, editTarget } from "./editing";

const USERS: EditTarget = { schema: "public", table: "users" };

function col(
  name: string,
  source: Partial<NonNullable<ResultColumn["source"]>> | null = {},
  category: ColumnCategory = "text",
): ResultColumn {
  return {
    name,
    typeName: "text",
    category,
    source: source === null ? null : { schema: "public", table: "users", column: name, ...source },
  };
}

function rows(columns: ResultColumn[], data: (string | null)[][] = []): QueryResult {
  return { kind: "rows", columns, rows: data, hasMore: false, rowsAffected: null, elapsedMs: 1, messages: [] };
}

function detail(name: string, extra: Partial<ColumnDetail> = {}): ColumnDetail {
  return {
    name,
    dataType: "text",
    nullable: true,
    default: null,
    isPrimaryKey: false,
    isIdentity: false,
    isGenerated: false,
    comment: null,
    ...extra,
  };
}

function table(columns: ColumnDetail[], kind: TableDetails["kind"] = "table"): TableDetails {
  return {
    schema: "public",
    name: "users",
    kind,
    columns,
    indexes: [],
    foreignKeys: [],
    rowEstimate: null,
    sizeBytes: null,
    comment: null,
  };
}

const usersDetails = table([detail("id", { isPrimaryKey: true, isIdentity: true }), detail("name"), detail("email")]);

describe("editTarget", () => {
  it("is null without a row result", () => {
    expect(editTarget(undefined)).toBeNull();
    expect(editTarget({ ...rows([col("id")]), kind: "command" })).toBeNull();
  });

  it("uses the table of a table tab, whatever the columns say", () => {
    const tab = { schema: "sales", table: "orders" };
    expect(editTarget(rows([col("id", null)]), tab)).toBe(tab);
  });

  it("infers the single source table of a free-form query", () => {
    expect(editTarget(rows([col("id"), col("name"), col("expr", null)]))).toEqual(USERS);
  });

  it("is null when the columns come from several tables or none", () => {
    const join = rows([col("id"), col("total", { table: "orders" })]);
    expect(editTarget(join)).toBeNull();
    expect(editTarget(rows([col("now", null)]))).toBeNull();
  });

  it("tells apart tables with the same name in different schemas", () => {
    expect(editTarget(rows([col("id"), col("id", { schema: "archive" })]))).toBeNull();
  });
});

describe("editability", () => {
  it("is silently read-only while there is no result or the details are loading", () => {
    expect(editability(undefined, "postgres", USERS, usersDetails)).toEqual({ editable: false, reason: "" });
    expect(editability(rows([col("id")]), "postgres", USERS, undefined)).toEqual({ editable: false, reason: "" });
  });

  it("explains why a result can't be edited", () => {
    const result = rows([col("id"), col("name")]);
    expect(editability(result, "postgres", null, usersDetails)).toMatchObject({
      editable: false,
      reason: expect.stringMatching(/single table/),
    });
    expect(editability(result, "postgres", USERS, table(usersDetails.columns, "view"))).toMatchObject({
      reason: expect.stringMatching(/view/),
    });
    expect(editability(result, "postgres", USERS, table([detail("id"), detail("name")]))).toMatchObject({
      reason: expect.stringMatching(/no primary key/),
    });
  });

  it("is read-only on read-only connections, and SQLite rowid keys stay editable", () => {
    const result = rows([col("id"), col("name")]);
    expect(editability(result, "sqlite", USERS, usersDetails, true)).toEqual({
      editable: false,
      reason: "Read-only: the connection opens the file read-only",
    });
    // An INTEGER PRIMARY KEY (identity) can be updated in SQLite, unlike an IDENTITY in SQL Server
    const sqlite = editability(result, "sqlite", USERS, usersDetails);
    expect(sqlite.editable && [...sqlite.columns]).toEqual([0, 1]);
    const sqlserver = editability(result, "sqlserver", USERS, usersDetails);
    expect(sqlserver.editable && [...sqlserver.columns]).toEqual([1]);
  });

  it("requires every primary key column in the result", () => {
    const details = table([
      detail("tenant", { isPrimaryKey: true }),
      detail("id", { isPrimaryKey: true }),
      detail("name"),
    ]);
    const result = rows([col("id"), col("name")]);
    expect(editability(result, "postgres", USERS, details)).toEqual({
      editable: false,
      reason: 'Read-only: missing key column "tenant"',
    });
  });

  it("only accepts key columns that come from the edited table", () => {
    // `id` comes from another table (e.g. a join alias): it can't identify the row
    const result = rows([col("id", { table: "orders" }), col("name")]);
    expect(editability(result, "postgres", USERS, usersDetails)).toMatchObject({
      editable: false,
      reason: expect.stringMatching(/"id"/),
    });
  });

  it("maps composite keys to their position in the result", () => {
    const details = table([
      detail("tenant", { isPrimaryKey: true }),
      detail("id", { isPrimaryKey: true }),
      detail("name"),
    ]);
    const result = rows([col("name"), col("id"), col("tenant")]);
    const state = editability(result, "postgres", USERS, details);
    expect(state.editable && state.keys).toEqual([
      { column: "tenant", index: 2 },
      { column: "id", index: 1 },
    ]);
  });

  it("matches the result column by its source, not by its alias", () => {
    const result = rows([
      { ...col("id"), name: "user_id" },
      { ...col("name"), name: "full_name" },
    ]);
    const state = editability(result, "postgres", USERS, usersDetails);
    expect(state.editable && state.keys).toEqual([{ column: "id", index: 0 }]);
    expect(state.editable && [...state.columns]).toEqual([0, 1]);
  });

  it("excludes computed, foreign, binary and generated columns", () => {
    const details = table([
      detail("id", { isPrimaryKey: true }),
      detail("name"),
      detail("avatar", { dataType: "bytea" }),
      detail("slug", { isGenerated: true }),
    ]);
    const result = rows([
      col("id"),
      col("name"),
      col("avatar", {}, "binary"),
      col("slug"),
      col("upper", null),
      col("total", { table: "orders" }),
      col("dropped"), // in the result but not in the details
    ]);
    const state = editability(result, "postgres", USERS, details);
    expect(state.editable && [...state.columns]).toEqual([0, 1]);
  });

  it("lets Postgres edit identity columns but not SQL Server", () => {
    const result = rows([col("id"), col("name")]);
    const pg = editability(result, "postgres", USERS, usersDetails);
    const ms = editability(result, "sqlserver", USERS, usersDetails);
    expect(pg.editable && [...pg.columns]).toEqual([0, 1]);
    expect(ms.editable && [...ms.columns]).toEqual([1]);
    // The identity column still identifies the row
    expect(ms.editable && ms.keys).toEqual([{ column: "id", index: 0 }]);
  });
});

describe("buildChanges", () => {
  const result = rows(
    [col("id"), { ...col("name"), name: "full_name" }, col("email")],
    [
      ["1", "Ann", "ann@example.com"],
      ["2", "Bob", null],
    ],
  );
  const keys = [{ column: "id", index: 0 }];

  it("is empty without edits", () => {
    expect(buildChanges(result, {}, keys)).toEqual([]);
  });

  it("turns each edited row into one change keyed by its original values", () => {
    const changes = buildChanges(result, { 1: { 1: "Robert", 2: null } }, keys);
    expect(changes).toEqual([
      {
        key: [{ column: "id", value: "2" }],
        values: [
          // The source column name is used, not the result alias
          { column: "name", value: "Robert" },
          { column: "email", value: null },
        ],
      },
    ]);
  });

  it("uses the original key even when the key itself is edited", () => {
    const changes = buildChanges(result, { 0: { 0: "10" } }, keys);
    expect(changes).toEqual([{ key: [{ column: "id", value: "1" }], values: [{ column: "id", value: "10" }] }]);
  });

  it("supports composite keys and several rows", () => {
    const composite = [
      { column: "id", index: 0 },
      { column: "email", index: 2 },
    ];
    const changes = buildChanges(result, { 0: { 1: "A" }, 1: { 1: "B" } }, composite);
    expect(changes.map((change) => change.key)).toEqual([
      [
        { column: "id", value: "1" },
        { column: "email", value: "ann@example.com" },
      ],
      [
        { column: "id", value: "2" },
        { column: "email", value: null },
      ],
    ]);
  });
});
