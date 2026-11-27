import { beforeEach, describe, expect, it, vi } from "vitest";
import { canStepZoom, defaultTableQuery, nextZoom, onZoomStep, stepZoom, useSettings, zoomPercent } from "./settings";

const zoom = () => useSettings.getState().zoom;

beforeEach(() => {
  useSettings.setState({ zoom: 1, selectStyle: "star", defaultLimit: 100, theme: "dark", accent: "#2f7cf6" });
});

describe("stepZoom", () => {
  it("tells listeners about each change, not about steps past the limits", () => {
    useSettings.setState({ zoom: 1 });
    const steps: number[] = [];
    const stop = onZoomStep((direction) => steps.push(direction));
    stepZoom(1);
    stepZoom(0);
    stepZoom(0);
    stop();
    stepZoom(1);
    expect(steps).toEqual([1, 0]);
  });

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
      language: null,
      showTableSizes: true,
    });
  });
});

describe("zoom helpers", () => {
  it("computes the next zoom within the limits", () => {
    expect(nextZoom(1, 1)).toBe(1.1);
    expect(nextZoom(1.1, -1)).toBe(1);
    expect(nextZoom(1.5, 0)).toBe(1);
    expect(nextZoom(1.8, 1)).toBe(1.8);
    expect(nextZoom(0.7, -1)).toBe(0.7);
  });

  it("can't step past the limits nor reset at 100%", () => {
    expect(canStepZoom(1, 1)).toBe(true);
    expect(canStepZoom(1, -1)).toBe(true);
    expect(canStepZoom(1, 0)).toBe(false);
    expect(canStepZoom(1.2, 0)).toBe(true);
    expect(canStepZoom(1.8, 1)).toBe(false);
    expect(canStepZoom(1.8, -1)).toBe(true);
    expect(canStepZoom(0.7, -1)).toBe(false);
    expect(canStepZoom(0.7, 1)).toBe(true);
  });

  it("shows the zoom as a percentage", () => {
    expect(zoomPercent(1)).toBe("100%");
    expect(zoomPercent(1.1)).toBe("110%");
    expect(zoomPercent(0.7)).toBe("70%");
    expect(zoomPercent(1.3)).toBe("130%");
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

describe("removed options", () => {
  it("loads settings saved with requireBiometric and drops it", async () => {
    localStorage.setItem(
      "tablok-settings",
      JSON.stringify({ state: { selectStyle: "columns", zoom: 1.2, requireBiometric: false }, version: 1 }),
    );
    await useSettings.persist.rehydrate();
    const state = useSettings.getState();
    expect(state).toMatchObject({ selectStyle: "columns", zoom: 1.2 });
    expect(state).not.toHaveProperty("requireBiometric");
    stepZoom(1);
    const saved = JSON.parse(localStorage.getItem("tablok-settings")!);
    expect(saved.state).not.toHaveProperty("requireBiometric");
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

describe("loading at startup", () => {
  it("keeps the saved language, theme and zoom when the store is created", async () => {
    localStorage.setItem(
      "tablok-settings",
      JSON.stringify({ state: { language: "es", theme: "light", accent: "#16a34a", zoom: 1.3 }, version: 1 }),
    );
    // A fresh copy of the module: it reads the saved settings while it's created, as when the app starts
    vi.resetModules();
    const { useSettings: fresh } = await import("./settings");
    expect(fresh.getState()).toMatchObject({ language: "es", theme: "light", accent: "#16a34a", zoom: 1.3 });
  });

  it("an unknown language counts as not chosen", async () => {
    localStorage.setItem("tablok-settings", JSON.stringify({ state: { language: "fr" }, version: 1 }));
    vi.resetModules();
    const { useSettings: fresh } = await import("./settings");
    expect(fresh.getState().language).toBeNull();
  });
});
