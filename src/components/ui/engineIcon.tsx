import { Database } from "lucide-react";

import type { Engine } from "../../api/api";
// Official PostgreSQL "Slonik" logo, unmodified (wiki.postgresql.org). PostgreSQL and the Slonik logo are trademarks
// of the PostgreSQL Community Association of Canada (see README › Trademarks).
import postgresLogo from "../../assets/postgresql.svg";
import { ENGINES } from "../../lib/engines";

export function EngineIcon({ engine, size = 16 }: { engine: Engine; size?: number }) {
  switch (engine) {
    case "postgres":
      return (
        <img
          src={postgresLogo}
          width={size}
          height={size}
          alt=""
          className="shrink-0 object-contain"
          draggable={false}
        />
      );
    case "sqlserver":
      return <Database size={size} className="shrink-0 text-[#e8604c]" strokeWidth={2} />;
    case "sqlite":
      return <DatabaseFileIcon size={size} />;
  }
}

/** A database file (a page with a folded corner and a cylinder), drawn like the lucide icons, in SQLite blue */
function DatabaseFileIcon({ size }: { size: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className="shrink-0 text-[#0f80cc]"
      aria-hidden="true"
    >
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <path d="M14 2v6h6" />
      <ellipse cx="12" cy="12.5" rx="4" ry="1.5" />
      <path d="M8 12.5v5c0 .83 1.79 1.5 4 1.5s4-.67 4-1.5v-5" />
    </svg>
  );
}

export function engineLabel(engine: Engine) {
  return ENGINES[engine].label;
}
