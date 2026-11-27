import { describe, expect, it } from "vitest";

import type { ConnectionConfig } from "../api/api";
import {
  connectionSubtitle,
  defaultDatabase,
  ENGINE_ORDER,
  ENGINES,
  fileName,
  isFileEngine,
  shortPath,
} from "./engines";

const base: ConnectionConfig = {
  id: "c",
  name: "C",
  engine: "postgres",
  host: "db.local",
  port: 5433,
  username: "u",
  database: "",
  sslMode: "prefer",
  encrypt: false,
  trustCert: false,
  savePassword: false,
};

describe("engines", () => {
  it("lists every engine once, SQLite as a file engine", () => {
    expect([...ENGINE_ORDER].sort()).toEqual(Object.keys(ENGINES).sort());
    expect(isFileEngine("sqlite")).toBe(true);
    expect(isFileEngine("postgres") || isFileEngine("sqlserver")).toBe(false);
    expect(ENGINES.sqlite.label).toBe("SQLite");
  });

  it("picks the default database per engine", () => {
    expect(defaultDatabase(base)).toBe("postgres");
    expect(defaultDatabase({ ...base, database: " app " })).toBe("app");
    expect(defaultDatabase({ ...base, engine: "sqlserver" })).toBe("master");
    // A SQLite file is always its `main` database
    expect(defaultDatabase({ ...base, engine: "sqlite" })).toBe("main");
    expect(defaultDatabase({ ...base, engine: "sqlite", database: "other" })).toBe("main");
  });

  it("takes the file name from Unix and Windows paths", () => {
    expect(fileName("/Users/me/data/chinook.sqlite")).toBe("chinook.sqlite");
    expect(fileName("C:\\Users\\me\\data\\app.db")).toBe("app.db");
    expect(fileName("\\\\server\\share\\x.db")).toBe("x.db");
    expect(fileName("relative.db")).toBe("relative.db");
    expect(fileName("/data/folder/")).toBe("folder");
    expect(fileName("")).toBe("");
  });

  it("shortens long paths to the folder and file", () => {
    expect(shortPath("/Users/me/data/chinook.sqlite")).toBe("…/data/chinook.sqlite");
    expect(shortPath("C:\\Users\\me\\app.db")).toBe("…\\me\\app.db");
    expect(shortPath("/data/app.db")).toBe("/data/app.db");
    expect(shortPath("app.db")).toBe("app.db");
  });

  it("shows the host or the file under the connection name", () => {
    expect(connectionSubtitle(base)).toBe("db.local:5433");
    expect(connectionSubtitle({ ...base, engine: "sqlite", path: "/Users/me/x/y/app.db" })).toBe("…/y/app.db");
    expect(connectionSubtitle({ ...base, engine: "sqlite" })).toBe("");
  });
});
