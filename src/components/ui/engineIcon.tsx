import { Database } from "lucide-react";

import type { Engine } from "../../api/api";

// Official PostgreSQL "Slonik" logo, unmodified (wiki.postgresql.org). PostgreSQL and the Slonik logo are trademarks
// of the PostgreSQL Community Association of Canada (see README › Trademarks).
import postgresLogo from "../../assets/postgresql.svg";

export function EngineIcon({ engine, size = 16 }: { engine: Engine; size?: number }) {
  if (engine === "postgres") {
    return (
      <img src={postgresLogo} width={size} height={size} alt="" className="shrink-0 object-contain" draggable={false} />
    );
  }
  return <Database size={size} className="shrink-0 text-[#e8604c]" strokeWidth={2} />;
}

export function engineLabel(engine: Engine) {
  return engine === "postgres" ? "PostgreSQL" : "SQL Server";
}
