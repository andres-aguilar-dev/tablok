import { describe, expect, it } from "vitest";

import { stripLiterals, writeRisk } from "./safety";

const reads = (sql: string) => expect(writeRisk(sql), sql).toEqual({ writes: false, destructive: false });
const writes = (sql: string) => expect(writeRisk(sql), sql).toEqual({ writes: true, destructive: false });
const destroys = (sql: string) => expect(writeRisk(sql), sql).toEqual({ writes: true, destructive: true });

describe("writeRisk", () => {
  it("lets reads through", () => {
    reads("SELECT * FROM users");
    reads("  select id from t where a = 1;  select 2 ");
    reads("WITH x AS (SELECT 1) SELECT * FROM x");
    reads("EXPLAIN SELECT * FROM t");
    reads("SHOW search_path");
    reads("(SELECT 1) UNION (SELECT 2)");
    reads("PRAGMA table_info(users)");
    reads("BEGIN; SELECT 1; COMMIT;");
    reads("");
  });

  it("flags writes", () => {
    writes("INSERT INTO t VALUES (1)");
    writes("update t set a = 1 where id = 2");
    writes("DELETE FROM t WHERE id = 3");
    writes("CREATE TABLE t (a int)");
    writes("ALTER TABLE t ADD b int");
    writes("SELECT * INTO backup FROM t");
    writes("WITH x AS (SELECT 1) INSERT INTO t SELECT * FROM x");
    writes("EXEC sp_rename 'a', 'b'");
    writes("PRAGMA journal_mode = WAL");
    writes("SELECT 1; INSERT INTO t VALUES (1)");
    writes("EXPLAIN ANALYZE INSERT INTO t VALUES (1)");
  });

  it("flags statements that can hit everything", () => {
    destroys("DELETE FROM t");
    destroys("update users set active = false");
    destroys("DROP TABLE t");
    destroys("TRUNCATE t");
    destroys("SELECT 1;\nDELETE FROM logs;");
    destroys("WITH old AS (SELECT 1) DELETE FROM t");
    destroys("EXPLAIN (ANALYZE) DELETE FROM t");
  });

  it("ignores keywords in comments, strings and quoted names", () => {
    reads("SELECT 'DELETE FROM t' AS text");
    reads("-- DROP TABLE t\nSELECT 1");
    reads("/* update t set a = 1 */ SELECT 1");
    reads('SELECT "delete", [update] FROM t');
    reads("SELECT $$ DROP TABLE t $$");
    // A WHERE in a string doesn't make a DELETE safe
    destroys("DELETE FROM t -- WHERE id = 1");
  });

  it("splits SQL Server batches on GO", () => {
    destroys("SELECT 1\nGO\nDELETE FROM t\nGO");
  });
});

describe("stripLiterals", () => {
  it("keeps the length", () => {
    const sql = "SELECT 'a''b', \"c\" -- d";
    expect(stripLiterals(sql)).toHaveLength(sql.length);
  });
});

describe("writeRisk on batches without semicolons", () => {
  it("finds writes anywhere in the batch", () => {
    destroys("SELECT 1\nDELETE FROM users");
    destroys("BEGIN TRAN\nDELETE FROM users\nCOMMIT");
    destroys("USE db\nDROP TABLE t");
    destroys("SET NOCOUNT ON\nUPDATE t SET a = 1");
    destroys("IF 1=1 DROP TABLE t");
    writes("[dbo].[purge_all]");
    writes("PRAGMA user_version(5)");
    destroys("PRAGMA journal_mode(DELETE)");
  });

  it("sees through Postgres E'' strings", () => {
    destroys("SELECT E'it\\'s'; DELETE FROM t; --'");
    reads("SELECT E'DELETE FROM t'");
  });

  it("doesn't flag reads that look like writes", () => {
    reads("SELECT replace(name, 'a', 'b') FROM t");
    reads("SELECT * FROM t WHERE id = 1 FOR UPDATE");
    reads("SELECT * FROM t FOR NO KEY UPDATE");
    reads("PRAGMA table_info(users)");
  });

  it("a WHERE before the UPDATE doesn't bound it", () => {
    destroys("WITH x AS (SELECT id FROM s WHERE a = 1) DELETE FROM t");
    writes("UPDATE t SET a = 1 WHERE id IN (SELECT id FROM s)");
  });
});

describe("foreign key actions", () => {
  it("ON DELETE CASCADE isn't an unbounded delete", () => {
    writes("ALTER TABLE t ADD CONSTRAINT f FOREIGN KEY (a) REFERENCES p (id) ON DELETE CASCADE ON UPDATE NO ACTION");
  });
});
