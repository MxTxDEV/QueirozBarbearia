import "server-only";
import { prisma } from "@/lib/prisma";
import { shopNow } from "@/lib/shop-time";
import { AUTO_RETRY_DELAYS_MIN, autoRetryDelayMinutes } from "./failure";

type FailedRow = { id: string; companyId: string; customerId: string | null; phone: string; message: string; errorMessage: string | null; retryOfId: string | null };

/** Quantas tentativas automáticas (ou reenvios) já antecederam esta mensagem. */
async function attemptsBefore(retryOfId: string | null) {
  let attempts = 0;
  let current = retryOfId;
  while (current && attempts <= AUTO_RETRY_DELAYS_MIN.length) {
    const parent = await prisma.whatsappMessage.findUnique({ where: { id: current }, select: { retryOfId: true } });
    attempts++;
    current = parent?.retryOfId ?? null;
  }
  return attempts;
}

/**
 * Se a falha foi passageira, programa uma nova tentativa (o agendador envia quando chegar a hora) e tira a
 * falha da lista: ela só volta a aparecer se todas as tentativas automáticas também falharem.
 * Devolve true quando reprogramou.
 */
export async function requeueTransientFailure(row: FailedRow): Promise<boolean> {
  const delay = autoRetryDelayMinutes(row.errorMessage, row.message, await attemptsBefore(row.retryOfId));
  if (delay === null) return false;

  const claimed = await prisma.whatsappMessage.updateMany({
    where: { id: row.id, status: "FAILED", retriedAt: null },
    data: { retriedAt: new Date() },
  });
  if (claimed.count === 0) return false;

  await prisma.whatsappMessage.create({
    data: {
      companyId: row.companyId,
      customerId: row.customerId,
      phone: row.phone,
      message: row.message,
      direction: "OUTBOUND",
      status: "SCHEDULED",
      scheduledFor: new Date(shopNow().getTime() + delay * 60_000),
      retryOfId: row.id,
    },
  });
  return true;
}
