"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { WAITLIST_STATUS_LABEL } from "@/lib/labels";
import { Select } from "@/components/ui/select";
import type { WaitlistStatus } from "@prisma/client";

type Option = { id: string; name: string };
type Current = { status: string; range: string; barberId: string; serviceId: string };

const STATUS_ORDER: WaitlistStatus[] = ["WAITING", "OFFERED", "CONFIRMED", "CANCELLED", "EXPIRED"];
const RANGES = [
  { value: "all", label: "Todos os dias" },
  { value: "today", label: "Hoje" },
  { value: "tomorrow", label: "Amanhã" },
  { value: "week", label: "Próximos 7 dias" },
];

/** Filtros da Lista de Espera: status em abas com contagem (o principal) e barbeiro/serviço/período em listas. */
export function WaitlistFilters({
  current,
  counts,
  barbers,
  services,
}: {
  current: Current;
  counts: Record<WaitlistStatus, number>;
  barbers: Option[];
  services: Option[];
}) {
  const router = useRouter();
  const total = STATUS_ORDER.reduce((sum, s) => sum + counts[s], 0);

  function href(next: Partial<Current>) {
    const merged = { ...current, ...next };
    const params = new URLSearchParams();
    params.set("status", merged.status);
    params.set("range", merged.range);
    if (merged.barberId) params.set("barberId", merged.barberId);
    if (merged.serviceId) params.set("serviceId", merged.serviceId);
    return `/admin/waitlist?${params.toString()}`;
  }

  const tab = (value: string, label: string, count: number, highlight = false) => {
    const active = current.status === value;
    return (
      <Link
        key={value}
        href={href({ status: value })}
        aria-current={active ? "page" : undefined}
        className={
          active
            ? "inline-flex items-center gap-2 rounded-xl border border-secondary bg-secondary/20 px-4 py-2 text-sm font-medium text-foreground"
            : "inline-flex items-center gap-2 rounded-xl border px-4 py-2 text-sm text-foreground-muted hover:bg-[var(--surface-subtle-hover)] hover:text-foreground"
        }
      >
        {label}
        <span
          className={`rounded-full px-2 py-0.5 text-xs ${highlight && count > 0 ? "bg-warning/20 text-warning" : "bg-[var(--surface-subtle)] text-foreground-muted"}`}
        >
          {count}
        </span>
      </Link>
    );
  };

  return (
    <div className="space-y-3">
      <nav aria-label="Status da lista de espera" className="flex flex-wrap gap-2">
        {STATUS_ORDER.map((s) => tab(s, WAITLIST_STATUS_LABEL[s], counts[s], s === "WAITING"))}
        {tab("all", "Todos", total)}
      </nav>

      <div className="grid gap-3 sm:grid-cols-3">
        <label className="space-y-1 text-xs text-foreground-muted">
          Barbeiro
          <Select value={current.barberId} onChange={(e) => router.push(href({ barberId: e.target.value }))} aria-label="Filtrar por barbeiro">
            <option value="">Todos os barbeiros</option>
            {barbers.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </Select>
        </label>
        <label className="space-y-1 text-xs text-foreground-muted">
          Serviço
          <Select value={current.serviceId} onChange={(e) => router.push(href({ serviceId: e.target.value }))} aria-label="Filtrar por serviço">
            <option value="">Todos os serviços</option>
            {services.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </Select>
        </label>
        <label className="space-y-1 text-xs text-foreground-muted">
          Período
          <Select value={current.range} onChange={(e) => router.push(href({ range: e.target.value }))} aria-label="Filtrar por período">
            {RANGES.map((r) => (
              <option key={r.value} value={r.value}>
                {r.label}
              </option>
            ))}
          </Select>
        </label>
      </div>
    </div>
  );
}
