import { beforeEach, describe, expect, it } from "vitest";
import { defaultTableQuery, stepZoom, useSettings } from "./settings";

const zoom = () => useSettings.getState().zoom;

beforeEach(() => {
  useSettings.setState({
    zoom: 1,
    selectStyle: "star",
    defaultLimit: 100,
    theme: "dark",
    accent: "#2f7cf6",
    requireBiometric: true,
  });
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
    expect(saved.state).toEqual({
      selectStyle: "star",
      defaultLimit: 100,
      sidebarHidden: false,
      zoom: 1.1,
      theme: "dark",
      accent: "#2f7cf6",
      requireBiometric: true,
    });
  });
});

describe("appearance", () => {
  const load = async (state: object) => {
    localStorage.setItem("tablok-settings", JSON.stringify({ state, version: 0 }));
    await useSettings.persist.rehydrate();
    return useSettings.getState();
  };

  it("loads settings saved before themes existed with the System theme and the Tablok yellow", async () => {
    useSettings.setState({ theme: "light", accent: "#e5484d" });
    const state = await load({ selectStyle: "columns", defaultLimit: 500, sidebarHidden: true, zoom: 1.2 });
    expect(state).toMatchObject({
      selectStyle: "columns",
      defaultLimit: 500,
      sidebarHidden: true,
      zoom: 1.2,
      theme: "system",
      accent: "#ffdc00",
    });
  });

  it("moves the old defaults (dark + blue) to the new ones, keeping other choices", async () => {
    expect(await load({ theme: "dark", accent: "#2f7cf6" })).toMatchObject({ theme: "system", accent: "#ffdc00" });
    expect(await load({ theme: "light", accent: "#E5484D" })).toMatchObject({ theme: "light", accent: "#e5484d" });
  });

  it("keeps dark + blue chosen after the migration", async () => {
    localStorage.setItem(
      "tablok-settings",
      JSON.stringify({ state: { theme: "dark", accent: "#2f7cf6" }, version: 1 }),
    );
    await useSettings.persist.rehydrate();
    expect(useSettings.getState()).toMatchObject({ theme: "dark", accent: "#2f7cf6" });
  });

  it("ignores invalid values", async () => {
    expect(await load({ theme: "neon", accent: "not a color" })).toMatchObject({ theme: "system", accent: "#ffdc00" });
  });

  it("persists the theme and accent", () => {
    useSettings.getState().set({ theme: "light", accent: "#16a34a" });
    const saved = JSON.parse(localStorage.getItem("tablok-settings")!);
    expect(saved.state).toMatchObject({ theme: "light", accent: "#16a34a" });
  });
});

describe("requireBiometric", () => {
  const load = async (state: object) => {
    localStorage.setItem("tablok-settings", JSON.stringify({ state, version: 0 }));
    await useSettings.persist.rehydrate();
    return useSettings.getState().requireBiometric;
  };

  it("is on by default, including for settings saved before the option existed", async () => {
    useSettings.setState({ requireBiometric: false });
    expect(await load({ selectStyle: "columns", theme: "light" })).toBe(true);
  });

  it("restores a saved choice and treats anything but false as on", async () => {
    expect(await load({ requireBiometric: false })).toBe(false);
    expect(await load({ requireBiometric: true })).toBe(true);
    expect(await load({ requireBiometric: "no" })).toBe(true);
  });

  it("persists the choice", () => {
    useSettings.getState().set({ requireBiometric: false });
    const saved = JSON.parse(localStorage.getItem("tablok-settings")!);
    expect(saved.state.requireBiometric).toBe(false);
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
