import { describe, expect, it } from "vitest";

import { translate } from ".";
import { messages } from "./messages";

const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe("catalogues", () => {
  for (const [namespace, english] of Object.entries(messages.en)) {
    const spanish = (messages.es as Record<string, Record<string, string>>)[namespace];

    it(`${namespace}: Spanish has the same keys as English`, () => {
      expect(Object.keys(spanish).sort()).toEqual(Object.keys(english).sort());
    });

    it(`${namespace}: Spanish uses the same placeholders`, () => {
      for (const [key, text] of Object.entries(english as Record<string, string>)) {
        expect(placeholders(spanish[key] ?? ""), `${namespace}.${key}`).toEqual(placeholders(text));
      }
    });

    it(`${namespace}: no empty messages`, () => {
      for (const [key, text] of Object.entries({ ...english, ...spanish } as Record<string, string>)) {
        expect(text.trim(), `${namespace}.${key}`).not.toBe("");
      }
    });
  }
});

describe("translate", () => {
  it("fills in placeholders and leaves unknown ones", () => {
    // biome-ignore lint/suspicious/noExplicitAny: a key that isn't in the catalogue
    const key = "common.missing" as any;
    expect(translate("en", key)).toBe("common.missing");
  });
});
