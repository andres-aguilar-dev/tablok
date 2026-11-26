import { beforeEach, describe, expect, it } from "vitest";
import { defaultTableQuery, stepZoom, useSettings } from "./settings";

const zoom = () => useSettings.getState().zoom;

beforeEach(() => {
  useSettings.setState({ zoom: 1, selectStyle: "star", defaultLimit: 100 });
});

describe("stepZoom", () => {
  it("steps by 10% without accumulating float errors", () => {
    stepZoom(1);
    stepZoom(1);
    stepZoom(1);
    expect(zoom()).toBe(1.3);
    stepZoom(-1);
    expect(zoom()).toBe(1.2);
  });

  it("resets to 100%", () => {
    useSettings.setState({ zoom: 1.5 });
    stepZoom(0);
    expect(zoom()).toBe(1);
  });

  it("clamps between 70% and 180%", () => {
    for (let i = 0; i < 20; i++) stepZoom(1);
    expect(zoom()).toBe(1.8);
    for (let i = 0; i < 20; i++) stepZoom(-1);
    expect(zoom()).toBe(0.7);
  });

  it("persists the zoom with the other preferences, but not the setter", () => {
    stepZoom(1);
    const saved = JSON.parse(localStorage.getItem("tablok-settings")!);
    expect(saved.state).toEqual({ selectStyle: "star", defaultLimit: 100, sidebarHidden: false, zoom: 1.1 });
  });
});

describe("defaultTableQuery", () => {
  it("takes the select style and row limit from the settings", () => {
    useSettings.getState().set({ defaultLimit: 25 });
    expect(defaultTableQuery("postgres", "public", "t")).toBe("SELECT *\nFROM public.t\nLIMIT 25");
    useSettings.getState().set({ defaultLimit: 0 });
    expect(defaultTableQuery("sqlserver", "dbo", "t")).toBe("SELECT *\nFROM dbo.t");
  });
});
