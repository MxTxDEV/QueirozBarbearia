"use client";

import { useEffect, useState } from "react";
import { CheckCircle2, Clock, Hourglass, Link2, Lock } from "lucide-react";
import type { WaitlistLiveStatus } from "@/lib/waitlist-status";

function formatMinutes(total: number) {
  if (total <= 0) return "agora";
  const h = Math.floor(total / 60);
  const m = total % 60;
  return h > 0 ? `${h} h ${String(m).padStart(2, "0")} min` : `${m} min`;
}

/** Contagem regressiva que anda sozinha (a cada 15 s) a partir do valor calculado no servidor. */
function Countdown({ minutes }: { minutes: number }) {
  const [elapsedMs, setElapsedMs] = useState(0);
  useEffect(() => {
    const startedAt = Date.now();
    const id = setInterval(() => setElapsedMs(Date.now() - startedAt), 15_000);
    return () => clearInterval(id);
  }, []);
  return <>{formatMinutes(Math.max(0, Math.ceil(minutes - elapsedMs / 60_000)))}</>;
}

const kindLabel: Record<string, string> = { appointment: "", hold: "", block: "", mark: "" };

/** "Situação do horário" de cada linha: verde quando já tem vaga; senão, o que falta liberar e quem ocupa. */
export function WaitlistSituation({ live, linkedLabel }: { live: WaitlistLiveStatus | null; linkedLabel?: string | null }) {
  if (linkedLabel) {
    return (
      <p className="flex items-center gap-1.5 text-sm text-success">
        <Link2 className="h-4 w-4 shrink-0" /> {linkedLabel}
      </p>
    );
  }
  if (!live) return <span className="text-foreground-muted">—</span>;

  if (live.kind === "available") {
    return (
      <div className="space-y-0.5">
        <p className="flex items-center gap-1.5 text-sm font-medium text-success">
          <CheckCircle2 className="h-4 w-4 shrink-0" /> Horário livre às {live.startLabel}
        </p>
        <p className="text-xs text-foreground-muted">com {live.barberName} · vincula sozinho em instantes</p>
      </div>
    );
  }

  if (live.kind === "past") return <p className="text-xs text-warning">A data já passou.</p>;

  if (live.kind === "closed") {
    return (
      <p className="flex items-start gap-1.5 text-xs text-foreground-muted">
        <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" /> Sem horário possível: {live.reason}
      </p>
    );
  }

  return (
    <div className="space-y-1">
      <p className="flex items-center gap-1.5 text-sm font-medium text-warning">
        <Hourglass className="h-4 w-4 shrink-0" /> Precisa liberar {live.needMinutes} min
      </p>
      {live.freesAtLabel && (
        <p className="flex items-center gap-1.5 text-xs text-foreground">
          <Clock className="h-3.5 w-3.5 shrink-0 text-secondary-light" />
          Libera às {live.freesAtLabel}
          {live.freesInMinutes !== null && (
            <>
              {" "}
              (em <Countdown key={live.freesInMinutes} minutes={live.freesInMinutes} />)
            </>
          )}
        </p>
      )}
      <p className="text-xs text-foreground-muted">
        Melhor horário: {live.startLabel} com {live.barberName}
      </p>
      <ul className="space-y-0.5 text-xs text-foreground-muted">
        {live.blockers.map((b, i) => (
          <li key={`${b.label}-${b.from}-${i}`}>
            {b.kind === "appointment" || b.kind === "hold" ? "Reservado por " : kindLabel[b.kind]}
            <span className="text-foreground">{b.label}</span> · {b.from}–{b.to}
            {b.endsInMinutes !== null && (
              <>
                {" "}
                · termina em <Countdown key={b.endsInMinutes} minutes={b.endsInMinutes} />
              </>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
