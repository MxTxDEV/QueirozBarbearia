"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CalendarCheck } from "lucide-react";
import { toast } from "sonner";
import { adminBookWaitlistEntryAction } from "@/actions/waitlist";
import { getAvailableSlotsForAdminAction } from "@/actions/availability";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";

export type ConfirmEntry = {
  id: string;
  customerName: string;
  serviceName: string;
  durationMinutes: number;
  /** YYYY-MM-DD do pedido. */
  date: string;
  /** HH:MM preferido. */
  preferredTime: string;
  toleranceMinutes: number;
  /** Barbeiro pedido (null = qualquer). */
  barberId: string | null;
};

type Slot = { iso: string; label: string };

const toMin = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/**
 * Confirmar direto da lista, sem esperar uma vaga abrir: o admin escolhe barbeiro, dia e um dos horários livres
 * (os mais próximos do pedido primeiro) e o agendamento é criado na hora.
 */
export function ConfirmEntryModal({ entry, barbers, onClose }: { entry: ConfirmEntry; barbers: { id: string; name: string }[]; onClose: () => void }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [barberId, setBarberId] = useState(entry.barberId ?? barbers[0]?.id ?? "");
  const [date, setDate] = useState(entry.date);
  // `key` identifica a busca a que a lista pertence: enquanto não bate com barbeiro+dia atuais, está carregando.
  const [result, setResult] = useState<{ key: string; slots: Slot[]; best: string | null } | null>(null);
  const [picked, setPicked] = useState<{ key: string; iso: string } | null>(null);
  const searchKey = `${barberId}|${date}`;
  const loaded = result?.key === searchKey ? result : null;
  const slots = loaded?.slots ?? null;
  const chosen = picked?.key === searchKey ? picked.iso : (loaded?.best ?? null);

  useEffect(() => {
    if (!barberId || !date) return;
    let cancelled = false;
    getAvailableSlotsForAdminAction(barberId, date, entry.durationMinutes).then((list) => {
      if (cancelled) return;
      // Em ordem de hora; o mais próximo do pedido (dentro da tolerância) já vem marcado.
      const wanted = toMin(entry.preferredTime);
      const sorted = [...list].sort((a, b) => toMin(a.label) - toMin(b.label));
      const best = sorted
        .filter((s) => Math.abs(toMin(s.label) - wanted) <= entry.toleranceMinutes)
        .sort((a, b) => Math.abs(toMin(a.label) - wanted) - Math.abs(toMin(b.label) - wanted))[0];
      setResult({ key: `${barberId}|${date}`, slots: sorted, best: best?.iso ?? null });
    });
    return () => {
      cancelled = true;
    };
  }, [barberId, date, entry.durationMinutes, entry.preferredTime, entry.toleranceMinutes]);

  function confirm() {
    if (!chosen) return;
    startTransition(async () => {
      const result = await adminBookWaitlistEntryAction({ entryId: entry.id, barberId, startTimeIso: chosen });
      if (result.ok) {
        toast.success("Agendamento criado e removido da lista de espera.");
        router.refresh();
        onClose();
      } else {
        toast.error(result.error);
      }
    });
  }

  const wanted = toMin(entry.preferredTime);

  return (
    <Modal title="Confirmar agendamento" icon={<CalendarCheck className="h-5 w-5 text-success" />} onClose={onClose} busy={pending} className="max-w-lg">
      <p className="text-sm text-foreground-muted">
        <span className="font-medium text-foreground">{entry.customerName}</span> · {entry.serviceName} ({entry.durationMinutes} min). Pediu {entry.preferredTime} (±{entry.toleranceMinutes} min).
      </p>

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="space-y-1 text-xs text-foreground-muted">
          Barbeiro
          <Select value={barberId} onChange={(e) => setBarberId(e.target.value)} disabled={pending}>
            {barbers.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </Select>
        </label>
        <label className="space-y-1 text-xs text-foreground-muted">
          Dia
          <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} disabled={pending} />
        </label>
      </div>

      <div className="max-h-64 space-y-3 overflow-y-auto pr-1">
        {slots === null && <p className="text-sm text-foreground-muted">Buscando horários…</p>}
        {slots !== null && slots.length === 0 && <p className="text-sm text-danger">Nenhum horário livre para este barbeiro neste dia. Troque o barbeiro ou o dia.</p>}
        {slots !== null && slots.length > 0 && (
          <>
            {[
              { title: "Dentro do que o cliente aceita", list: slots.filter((s) => Math.abs(toMin(s.label) - wanted) <= entry.toleranceMinutes) },
              { title: "Outros horários livres", list: slots.filter((s) => Math.abs(toMin(s.label) - wanted) > entry.toleranceMinutes) },
            ]
              .filter((g) => g.list.length > 0)
              .map((g) => (
                <div key={g.title} className="space-y-1.5">
                  <p className="text-xs text-foreground-muted">{g.title}</p>
                  <div className="flex flex-wrap gap-2">
                    {g.list.map((s) => (
                      <button
                        key={s.iso}
                        type="button"
                        disabled={pending}
                        onClick={() => setPicked({ key: searchKey, iso: s.iso })}
                        aria-pressed={chosen === s.iso}
                        className={`rounded-xl border px-3 py-1.5 text-sm transition-colors ${
                          chosen === s.iso ? "border-secondary bg-secondary/25 font-medium text-foreground" : "text-foreground-muted hover:bg-[var(--surface-subtle-hover)]"
                        }`}
                      >
                        {s.label}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
          </>
        )}
      </div>

      <div className="flex justify-end gap-2 pt-1">
        <Button type="button" variant="ghost" onClick={onClose} disabled={pending}>
          Voltar
        </Button>
        <Button type="button" onClick={confirm} disabled={pending || !chosen}>
          {pending ? "Confirmando..." : "Confirmar agendamento"}
        </Button>
      </div>
    </Modal>
  );
}
