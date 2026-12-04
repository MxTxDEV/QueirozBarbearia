"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { requireAdminOnly } from "@/lib/require-admin";
import { logAudit } from "@/lib/audit";
import { actionError, actionSuccess, type ActionResult } from "@/lib/action-helpers";
import { cancelScheduledMessages, MAX_RETRY_BATCH, retryFailedMessages, type RetryResult } from "@/lib/whatsapp/retry";

const retrySchema = z.object({
  ids: z.array(z.string().min(1)).min(1, "Selecione ao menos uma mensagem.").max(200),
  /** AAAA-MM-DDTHH:MM no relógio da barbearia; ausente = enviar agora. */
  sendAt: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, "Data e hora inválidas.")
    .nullable()
    .optional(),
});

/** Reenvia mensagens que falharam: agora ou em outro horário. */
export async function retryWhatsappMessagesAction(input: z.infer<typeof retrySchema>): Promise<ActionResult<RetryResult>> {
  try {
    const user = await requireAdminOnly();
    const data = retrySchema.parse(input);
    if (!data.sendAt && data.ids.length > MAX_RETRY_BATCH) {
      return actionError(new Error(`Para enviar agora, selecione no máximo ${MAX_RETRY_BATCH} por vez (o envio é espaçado para o WhatsApp não bloquear o número). Ou programe para outro horário.`));
    }
    const result = await retryFailedMessages(user.companyId, data.ids, data.sendAt ? new Date(`${data.sendAt}:00.000Z`) : null);
    await logAudit({
      companyId: user.companyId,
      userId: user.id,
      action: "whatsapp_messages_retried",
      entityType: "whatsapp_message",
      entityId: data.ids[0],
      metadata: { count: data.ids.length, sendAt: data.sendAt ?? null, ...result },
    });
    revalidatePath("/admin/whatsapp");
    return actionSuccess(result);
  } catch (error) {
    return actionError(error);
  }
}

/** Cancela mensagens programadas (voltam para a lista de falhas). */
export async function cancelScheduledWhatsappAction(ids: string[]): Promise<ActionResult<{ cancelled: number }>> {
  try {
    const user = await requireAdminOnly();
    const cancelled = await cancelScheduledMessages(user.companyId, z.array(z.string().min(1)).max(200).parse(ids));
    revalidatePath("/admin/whatsapp");
    return actionSuccess({ cancelled });
  } catch (error) {
    return actionError(error);
  }
}
