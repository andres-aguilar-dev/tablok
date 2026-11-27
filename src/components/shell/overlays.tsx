import { CircleAlert, CircleCheck, Info, KeyRound, X } from "lucide-react";
import { useState } from "react";

import { api, errorMessage } from "../../api/api";
import { usePasswordRequest } from "../../api/queries";
import { useT } from "../../i18n";
import { dismissToast, useConfirm, useToasts } from "../../stores/feedback";
import { useWorkspace } from "../../stores/workspace";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Modal } from "../ui/modal";
import { Spinner } from "../ui/spinner";

/** Asks for the password of a connection that doesn't have one saved */
export function PasswordPrompt() {
  const request = usePasswordRequest((s) => s.request);
  const connection = useWorkspace((s) => s.connections.find((c) => c.id === request?.connectionId));
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const t = useT();

  if (!request || !connection) return null;

  const close = (ok: boolean) => {
    setPassword("");
    setError(null);
    request.resolve(ok);
  };

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.unlockConnection(connection.id, password);
      close(true);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title={
        <span className="flex items-center gap-2">
          <KeyRound size={15} className="text-key" /> {t("shell.passwordFor", { name: connection.name })}
        </span>
      }
      onClose={() => close(false)}
      width={400}
      footer={
        <>
          <Button onClick={() => close(false)}>{t("common.cancel")}</Button>
          <Button variant="primary" onClick={submit} disabled={busy}>
            {busy && <Spinner />} {t("common.connect")}
          </Button>
        </>
      }
    >
      <form
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <p className="text-xs text-muted">
          {connection.username}@{connection.host}:{connection.port}
        </p>
        <Input
          type="password"
          autoFocus
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder={t("shell.password")}
        />
        {error && <p className="text-xs whitespace-pre-wrap text-danger-fg">{error}</p>}
      </form>
    </Modal>
  );
}

export function ConfirmHost() {
  const request = useConfirm((s) => s.request);
  const t = useT();
  if (!request) return null;
  return (
    <Modal
      title={request.title}
      onClose={() => request.resolve(false)}
      width={420}
      footer={
        <>
          <Button onClick={() => request.resolve(false)}>{t("common.cancel")}</Button>
          <Button variant={request.danger ? "danger" : "primary"} autoFocus onClick={() => request.resolve(true)}>
            {request.confirmLabel ?? t("common.ok")}
          </Button>
        </>
      }
    >
      <p className="text-[13px] text-muted">{request.message}</p>
    </Modal>
  );
}

export function Toasts() {
  const toasts = useToasts((s) => s.toasts);
  const t = useT();
  return (
    <div className="pointer-events-none fixed right-4 bottom-4 z-[70] flex flex-col items-end gap-2">
      {toasts.map((toast) => (
        <div
          key={toast.id}
          className="pointer-events-auto flex max-w-sm items-start gap-2.5 rounded-lg border border-line-strong bg-raised px-3 py-2.5 text-[13px] shadow-xl shadow-shade/40"
        >
          {toast.kind === "success" && <CircleCheck size={16} className="mt-px shrink-0 text-ok" />}
          {toast.kind === "error" && <CircleAlert size={16} className="mt-px shrink-0 text-danger" />}
          {toast.kind === "info" && <Info size={16} className="mt-px shrink-0 text-accent-text" />}
          <span className="min-w-0 break-words">{toast.text}</span>
          <button
            type="button"
            aria-label={t("shell.dismiss")}
            className="ml-1 text-faint hover:text-fg"
            onClick={() => dismissToast(toast.id)}
          >
            <X size={14} />
          </button>
        </div>
      ))}
    </div>
  );
}
