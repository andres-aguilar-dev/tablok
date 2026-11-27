import { describe, expect, it } from "vitest";

import { emptyConnection, forSaving, verifiesCertificate } from "./connectionDialog";

describe("connection dialog", () => {
  it("starts new connections encrypted and validating certificates", () => {
    // Postgres: never a silent fallback to plaintext
    expect(emptyConnection().sslMode).toBe("require");
    // SQL Server: the certificate is validated unless the user says otherwise
    const sqlserver = emptyConnection("sqlserver");
    expect(sqlserver.encrypt).toBe(true);
    expect(sqlserver.trustCert).toBe(false);
  });

  it("saves the CA certificate only with the modes that use it", () => {
    const form = { ...emptyConnection(), sslRootCert: " /certs/ca.pem " };
    expect(verifiesCertificate(form)).toBe(false);
    expect(forSaving(form).sslRootCert).toBe("");
    for (const sslMode of ["verify-ca", "verify-full"] as const) {
      expect(verifiesCertificate({ ...form, sslMode })).toBe(true);
      expect(forSaving({ ...form, sslMode }).sslRootCert).toBe("/certs/ca.pem");
    }
    // Not a Postgres connection any more
    expect(forSaving({ ...form, sslMode: "verify-full", engine: "sqlserver" }).sslRootCert).toBe("");
    expect(forSaving({ ...form, sslMode: "verify-full", engine: "sqlite" }).sslRootCert).toBe("");
  });
});
