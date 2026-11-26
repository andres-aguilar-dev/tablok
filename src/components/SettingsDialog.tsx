import { Check } from "lucide-react";

import { useSettings, type SelectStyle } from "../lib/settings";
import { Button, Modal, Select } from "./ui";

const LIMITS = [50, 100, 200, 500, 1000, 5000];

const SELECT_STYLES: { value: SelectStyle; title: string; description: string; preview: string }[] = [
  {
    value: "star",
    title: "Todas las columnas (*)",
    description: "Consulta corta, siempre trae todas las columnas.",
    preview: "SELECT *\nFROM public.users",
  },
  {
    value: "columns",
    title: "Lista de columnas",
    description: "Escribe cada columna, para quitar las que no necesitas.",
    preview: "SELECT\n  id,\n  name,\n  email\nFROM public.users",
  },
];

export function SettingsDialog({ onClose }: { onClose: () => void }) {
  const selectStyle = useSettings((s) => s.selectStyle);
  const defaultLimit = useSettings((s) => s.defaultLimit);
  const set = useSettings((s) => s.set);

  return (
    <Modal
      title="Configuración"
      onClose={onClose}
      width={560}
      footer={
        <Button variant="primary" onClick={onClose}>
          Listo
        </Button>
      }
    >
      <section className="flex flex-col gap-3">
        <h3 className="text-xs font-semibold tracking-wide text-muted uppercase">Preferencias</h3>

        <div className="flex flex-col gap-2">
          <div>
            <div className="text-[13px] font-medium">Consulta por defecto de una tabla</div>
            <div className="text-xs text-faint">Lo que aparece en el editor al abrir una tabla desde el árbol.</div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            {SELECT_STYLES.map((style) => {
              const selected = selectStyle === style.value;
              return (
                <button
                  key={style.value}
                  type="button"
                  onClick={() => set({ selectStyle: style.value })}
                  className={`flex flex-col gap-2 rounded-lg border p-3 text-left transition-colors ${
                    selected ? "border-accent bg-accent/10" : "border-line-strong hover:bg-hover"
                  }`}
                >
                  <span className="flex items-center justify-between gap-2">
                    <span className="text-[13px] font-medium">{style.title}</span>
                    <span
                      className={`flex size-4 shrink-0 items-center justify-center rounded-full border ${
                        selected ? "border-accent bg-accent text-white" : "border-line-strong"
                      }`}
                    >
                      {selected && <Check size={11} strokeWidth={3} />}
                    </span>
                  </span>
                  <span className="text-xs text-muted">{style.description}</span>
                  <pre className="rounded-md bg-surface px-2.5 py-2 font-mono text-[11.5px] leading-relaxed text-[#d7dce4]">
                    {style.preview.split(/(SELECT|FROM)/).map((part, index) =>
                      part === "SELECT" || part === "FROM" ? (
                        <span key={index} className="text-[#4f9cff]">
                          {part}
                        </span>
                      ) : (
                        part
                      ),
                    )}
                  </pre>
                </button>
              );
            })}
          </div>
          <div className="mt-2 flex items-center justify-between gap-4 rounded-lg border border-line-strong px-3 py-2.5">
            <div>
              <div className="text-[13px] font-medium">Filas por defecto</div>
              <div className="text-xs text-faint">Se agrega a la consulta como LIMIT (Postgres) o TOP (SQL Server).</div>
            </div>
            <Select
              value={defaultLimit}
              onChange={(value) => set({ defaultLimit: value })}
              options={[...LIMITS.map((limit) => ({ value: limit, label: limit.toLocaleString("es") })), { value: 0, label: "Sin límite" }]}
              className="w-32 shrink-0"
            />
          </div>
          <p className="text-[11px] text-faint">
            Aplica a las tablas que abras desde ahora. En una pestaña ya abierta usa «Restaurar consulta por defecto».
          </p>
        </div>
      </section>
    </Modal>
  );
}
