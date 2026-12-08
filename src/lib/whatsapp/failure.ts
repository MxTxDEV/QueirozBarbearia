/** Tipos de falha de envio que o sistema sabe explicar (sem depender de "server-only": usado também na tela). */
export type WhatsappFailureKind = "no-whatsapp" | "disconnected" | "provider" | "unreachable" | "other";

export type WhatsappFailure = {
  kind: WhatsappFailureKind;
  /** Texto em português para a pessoa que usa o sistema. */
  text: string;
  /** Reenviar a mesma mensagem para o mesmo número volta a falhar. */
  blocksResend: boolean;
};

/**
 * Traduz o erro cru do provedor (Evolution/Baileys) guardado em `whatsapp_messages.errorMessage`.
 * O texto original continua disponível na tela (dica ao passar o mouse) e no banco.
 */
export function explainWhatsappFailure(raw: string | null | undefined): WhatsappFailure | null {
  if (!raw) return null;
  if (/"exists"\s*:\s*false/i.test(raw)) {
    return { kind: "no-whatsapp", blocksResend: true, text: "Esse número não tem WhatsApp. Corrija o telefone no cadastro do cliente." };
  }
  if (/connection closed/i.test(raw)) {
    return { kind: "disconnected", blocksResend: false, text: "O WhatsApp estava desconectado na hora do envio. Reconecte o número (QR code) e reenvie." };
  }
  if (/cannot read properties of undefined/i.test(raw)) {
    return {
      kind: "provider",
      blocksResend: false,
      text: "O servidor do WhatsApp falhou ao enviar (sessão instável). Confira a conexão do número e reenvie poucas mensagens por vez.",
    };
  }
  if (/ECONNREFUSED|ENOTFOUND|ETIMEDOUT|fetch failed|UND_ERR/i.test(raw)) {
    return { kind: "unreachable", blocksResend: false, text: "Não foi possível falar com o servidor de WhatsApp. Tente de novo em instantes." };
  }
  return { kind: "other", blocksResend: false, text: raw };
}

/** Códigos de login do cliente ficam mascarados no histórico (••••••): não dá para reenviar, o cliente pede outro. */
export function isResendable(message: string) {
  return !message.includes("••••••");
}

/** Minutos de espera antes de cada nova tentativa automática (1ª, 2ª, 3ª). Depois disso a falha fica na lista para a pessoa tratar. */
export const AUTO_RETRY_DELAYS_MIN = [2, 10, 30] as const;

/**
 * Falhas passageiras (WhatsApp caiu e voltou, servidor reiniciando, sessão instável) são reenviadas sozinhas.
 * `attempt` = quantas novas tentativas automáticas esta mensagem já teve. Número sem WhatsApp, código de login
 * mascarado e erros desconhecidos nunca entram: repetir não muda nada.
 */
export function autoRetryDelayMinutes(rawError: string | null | undefined, message: string, attempt: number): number | null {
  const why = explainWhatsappFailure(rawError);
  if (!why || !["disconnected", "provider", "unreachable"].includes(why.kind)) return null;
  if (!isResendable(message)) return null;
  return AUTO_RETRY_DELAYS_MIN[attempt] ?? null;
}

/** Erros que costumam passar numa segunda tentativa imediata (usado dentro do provedor, antes de dar a mensagem como falha). */
export function isTransientSendError(rawError: string): boolean {
  const kind = explainWhatsappFailure(rawError)?.kind;
  return kind === "disconnected" || kind === "provider" || kind === "unreachable" || /^HTTP 5\d\d/.test(rawError);
}
