import { api } from "../api/api";
import { useSettings } from "../stores/settings";

/**
 * Sends "Require Touch ID / Windows Hello to connect" to the backend now and on every change. The backend
 * enforces it (and starts with it on until told otherwise). Resolves once the first value is sent.
 */
export async function startUnlockSync() {
  const send = (required: boolean) =>
    api.setUnlockRequired(required).catch((error) => console.error("Could not update the unlock setting", error));
  useSettings.subscribe((state, previous) => {
    if (state.requireBiometric !== previous.requireBiometric) void send(state.requireBiometric);
  });
  await send(useSettings.getState().requireBiometric);
}
