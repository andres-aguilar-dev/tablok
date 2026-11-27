import { Ban, CircleCheck, CircleX, Tags, Trash2 } from "lucide-react";
import { useState } from "react";

import { api, type ConnectionConfig, type Engine, errorMessage, type Tag } from "../../api/api";
import { queryClient } from "../../api/queries";
import { withAlpha } from "../../lib/color";
import { passwordStoreName } from "../../lib/platform";
import { confirmDialog, toast } from "../../stores/feedback";
import { useLibrary } from "../../stores/library";
import { useWorkspace } from "../../stores/workspace";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { EngineIcon, engineLabel } from "../ui/engineIcon";
import { Field } from "../ui/field";
import { Input } from "../ui/input";
import { Modal } from "../ui/modal";
import { Select } from "../ui/select";
import { Spinner } from "../ui/spinner";
import { TagDot } from "../ui/tagBadge";
import { ManageTagsDialog } from "./manageTagsDialog";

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

type TestState =
  | { status: "idle" | "testing" }
  | { status: "ok"; version: string }
  | { status: "error"; message: string };

export function ConnectionDialog({ initial, onClose }: { initial: ConnectionConfig; onClose: () => void }) {
  const isNew = !initial.id;
  const [form, setForm] = useState(initial);
  // When editing, leaving the field empty keeps the saved password
  const [password, setPassword] = useState("");
  const [test, setTest] = useState<TestState>({ status: "idle" });
  const [saving, setSaving] = useState(false);
  const [managingTags, setManagingTags] = useState(false);
  const tags = useLibrary((s) => s.tags);
  // A tag deleted in "Manage tags…" no longer counts as selected
  const tagId = tags.some((tag) => tag.id === form.tagId) ? (form.tagId ?? null) : null;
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
      username:
        current.username === emptyConnection(current.engine).username
          ? emptyConnection(engine).username
          : current.username,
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
      setTest({ status: "error", message: message === "PASSWORD_REQUIRED" ? "Enter the password to test" : message });
    }
  };

  const save = async () => {
    setSaving(true);
    try {
      const name = form.name.trim() || `${engineLabel(form.engine)} · ${form.host}`;
      const saved = await api.saveConnection({ ...form, name, tagId }, passwordArg);
      await loadConnections();
      // The config changed: cached metadata may belong to a different server
      queryClient.removeQueries({ predicate: (query) => query.queryKey[1] === saved.id });
      toast(isNew ? "Connection created" : "Connection updated", "success");
      onClose();
    } catch (error) {
      toast(errorMessage(error), "error");
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    const ok = await confirmDialog({
      title: "Delete connection",
      message: `Delete “${initial.name}”? Its tabs will be closed and its password removed from the ${passwordStoreName()}.`,
      confirmLabel: "Delete",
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
      title={isNew ? "New connection" : "Edit connection"}
      onClose={onClose}
      width={520}
      footer={
        <>
          {!isNew && (
            <Button variant="ghost" className="mr-auto text-danger hover:text-danger" onClick={remove}>
              <Trash2 size={14} /> Delete
            </Button>
          )}
          <Button onClick={runTest} disabled={!valid || test.status === "testing"}>
            {test.status === "testing" && <Spinner />} Test
          </Button>
          <Button variant="primary" onClick={save} disabled={!valid || saving}>
            {saving && <Spinner />} Save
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
                form.engine === engine
                  ? "border-accent bg-accent/10 text-fg"
                  : "border-line-strong text-muted hover:bg-hover"
              }`}
            >
              <EngineIcon engine={engine} size={18} />
              {engineLabel(engine)}
            </button>
          ))}
        </div>

        <Field label="Name">
          <Input
            value={form.name}
            placeholder={`${engineLabel(form.engine)} · ${form.host || "host"}`}
            onChange={(e) => set("name", e.target.value)}
          />
        </Field>

        <TagPicker
          tags={tags}
          value={tagId}
          onChange={(id) => set("tagId", id)}
          onManage={() => setManagingTags(true)}
        />

        <div className="grid grid-cols-[1fr_96px] gap-3">
          <Field label="Host">
            <Input value={form.host} onChange={(e) => set("host", e.target.value)} />
          </Field>
          <Field label="Port">
            <Input type="number" value={form.port || ""} onChange={(e) => set("port", Number(e.target.value))} />
          </Field>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <Field label="User">
            <Input value={form.username} onChange={(e) => set("username", e.target.value)} />
          </Field>
          <Field label="Password">
            <Input
              type="password"
              value={password}
              placeholder={isNew ? "" : "Unchanged"}
              onChange={(e) => {
                setPassword(e.target.value);
                setTest({ status: "idle" });
              }}
            />
          </Field>
        </div>

        <Field label="Database" hint={`Empty: ${form.engine === "postgres" ? "postgres" : "master"}`}>
          <Input value={form.database} onChange={(e) => set("database", e.target.value)} />
        </Field>

        {form.engine === "postgres" ? (
          <Field label="SSL">
            <Select
              value={form.sslMode}
              onChange={(sslMode) => set("sslMode", sslMode)}
              options={[
                { value: "disable", label: "Disable", hint: "No encryption" },
                { value: "prefer", label: "Prefer", hint: "Encrypt if the server supports it" },
                { value: "require", label: "Require", hint: "Always encrypted, certificate not verified" },
              ]}
            />
          </Field>
        ) : (
          <div className="flex flex-col gap-2">
            <Checkbox checked={form.encrypt} onChange={(v) => set("encrypt", v)} label="Encrypt connection" />
            <Checkbox checked={form.trustCert} onChange={(v) => set("trustCert", v)} label="Trust server certificate" />
          </div>
        )}

        <Checkbox
          checked={form.savePassword}
          onChange={(v) => set("savePassword", v)}
          label={`Save password in ${passwordStoreName()}`}
        />

        {test.status === "ok" && (
          <div className="flex items-start gap-2 rounded-lg bg-ok/10 px-3 py-2 text-xs text-ok-fg">
            <CircleCheck size={15} className="mt-px shrink-0" />
            <span className="break-words">Connection successful · {test.version}</span>
          </div>
        )}
        {test.status === "error" && (
          <div className="flex items-start gap-2 rounded-lg bg-danger/10 px-3 py-2 text-xs text-danger-fg">
            <CircleX size={15} className="mt-px shrink-0" />
            <span className="whitespace-pre-wrap break-words select-text">{test.message}</span>
          </div>
        )}
      </div>
      {managingTags && <ManageTagsDialog onClose={() => setManagingTags(false)} />}
    </Modal>
  );
}

/** One optional tag: "None" or one of the tags, plus "Manage tags…" */
function TagPicker({
  tags,
  value,
  onChange,
  onManage,
}: {
  tags: Tag[];
  value: string | null;
  onChange: (id: string | null) => void;
  onManage: () => void;
}) {
  const chip = "flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium transition-colors";
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-xs font-medium text-muted">Tag</span>
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          aria-pressed={value === null}
          onClick={() => onChange(null)}
          className={`${chip} ${value === null ? "border-accent bg-accent/10 text-fg" : "border-line-strong text-muted hover:bg-hover"}`}
        >
          <Ban size={12} /> None
        </button>
        {tags.map((tag) => {
          const selected = value === tag.id;
          return (
            <button
              key={tag.id}
              type="button"
              aria-pressed={selected}
              onClick={() => onChange(tag.id)}
              className={`${chip} ${selected ? "text-fg" : "border-line-strong text-muted hover:bg-hover hover:text-fg"}`}
              style={selected ? { borderColor: tag.color, backgroundColor: withAlpha(tag.color, 0.16) } : undefined}
            >
              <TagDot color={tag.color} />
              <span className="max-w-32 truncate">{tag.name}</span>
            </button>
          );
        })}
        <Button variant="ghost" className="h-7 px-2 text-xs" onClick={onManage}>
          <Tags size={13} /> Manage tags…
        </Button>
      </div>
    </div>
  );
}
