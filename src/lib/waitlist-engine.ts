import "server-only";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { dateOnly, getAvailableSlots, type TimeSlot } from "@/lib/availability";
import {
  findClosestAvailableSlot,
  rankWaitlistCandidateMatches,
  type WaitlistCandidateMatch,
} from "@/lib/waitlist-helpers";
import { createNotification } from "@/lib/notifications";
import { sendWaitlistBooked, sendNewAppointmentAlertToShop } from "@/lib/whatsapp";
import { shopNow } from "@/lib/shop-time";
import { logAudit } from "@/lib/audit";
import { formatDate, formatTime } from "@/lib/utils";

type WaitingEntry = Prisma.WaitlistEntryGetPayload<{ include: { service: true } }>;

/**
 * Vincula UM candidato a um horário que abriu: cria o agendamento de verdade (mesma regra de disponibilidade,
 * conflito e transação de qualquer agendamento) e marca a entrada como CONFIRMED. Protegido por "reivindicação":
 * antes de criar, a entrada passa de WAITING para CONFIRMED num updateMany com guarda — se outro processo (ou a
 * pessoa, cancelando na tela) mexeu nela entre o cálculo e agora, ninguém é vinculado duas vezes. Se o horário
 * foi tomado no meio do caminho, a entrada volta para WAITING e quem chamou tenta o próximo da fila.
 */
async function tryLinkEntry(companyId: string, barberId: string, entry: WaitingEntry, start: Date) {
  const claimed = await prisma.waitlistEntry.updateMany({ where: { id: entry.id, status: "WAITING" }, data: { status: "CONFIRMED" } });
  if (claimed.count === 0) return null;

  // Import tardio: appointments.ts importa este arquivo (cancelamento → motor), então evita dependência circular na carga.
  const { createAppointmentCore } = await import("@/actions/appointments");
  const created = await createAppointmentCore(
    { customerId: entry.customerId, barberId, serviceIds: [entry.serviceId], startTimeIso: start.toISOString() },
    companyId,
    { quiet: true }
  ).catch(() => null);

  if (!created || !created.ok) {
    await prisma.waitlistEntry.updateMany({ where: { id: entry.id, status: "CONFIRMED", confirmedAppointmentId: null }, data: { status: "WAITING" } });
    return null;
  }

  const linked = await prisma.waitlistEntry.update({
    where: { id: entry.id },
    data: { status: "CONFIRMED", confirmedAppointmentId: created.data!.id },
    include: { customer: true, service: true },
  });
  const barber = await prisma.barber.findUniqueOrThrow({ where: { id: barberId }, select: { name: true } });

  await logAudit({
    companyId,
    action: "waitlist_auto_linked",
    entityType: "waitlist_entry",
    entityId: linked.id,
    appointmentId: created.data!.id,
    metadata: { customerId: linked.customerId, barberId, start: start.toISOString() },
  });

  await createNotification({
    companyId,
    title: "🟢 Lista de espera: vaga vinculada automaticamente",
    message: `${linked.customer.fullName} foi agendado(a) em ${formatDate(start)} às ${formatTime(start)} com ${barber.name} (${linked.service.name}).`,
    type: "NEW_APPOINTMENT",
    relatedEntityType: "appointment",
    relatedEntityId: created.data!.id,
  }).catch((error) => console.error("[waitlist] notificação:", error));

  const when = { date: formatDate(start), time: formatTime(start) };
  await sendWaitlistBooked(companyId, linked.customer.whatsapp, linked.customer.id, {
    customerName: linked.customer.fullName,
    serviceName: linked.service.name,
    barberName: barber.name,
    ...when,
  }).catch((error) => console.error("[waitlist] aviso ao cliente:", error));
  await sendNewAppointmentAlertToShop(companyId, {
    customerName: linked.customer.fullName,
    ...when,
    barberName: barber.name,
    services: [linked.service.name],
    totalPrice: linked.service.price.toString(),
    status: "Aguardando confirmação (veio da lista de espera)",
  }).catch((error) => console.error("[waitlist] aviso à barbearia:", error));

  return linked;
}

/**
 * Motor de compatibilidade: dado que uma vaga pode ter surgido para
 * `barberId` em `date` (cancelamento, remarcação, bloqueio removido, mudança de expediente...),
 * acha o melhor candidato WAITING compatível e VINCULA direto: cria o agendamento e avisa o cliente.
 *
 * Processa só UM vínculo por chamada (uma vaga liberada → um cliente). Quem quiser esgotar a fila chama de novo
 * (ver `linkWaitingEntries`), então o processamento é sempre limitado e sem recursão.
 *
 * `excludeEntryId` existe especificamente para o caso de reentrada por
 * expiração: o createdAt de quem acabou de perder o HOLD não piora só por
 * ter perdido, então sem essa exclusão ele venceria a prioridade nesta
 * mesma rodada e receberia a MESMA vaga de novo — nunca passando a vez pro
 * próximo da fila (ver expireHoldAndRematch). Fora desse caso, ele volta a
 * concorrer normalmente pela próxima vaga que surgir.
 */
export async function linkNextWaitlistCandidate(
  companyId: string,
  barberId: string,
  date: Date,
  options?: { excludeEntryId?: string }
) {
  const day = dateOnly(date);

  const candidates = await prisma.waitlistEntry.findMany({
    where: {
      companyId,
      date: day,
      status: "WAITING",
      OR: [{ barberId }, { barberId: null }],
      id: options?.excludeEntryId ? { not: options.excludeEntryId } : undefined,
    },
    include: { service: true },
  });
  if (candidates.length === 0) return null;

  const slotsByDuration = new Map<number, TimeSlot[]>();
  const matches: Array<{ entry: WaitingEntry; slot: TimeSlot }> = [];

  for (const entry of candidates) {
    const duration = entry.service.durationMinutes;
    let slots = slotsByDuration.get(duration);
    if (!slots) {
      slots = await getAvailableSlots({ barberId, date: day, totalDurationMinutes: duration });
      slotsByDuration.set(duration, slots);
    }
    const bestSlot = findClosestAvailableSlot(entry.preferredTime, entry.toleranceMinutes, slots);
    if (bestSlot) matches.push({ entry, slot: bestSlot });
  }
  if (matches.length === 0) return null;

  const candidateMatches: WaitlistCandidateMatch[] = matches.map(({ entry, slot }) => ({
    entryId: entry.id,
    exactTimeMatch: slot.start.getTime() === entry.preferredTime.getTime(),
    requestedThisBarber: entry.barberId === barberId,
    distanceMs: Math.abs(slot.start.getTime() - entry.preferredTime.getTime()),
    createdAt: entry.createdAt,
  }));
  const ranked = rankWaitlistCandidateMatches(candidateMatches);

  // Tenta em ordem de prioridade; se o topo perder a corrida de concorrência
  // (outro processo pegou o horário entre o cálculo e a tentativa), tenta o
  // próximo — sem isso, uma única colisão deixaria a vaga sem ser oferecida
  // a ninguém neste ciclo.
  for (const rankedMatch of ranked) {
    const match = matches.find((m) => m.entry.id === rankedMatch.entryId);
    if (!match) continue;
    const linked = await tryLinkEntry(companyId, barberId, match.entry, match.slot.start);
    if (linked) return linked;
  }
  return null;
}

/**
 * Expira UM hold vencido (CAS OFFERED→WAITING) e, se conseguiu expirar de
 * fato (idempotente — se outra execução concorrente já tinha expirado esta
 * mesma entrada, count será 0 e não faz nada), dispara o motor de novo para
 * o mesmo barbeiro/data, oferecendo a vaga liberada ao próximo da fila.
 */
export async function expireHoldAndRematch(entry: { id: string; companyId: string; offeredBarberId: string | null; date: Date }) {
  const result = await prisma.waitlistEntry.updateMany({
    where: { id: entry.id, status: "OFFERED" },
    data: { status: "WAITING", offeredBarberId: null, offeredStartTime: null, offeredEndTime: null, holdExpiresAt: null, notifiedAt: null },
  });
  if (result.count === 0) return false;

  await logAudit({ companyId: entry.companyId, action: "waitlist_offer_expired", entityType: "waitlist_entry", entityId: entry.id });

  if (entry.offeredBarberId) {
    await linkNextWaitlistCandidate(entry.companyId, entry.offeredBarberId, entry.date, { excludeEntryId: entry.id });
  }
  return true;
}

/**
 * Job (cron) — varre HOLDs vencidos de todas as empresas, libera a vaga e
 * oferece ao próximo candidato compatível. Idempotente do mesmo jeito que
 * sendDueAppointmentReminders (src/lib/appointment-reminders.ts): pode
 * rodar com qualquer frequência, o CAS em expireHoldAndRematch garante que
 * cada HOLD só é processado uma vez. Antes mesmo deste job rodar, um HOLD
 * vencido já é tratado como livre por getAvailableSlots/hasSchedulingConflict
 * (filtram holdExpiresAt > agora) — este job só formaliza a transição de
 * estado e dispara a próxima oferta.
 */
export async function expireDueWaitlistHolds() {
  const due = await prisma.waitlistEntry.findMany({
    where: { status: "OFFERED", holdExpiresAt: { lte: new Date() } },
    select: { id: true, companyId: true, offeredBarberId: true, date: true },
  });

  let expired = 0;
  for (const entry of due) {
    const did = await expireHoldAndRematch(entry);
    if (did) expired++;
  }
  return { checked: due.length, expired };
}

/**
 * Esgota a fila de uma data: para cada barbeiro ativo da barbearia, vincula quem estiver aguardando e couber, um
 * por vez, até não sobrar ninguém compatível (limite de segurança por barbeiro).
 */
export async function linkWaitlistForDate(companyId: string, date: Date) {
  const day = dateOnly(date);
  const barbers = await prisma.barber.findMany({ where: { companyId, active: true }, select: { id: true } });
  let linked = 0;
  for (const barber of barbers) {
    for (let i = 0; i < 20; i++) {
      const result = await linkNextWaitlistCandidate(companyId, barber.id, day);
      if (!result) break;
      linked++;
    }
  }
  return linked;
}

/**
 * Job (agendador, todo minuto): olha TODOS os que estão aguardando de hoje em diante e vincula quem já tem horário.
 * Pega o que nenhum gatilho avisa: o barbeiro mudou expediente ou intervalo, voltou de folga, um agendamento foi
 * remarcado… Idempotente (a reivindicação em `tryLinkEntry` impede vincular duas vezes).
 */
export async function linkWaitingEntries() {
  const today = dateOnly(shopNow());
  const groups = await prisma.waitlistEntry.groupBy({
    by: ["companyId", "date"],
    where: { status: "WAITING", date: { gte: today } },
  });
  let linked = 0;
  for (const group of groups) {
    linked += await linkWaitlistForDate(group.companyId, group.date).catch((error) => {
      console.error("[waitlist] varredura falhou:", error);
      return 0;
    });
  }
  return { groups: groups.length, linked };
}
