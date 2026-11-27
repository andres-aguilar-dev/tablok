import { QueryClientProvider } from "@tanstack/react-query";
import React from "react";
import ReactDOM from "react-dom/client";
import { queryClient } from "./api/queries";
import App from "./app";
import { startAppearanceSync } from "./lib/appearance";
import { startUnlockSync } from "./lib/unlock";
import "./styles.css";

// Theme and accent color from the settings, before the first render
startAppearanceSync();

// Outside Tauri (browser with `pnpm dev`) mock data is used so the UI can be previewed
if (import.meta.env.DEV && !("__TAURI_INTERNALS__" in window)) {
  const { installMock } = await import("./api/mock");
  installMock();
}

// The backend must know whether to ask for Touch ID / Windows Hello before the first connection opens
await startUnlockSync();

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </React.StrictMode>,
);
