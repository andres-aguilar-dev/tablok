import { create } from "zustand";
import { t } from "../i18n";

export type Toast = { id: number; kind: "success" | "error" | "info"; text: string };

export const useToasts = create<{ toasts: Toast[] }>(() => ({ toasts: [] }));

let nextToast = 1;

export function toast(text: string, kind: Toast["kind"] = "info") {
  const id = nextToast++;
  useToasts.setState((state) => ({ toasts: [...state.toasts, { id, kind, text }] }));
  setTimeout(() => dismissToast(id), kind === "error" ? 6000 : 3000);
}

export function dismissToast(id: number) {
  useToasts.setState((state) => ({ toasts: state.toasts.filter((t) => t.id !== id) }));
}

/** Copies text to the clipboard and says so with a toast */
export function copyToClipboard(text: string, what = "SQL") {
  navigator.clipboard
    .writeText(text)
    .then(() => toast(t("lib.copied", { what }), "success"))
    .catch(() => toast(t("lib.copyFailed"), "error"));
}

type ConfirmOptions = { title: string; message: string; confirmLabel?: string; danger?: boolean };
type ConfirmRequest = ConfirmOptions & { resolve: (ok: boolean) => void };

export const useConfirm = create<{ request: ConfirmRequest | null }>(() => ({ request: null }));

/** Custom confirm dialog (`window.confirm` doesn't match the app's look) */
export function confirmDialog(options: ConfirmOptions): Promise<boolean> {
  return new Promise((resolve) => {
    useConfirm.setState({
      request: {
        ...options,
        resolve: (ok) => {
          useConfirm.setState({ request: null });
          resolve(ok);
        },
      },
    });
  });
}
