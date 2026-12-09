import "server-only";
import { prisma } from "@/lib/prisma";
import { shopNow } from "@/lib/shop-time";
import { dateOnly, getAvailableSlots, type TimeSlot } from "@/lib/availability";
import { resolveBreak } from "@/lib/availability-helpers";
import { closuresFor } from "@/lib/day-marks";
import { hhmmToMin, minToHHMM } from "@/lib/customer-slots";
import { bestFitInWindow, findClosestAvailableSlot, naturalFreeAt, type BusyBlock } from "@/lib/waitlist-helpers";

/** Situação ao vivo de quem está aguardando (calculada a cada abertura da tela, nada fica guardado no banco). */
export type WaitlistLiveStatus =
  | { kind: "past" }
  | { kind: "closed"; reason: string }
  | { kind: "available"; barberId: string; barberName: string; startLabel: string; startIso: string }
  | {
      kind: "blocked";
      barberName: string;
      /** Quantos minutos precisam ser liberados para o atendimento caber. */
      needMinutes: number;
      /** Início que menos esbarra (HH:MM). */
      startLabel: string;
      /** Quem/o que ocupa esse horário. */
      blockers: { label: string; from: string; to: string; kind: BusyBlock["kind"]; /** Hoje: em quantos minutos termina (atendimentos). */ endsInMinutes: number | null }[];
      /** Se o que ocupa termina sozinho dentro do que o cliente aceita: a que horas libera ("HH:MM") e em quantos minutos (hoje). */
      freesAtLabel: string | null;
      freesInMinutes: number | null;
    };

type EntryInput = {
  id: string;
  date: Date;
  preferredTime: Date;
  toleranceMinutes: number;
  barberId: string | null;
  service: { durationMinutes: number };
};

const ACTIVE = ["PENDING", "CONFIRMED", "COMPLETED"] as const;
const minutesOf = (d: Date) => d.getUTCHours() * 60 + d.getUTCMinutes();

type DayData = {
  segments: { start: number; end: number }[] | null; // null = barbeiro não trabalha / folga / dia fechado
  closedReason: string | null;
  busy: BusyBlock[];
  gridOriginMin: number;
};

async function loadDay(barberId: string, companyId: string, day: Date): Promise<DayData> {
  const weekday = day.getUTCDay();
  const [workingHour, breakOverride, timeOff, marks, appointments, blocks, holds] = await Promise.all([
    prisma.barberWorkingHour.findUnique({ where: { barberId_weekday: { barberId, weekday } } }),
    prisma.barberBreakOverride.findUnique({ where: { barberId_date: { barberId, date: day } } }),
    prisma.barberTimeOff.findFirst({ where: { barberId, startDate: { lte: day }, endDate: { gte: day } } }),
    prisma.calendarDayMark.findMany({ where: { companyId, date: day, OR: [{ barberId: null }, { barberId }] } }),
    prisma.appointment.findMany({
      where: { barberId, appointmentDate: day, status: { in: [...ACTIVE] } },
      select: { startTime: true, endTime: true, walkInName: true, customer: { select: { fullName: true } } },
    }),
    prisma.barberBlock.findMany({ where: { barberId, date: day }, select: { startTime: true, endTime: true } }),
    prisma.waitlistEntry.findMany({
      where: { offeredBarberId: barberId, status: "OFFERED", holdExpiresAt: { gt: new Date() } },
      select: { offeredStartTime: true, offeredEndTime: true, customer: { select: { fullName: true } } },
    }),
  ]);

  if (!workingHour) return { segments: null, closedReason: "sem expediente nesse dia", busy: [], gridOriginMin: 0 };
  if (timeOff) return { segments: null, closedReason: "barbeiro de folga/férias", busy: [], gridOriginMin: 0 };
  const closures = closuresFor(marks, barberId);
  if (closures.wholeDay) return { segments: null, closedReason: closures.wholeDay, busy: [], gridOriginMin: 0 };

  const start = hhmmToMin(workingHour.startTime);
  const end = hhmmToMin(workingHour.endTime);
  const brk = resolveBreak(workingHour, breakOverride);
  const segments = brk
    ? [
        { start, end: Math.min(end, hhmmToMin(brk.start)) },
        { start: Math.max(start, hhmmToMin(brk.end)), end },
      ].filter((s) => s.end > s.start)
    : [{ start, end }];

  const busy: BusyBlock[] = [
    ...appointments.map((a) => ({ start: minutesOf(a.startTime), end: minutesOf(a.endTime), label: a.customer?.fullName ?? a.walkInName ?? "Cliente avulso", kind: "appointment" as const })),
    ...blocks.map((b) => ({ start: minutesOf(b.startTime), end: minutesOf(b.endTime), label: "Horário bloqueado", kind: "block" as const })),
    ...holds
      .filter((h) => h.offeredStartTime && h.offeredEndTime)
      .map((h) => ({ start: minutesOf(h.offeredStartTime!), end: minutesOf(h.offeredEndTime!), label: `${h.customer.fullName} (reservado da lista de espera)`, kind: "hold" as const })),
    ...closures.windows.map((w) => ({ start: w.start, end: w.end, label: w.reason, kind: "mark" as const })),
  ];
  return { segments, closedReason: null, busy, gridOriginMin: start };
}

/**
 * Para cada entrada AGUARDANDO: tem horário livre agora (verde)? Se não, quanto falta liberar, quem ocupa o horário e,
 * quando dá para saber, em quantos minutos libera sozinho.
 */
export async function liveStatusForWaiting(
  companyId: string,
  entries: EntryInput[],
  barbers: { id: string; name: string }[]
): Promise<Map<string, WaitlistLiveStatus>> {
  const result = new Map<string, WaitlistLiveStatus>();
  const now = shopNow();
  const today = dateOnly(now);
  const nowMin = minutesOf(now);

  const dayCache = new Map<string, Promise<DayData>>();
  const slotCache = new Map<string, Promise<TimeSlot[]>>();
  const dayOf = (barberId: string, day: Date) => {
    const key = `${barberId}|${day.toISOString()}`;
    if (!dayCache.has(key)) dayCache.set(key, loadDay(barberId, companyId, day));
    return dayCache.get(key)!;
  };
  const slotsOf = (barberId: string, day: Date, duration: number) => {
    const key = `${barberId}|${day.toISOString()}|${duration}`;
    if (!slotCache.has(key)) slotCache.set(key, getAvailableSlots({ barberId, date: day, totalDurationMinutes: duration }));
    return slotCache.get(key)!;
  };

  for (const entry of entries) {
    const day = dateOnly(entry.date);
    if (day < today) {
      result.set(entry.id, { kind: "past" });
      continue;
    }
    const candidates = entry.barberId ? barbers.filter((b) => b.id === entry.barberId) : barbers;
    const duration = entry.service.durationMinutes;

    // 1) Tem vaga agora? (mesma regra do motor: horário livre mais próximo do pedido, dentro da tolerância)
    let free: { barberId: string; barberName: string; start: Date; distance: number } | null = null;
    for (const barber of candidates) {
      const slot = findClosestAvailableSlot(entry.preferredTime, entry.toleranceMinutes, await slotsOf(barber.id, day, duration));
      if (!slot) continue;
      const distance = Math.abs(slot.start.getTime() - entry.preferredTime.getTime());
      if (!free || distance < free.distance) free = { barberId: barber.id, barberName: barber.name, start: slot.start, distance };
    }
    if (free) {
      result.set(entry.id, { kind: "available", barberId: free.barberId, barberName: free.barberName, startLabel: minToHHMM(minutesOf(free.start)), startIso: free.start.toISOString() });
      continue;
    }

    // 2) Sem vaga: o que mais se aproxima e o que falta liberar.
    const preferredMin = minutesOf(entry.preferredTime);
    let bestFit: { barberName: string; fit: NonNullable<ReturnType<typeof bestFitInWindow>> } | null = null;
    let closedReason: string | null = null;
    for (const barber of candidates) {
      const data = await dayOf(barber.id, day);
      if (!data.segments) {
        closedReason = closedReason ?? `${barber.name}: ${data.closedReason}`;
        continue;
      }
      const fit = bestFitInWindow({
        segments: data.segments,
        busy: data.busy,
        preferredMin,
        toleranceMin: entry.toleranceMinutes,
        durationMin: duration,
        earliestMin: day.getTime() === today.getTime() ? nowMin : undefined,
        gridOriginMin: data.gridOriginMin,
      });
      if (!fit) continue;
      if (!bestFit || fit.overlapMin < bestFit.fit.overlapMin) bestFit = { barberName: barber.name, fit };
    }
    if (!bestFit) {
      result.set(entry.id, { kind: "closed", reason: closedReason ?? "nenhum horário cabe dentro do que o cliente aceita" });
      continue;
    }

    const { fit } = bestFit;
    const freeAt = naturalFreeAt(fit, preferredMin + entry.toleranceMinutes);
    result.set(entry.id, {
      kind: "blocked",
      barberName: bestFit.barberName,
      needMinutes: fit.overlapMin,
      startLabel: minToHHMM(fit.startMin),
      blockers: fit.blockers.map((b) => ({
        label: b.label,
        from: minToHHMM(b.start),
        to: minToHHMM(b.end),
        kind: b.kind,
        endsInMinutes: day.getTime() === today.getTime() && (b.kind === "appointment" || b.kind === "hold") && b.end > nowMin ? b.end - nowMin : null,
      })),
      freesAtLabel: freeAt === null ? null : minToHHMM(freeAt),
      freesInMinutes: freeAt !== null && day.getTime() === today.getTime() ? Math.max(0, freeAt - nowMin) : null,
    });
  }
  return result;
}
