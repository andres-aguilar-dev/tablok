import { beforeEach, describe, expect, it, vi } from "vitest";

const setUnlockRequired = vi.fn((_required: boolean) => Promise.resolve());
vi.mock("../api/api", () => ({ api: { setUnlockRequired: (required: boolean) => setUnlockRequired(required) } }));

import { useSettings } from "../stores/settings";
import { startUnlockSync } from "./unlock";

beforeEach(() => {
  setUnlockRequired.mockClear();
});

describe("startUnlockSync", () => {
  it("sends the setting at startup and whenever it changes", async () => {
    useSettings.setState({ requireBiometric: true });
    await startUnlockSync();
    expect(setUnlockRequired).toHaveBeenLastCalledWith(true);

    useSettings.getState().set({ requireBiometric: false });
    expect(setUnlockRequired).toHaveBeenLastCalledWith(false);

    // Unrelated changes don't resend it
    useSettings.getState().set({ zoom: 1.2 });
    expect(setUnlockRequired).toHaveBeenCalledTimes(2);
  });
});
