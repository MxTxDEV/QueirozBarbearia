import type { WhatsAppProvider, WhatsappSendResult } from "./types";
import { describeFetchError } from "./evolution-client";
import { isTransientSendError } from "./failure";

const RETRY_PAUSE_MS = 2000;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Adapter para o Evolution API (self-hosted, baseado em Baileys). Requer
 * EVOLUTION_API_URL, EVOLUTION_API_KEY e EVOLUTION_INSTANCE configurados via
 * variáveis de ambiente. A conexão do número (leitura do QR code) é feita na
 * tela /admin/whatsapp — ver `evolution-client.ts`.
 */
export class EvolutionApiWhatsAppProvider implements WhatsAppProvider {
  constructor(
    private readonly apiUrl: string,
    private readonly apiKey: string,
    private readonly instanceName: string
  ) {}

  /** Uma segunda tentativa na hora para falhas passageiras; se ainda assim falhar, o sistema reprograma o envio (auto-retry.ts). */
  async sendMessage(phone: string, message: string): Promise<WhatsappSendResult> {
    const first = await this.attempt(phone, message);
    if (first.ok || !first.errorMessage || !isTransientSendError(first.errorMessage)) return first;
    await sleep(RETRY_PAUSE_MS);
    return this.attempt(phone, message);
  }

  private async attempt(phone: string, message: string): Promise<WhatsappSendResult> {
    try {
      const res = await fetch(`${this.apiUrl}/message/sendText/${this.instanceName}`, {
        method: "POST",
        headers: {
          apikey: this.apiKey,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          number: phone.replace(/\D/g, ""),
          text: message,
        }),
      });

      if (!res.ok) {
        const body = await res.text();
        return { ok: false, errorMessage: `HTTP ${res.status}: ${body}` };
      }

      const json = (await res.json()) as { key?: { id?: string } };
      return { ok: true, providerMessageId: json.key?.id };
    } catch (error) {
      const message = describeFetchError(error);
      console.error("[WhatsApp/Evolution] Falha ao enviar mensagem:", message);
      return { ok: false, errorMessage: message };
    }
  }
}
