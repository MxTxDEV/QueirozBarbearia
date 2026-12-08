import { describe, expect, it } from "vitest";
import { explainWhatsappFailure } from "@/lib/whatsapp/failure";

describe("explainWhatsappFailure", () => {
  it("número sem WhatsApp bloqueia o reenvio", () => {
    const f = explainWhatsappFailure('HTTP 400: {"status":400,"error":"Bad Request","response":{"message":[{"jid":"553799636979@s.whatsapp.net","exists":false,"number":"5537999636979"}]}}');
    expect(f?.kind).toBe("no-whatsapp");
    expect(f?.blocksResend).toBe(true);
  });
  it("conexão fechada orienta reconectar e permite reenviar", () => {
    const f = explainWhatsappFailure('HTTP 500: {"status":500,"error":"Internal Server Error","response":{"message":"Connection Closed"}}');
    expect(f?.kind).toBe("disconnected");
    expect(f?.blocksResend).toBe(false);
  });
  it("erro interno do Baileys vira mensagem de sessão instável", () => {
    const f = explainWhatsappFailure(`HTTP 400: {"response":{"message":["TypeError: Cannot read properties of undefined (reading 'id')"]}}`);
    expect(f?.kind).toBe("provider");
  });
  it("erro de rede", () => {
    expect(explainWhatsappFailure("fetch failed: connect ECONNREFUSED (ECONNREFUSED)")?.kind).toBe("unreachable");
  });
  it("erro desconhecido mantém o texto original; vazio dá null", () => {
    expect(explainWhatsappFailure("algo novo")).toEqual({ kind: "other", blocksResend: false, text: "algo novo" });
    expect(explainWhatsappFailure(null)).toBeNull();
  });
});

import { autoRetryDelayMinutes, isResendable, isTransientSendError } from "@/lib/whatsapp/failure";

describe("tentativas automáticas", () => {
  const closed = 'HTTP 500: {"status":500,"error":"Internal Server Error","response":{"message":"Connection Closed"}}';
  const noWpp = 'HTTP 400: {"response":{"message":[{"exists":false}]}}';

  it("falha passageira é reprogramada em 2, 10 e 30 min e depois para", () => {
    expect(autoRetryDelayMinutes(closed, "Olá!", 0)).toBe(2);
    expect(autoRetryDelayMinutes(closed, "Olá!", 1)).toBe(10);
    expect(autoRetryDelayMinutes(closed, "Olá!", 2)).toBe(30);
    expect(autoRetryDelayMinutes(closed, "Olá!", 3)).toBeNull();
  });
  it("número sem WhatsApp, erro desconhecido e código de login nunca são reprogramados", () => {
    expect(autoRetryDelayMinutes(noWpp, "Olá!", 0)).toBeNull();
    expect(autoRetryDelayMinutes("algo novo", "Olá!", 0)).toBeNull();
    expect(autoRetryDelayMinutes(closed, "Seu código: ••••••", 0)).toBeNull();
    expect(isResendable("Seu código: ••••••")).toBe(false);
  });
  it("segunda tentativa imediata só para erros passageiros", () => {
    expect(isTransientSendError(closed)).toBe(true);
    expect(isTransientSendError("HTTP 503: indisponível")).toBe(true);
    expect(isTransientSendError(noWpp)).toBe(false);
  });
});
