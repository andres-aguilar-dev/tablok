import { useState } from "react";
import { CircleCheck, CircleX, Trash2 } from "lucide-react";

import { api, errorMessage, type ConnectionConfig, type Engine } from "../lib/api";
import { confirmDialog, toast } from "../lib/feedback";
import { queryClient } from "../lib/queries";
import { useWorkspace } from "../lib/workspace";
import { EngineIcon, engineLabel } from "./EngineIcon";
import { Button, Checkbox, Field, Input, Modal, Select, Spinner } from "./ui";

const DEFAULT_PORT: Record<Engine, number> = { postgres: 5432, sqlserver: 1433 };

export function emptyConnection(engine: Engine = "postgres"): ConnectionConfig {
  return {
    id: "",
    name: "",
    engine,
    host: "localhost",
    port: DEFAULT_PORT[engine],
    username: engine === "postgres" ? "postgres" : "sa",
    database: "",
    sslMode: "prefer",
    encrypt: true,
    trustCert: true,
    savePassword: true,
  };
}

type TestState = { status: "idle" | "testing" } | { status: "ok"; version: string } | { status: "error"; message: string };

export function ConnectionDialog({ initial, onClose }: { initial: ConnectionConfig; onClose: () => void }) {
  const isNew = !initial.id;
  const [form, setForm] = useState(initial);
  // Al editar, el campo vacío conserva la contraseña guardada
  const [password, setPassword] = useState("");
  const [test, setTest] = useState<TestState>({ status: "idle" });
  const [saving, setSaving] = useState(false);
  const loadConnections = useWorkspace((s) => s.loadConnections);
  const closeConnectionTabs = useWorkspace((s) => s.closeConnectionTabs);

  const set = <K extends keyof ConnectionConfig>(key: K, value: ConnectionConfig[K]) => {
    setForm((current) => ({ ...current, [key]: value }));
    setTest({ status: "idle" });
  };

  const setEngine = (engine: Engine) => {
    setForm((current) => ({
      ...current,
      engine,
      port: current.port === DEFAULT_PORT[current.engine] ? DEFAULT_PORT[engine] : current.port,
      username: current.username === emptyConnection(current.engine).username ? emptyConnection(engine).username : current.username,
    }));
    setTest({ status: "idle" });
  };

  const valid = form.host.trim() && form.username.trim() && form.port > 0;
  const passwordArg = password || (isNew ? "" : null);

  const runTest = async () => {
    setTest({ status: "testing" });
    try {
      const version = await api.testConnection(form, passwordArg);
      setTest({ status: "ok", version });
    } catch (error) {
      const message = errorMessage(error);
      setTest({ status: "error", message: message === "PASSWORD_REQUIRED" ? "Escribe la contraseña para probar" : message });
    }
  };

  const save = async () => {
    setSaving(true);
    try {
      const name = form.name.trim() || `${engineLabel(form.engine)} · ${form.host}`;
      const saved = await api.saveConnection({ ...form, name }, passwordArg);
      await loadConnections();
      // La configuración cambió: la metadata en caché puede ser de otro servidor
      queryClient.removeQueries({ predicate: (query) => query.queryKey[1] === saved.id });
      toast(isNew ? "Conexión creada" : "Conexión actualizada", "success");
      onClose();
    } catch (error) {
      toast(errorMessage(error), "error");
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    const ok = await confirmDialog({
      title: "Eliminar conexión",
      message: `¿Eliminar «${initial.name}»? Se cierran sus pestañas y se borra la contraseña del Llavero.`,
      confirmLabel: "Eliminar",
      danger: true,
    });
    if (!ok) return;
    await api.deleteConnection(initial.id);
    closeConnectionTabs(initial.id);
    queryClient.removeQueries({ predicate: (query) => query.queryKey[1] === initial.id });
    await loadConnections();
    onClose();
  };

  return (
    <Modal
      title={isNew ? "Nueva conexión" : "Editar conexión"}
      onClose={onClose}
      width={520}
      footer={
        <>
          {!isNew && (
            <Button variant="ghost" className="mr-auto text-danger hover:text-danger" onClick={remove}>
              <Trash2 size={14} /> Eliminar
            </Button>
          )}
          <Button onClick={runTest} disabled={!valid || test.status === "testing"}>
            {test.status === "testing" && <Spinner />} Probar
          </Button>
          <Button variant="primary" onClick={save} disabled={!valid || saving}>
            {saving && <Spinner />} Guardar
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-2 gap-2">
          {(["postgres", "sqlserver"] as const).map((engine) => (
            <button
              key={engine}
              type="button"
              onClick={() => setEngine(engine)}
              className={`flex h-11 items-center gap-2.5 rounded-lg border px-3 text-[13px] font-medium transition-colors ${
                form.engine === engine ? "border-accent bg-accent/10 text-fg" : "border-line-strong text-muted hover:bg-hover"
              }`}
            >
              <EngineIcon engine={engine} size={18} />
              {engineLabel(engine)}
            </button>
          ))}
        </div>

        <Field label="Nombre">
          <Input value={form.name} placeholder={`${engineLabel(form.engine)} · ${form.host || "host"}`} onChange={(e) => set("name", e.target.value)} />
        </Field>

        <div className="grid grid-cols-[1fr_96px] gap-3">
          <Field label="Host">
            <Input value={form.host} onChange={(e) => set("host", e.target.value)} />
          </Field>
          <Field label="Puerto">
            <Input type="number" value={form.port || ""} onChange={(e) => set("port", Number(e.target.value))} />
          </Field>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <Field label="Usuario">
            <Input value={form.username} onChange={(e) => set("username", e.target.value)} />
          </Field>
          <Field label="Contraseña">
            <Input
              type="password"
              value={password}
              placeholder={isNew ? "" : "Sin cambios"}
              onChange={(e) => {
                setPassword(e.target.value);
                setTest({ status: "idle" });
              }}
            />
          </Field>
        </div>

        <Field label="Base de datos" hint={`Vacío: ${form.engine === "postgres" ? "postgres" : "master"}`}>
          <Input value={form.database} onChange={(e) => set("database", e.target.value)} />
        </Field>

        {form.engine === "postgres" ? (
          <Field label="SSL">
            <Select
              value={form.sslMode}
              onChange={(sslMode) => set("sslMode", sslMode)}
              options={[
                { value: "disable", label: "Desactivado", hint: "Sin cifrado" },
                { value: "prefer", label: "Preferir", hint: "Cifra si el servidor lo soporta" },
                { value: "require", label: "Requerido", hint: "Siempre cifrado, sin validar el certificado" },
              ]}
            />
          </Field>
        ) : (
          <div className="flex flex-col gap-2">
            <Checkbox checked={form.encrypt} onChange={(v) => set("encrypt", v)} label="Cifrar la conexión" />
            <Checkbox checked={form.trustCert} onChange={(v) => set("trustCert", v)} label="Confiar en el certificado del servidor" />
          </div>
        )}

        <Checkbox checked={form.savePassword} onChange={(v) => set("savePassword", v)} label="Guardar contraseña en el Llavero" />

        {test.status === "ok" && (
          <div className="flex items-start gap-2 rounded-lg bg-ok/10 px-3 py-2 text-xs text-[#86efac]">
            <CircleCheck size={15} className="mt-px shrink-0" />
            <span className="break-words">Conexión correcta · {test.version}</span>
          </div>
        )}
        {test.status === "error" && (
          <div className="flex items-start gap-2 rounded-lg bg-danger/10 px-3 py-2 text-xs text-[#fca5a5]">
            <CircleX size={15} className="mt-px shrink-0" />
            <span className="whitespace-pre-wrap break-words select-text">{test.message}</span>
          </div>
        )}
      </div>
    </Modal>
  );
}
