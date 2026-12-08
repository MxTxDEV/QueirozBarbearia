import "server-only";
import { prisma } from "@/lib/prisma";
import { shopNow } from "@/lib/shop-time";
import { getWhatsappProvider } from "./index";
import { explainWhatsappFailure, isResendable } from "./failure";
import { requeueTransientFailure } from "./auto-retry";

export { isResendable };

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/** Pausa entre mensagens: mandar dezenas de uma vez é o que faz o WhatsApp bloquear o número. */
const SPACING_MS = 2000;
export const MAX_RETRY_BATCH = 30;
const MAX_SCHEDULE_DAYS = 30;

type StoredMessage = { id: string; companyId: string; customerId: string | null; phone: string; message: string; retryOfId?: string | null };

/** Envia o texto já guardado e registra o resultado na própria linha. */
async function deliver(row: StoredMessage, options: { autoRequeue?: boolean } = {}) {
  const result = await getWhatsappProvider(row.companyId)
    .sendMessage(row.phone, row.message)
    .catch((error: unknown) => ({ ok: false as const, providerMessageId: undefined, errorMessage: error instanceof Error ? error.message : "Erro ao enviar." }));
  await prisma.whatsappMessage.update({
    where: { id: row.id },
    data: {
      status: result.ok ? "SENT" : "FAILED",
      providerMessageId: result.providerMessageId ?? null,
      errorMessage: result.ok ? null : (result.errorMessage ?? "Falha no envio."),
      scheduledFor: null,
    },
  });
  if (!result.ok && options.autoRequeue) {
    await requeueTransientFailure({
      id: row.id,
      companyId: row.companyId,
      customerId: row.customerId,
      phone: row.phone,
      message: row.message,
      errorMessage: result.errorMessage ?? null,
      retryOfId: row.retryOfId ?? null,
    });
  }
  return result.ok;
}

export type RetryResult = { sent: number; failed: number; scheduled: number; skipped: number };

/**
 * Reenvia mensagens que falharam: agora ou numa data/hora combinada (`sendAt`, relógio da barbearia como UTC).
 * Cada reenvio vira uma mensagem nova no histórico; a que falhou fica marcada como tratada e sai da lista de falhas.
 */
export async function retryFailedMessages(companyId: string, ids: string[], sendAt: Date | null): Promise<RetryResult> {
  const unique = [...new Set(ids)].slice(0, MAX_RETRY_BATCH);
  const result: RetryResult = { sent: 0, failed: 0, scheduled: 0, skipped: ids.length - unique.length };
  if (sendAt) {
    const now = shopNow().getTime();
    if (sendAt.getTime() < now - 60_000) throw new Error("Escolha um horário que ainda não passou.");
    if (sendAt.getTime() > now + MAX_SCHEDULE_DAYS * 86_400_000) throw new Error(`Programe com no máximo ${MAX_SCHEDULE_DAYS} dias de antecedência.`);
  }

  for (const id of unique) {
    // Reivindica a falha: duas pessoas clicando ao mesmo tempo não mandam duas vezes.
    const claimed = await prisma.whatsappMessage.updateMany({
      where: { id, companyId, status: "FAILED", retriedAt: null, direction: "OUTBOUND" },
      data: { retriedAt: new Date() },
    });
    if (claimed.count === 0) {
      result.skipped++;
      continue;
    }
    const original = await prisma.whatsappMessage.findUniqueOrThrow({ where: { id } });
    // Mascarada (código de login) ou número sem WhatsApp: mandar de novo só falharia outra vez.
    if (!isResendable(original.message) || explainWhatsappFailure(original.errorMessage)?.blocksResend) {
      await prisma.whatsappMessage.update({ where: { id }, data: { retriedAt: null } });
      result.skipped++;
      continue;
    }

    const created = await prisma.whatsappMessage.create({
      data: {
        companyId,
        customerId: original.customerId,
        phone: original.phone,
        message: original.message,
        direction: "OUTBOUND",
        status: sendAt ? "SCHEDULED" : "PENDING",
        scheduledFor: sendAt,
        retryOfId: original.id,
      },
    });
    if (sendAt) {
      result.scheduled++;
      continue;
    }
    if (await deliver(created)) result.sent++;
    else result.failed++;
    await sleep(SPACING_MS);
  }
  return result;
}

/** Cancela mensagens programadas: a original volta para a lista de falhas (ainda dá para reenviar). */
export async function cancelScheduledMessages(companyId: string, ids: string[]) {
  let cancelled = 0;
  for (const id of new Set(ids)) {
    const row = await prisma.whatsappMessage.findFirst({ where: { id, companyId, status: "SCHEDULED" } });
    if (!row) continue;
    const removed = await prisma.whatsappMessage.deleteMany({ where: { id, status: "SCHEDULED" } });
    if (removed.count === 0) continue;
    if (row.retryOfId) await prisma.whatsappMessage.updateMany({ where: { id: row.retryOfId, companyId }, data: { retriedAt: null } });
    cancelled++;
  }
  return cancelled;
}

/** Agendador: envia as programadas que já chegaram na hora. Idempotente (reivindica antes de enviar). */
export async function sendDueScheduledMessages(limit = 20) {
  const due = await prisma.whatsappMessage.findMany({
    where: { status: "SCHEDULED", scheduledFor: { lte: shopNow() } },
    orderBy: { scheduledFor: "asc" },
    take: limit,
  });
  let sent = 0;
  let failed = 0;
  for (const row of due) {
    const claimed = await prisma.whatsappMessage.updateMany({ where: { id: row.id, status: "SCHEDULED" }, data: { status: "PENDING" } });
    if (claimed.count === 0) continue;
    if (await deliver(row, { autoRequeue: true })) sent++;
    else failed++;
    await sleep(SPACING_MS);
  }
  return { checked: due.length, sent, failed };
}
