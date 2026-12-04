-- Reenvio de mensagens que falharam e envio programado.
ALTER TYPE "WhatsappStatus" ADD VALUE IF NOT EXISTS 'SCHEDULED';

ALTER TABLE "whatsapp_messages" ADD COLUMN "scheduled_for" TIMESTAMP(3);
ALTER TABLE "whatsapp_messages" ADD COLUMN "retried_at" TIMESTAMP(3);
ALTER TABLE "whatsapp_messages" ADD COLUMN "retry_of_id" TEXT;

CREATE INDEX "whatsapp_messages_status_scheduled_for_idx" ON "whatsapp_messages"("status", "scheduled_for");
