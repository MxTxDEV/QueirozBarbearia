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
