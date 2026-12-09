"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CalendarClock, RotateCw, Send, X } from "lucide-react";
import { toast } from "sonner";
import { cancelScheduledWhatsappAction, retryWhatsappMessagesAction } from "@/actions/whatsapp-messages";
import { shopNow } from "@/lib/shop-time";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

export type FailedRow = { id: string; when: string; to: string; message: string; error: string | null; rawError?: string | null; resendable: boolean };
export type ScheduledRow = { id: string; to: string; message: string; sendAt: string };

const MAX_NOW = 30;

function defaultSendAt() {
  const d = shopNow();
  d.setUTCHours(d.getUTCHours() + 1, 0, 0, 0);
  return d.toISOString().slice(0, 16);
}

/**
 * Mensagens que não saíram: selecione uma ou várias e envie agora ou programe outro horário.
 * Também lista as programadas (dá para cancelar).
 */
export function FailedMessages({
  failed,
  scheduled,
  disconnected = false,
  readOnly = false,
}: {
  failed: FailedRow[];
  scheduled: ScheduledRow[];
  disconnected?: boolean;
  /** Barbeiro só consulta: sem selecionar, reenviar ou cancelar. */
  readOnly?: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [scheduling, setScheduling] = useState(false);
  const [sendAt, setSendAt] = useState(defaultSendAt);

  const resendable = useMemo(() => failed.filter((f) => f.resendable), [failed]);
  const allSelected = resendable.length > 0 && resendable.every((f) => selected.has(f.id));

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function run(ids: string[], when: string | null) {
    if (ids.length === 0) return;
    startTransition(async () => {
      const result = await retryWhatsappMessagesAction({ ids, sendAt: when });
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      const r = result.data!;
      if (when) toast.success(`${r.scheduled} mensagem(ns) programada(s).`);
      else if (r.failed > 0) toast.error(`${r.sent} enviada(s), ${r.failed} falharam de novo. Confira a conexão do WhatsApp.`);
      else toast.success(`${r.sent} mensagem(ns) enviada(s).`);
      setSelected(new Set());
      setScheduling(false);
      router.refresh();
    });
  }

  function cancel(id: string) {
    startTransition(async () => {
      const result = await cancelScheduledWhatsappAction([id]);
      if (result.ok) toast.success("Programação cancelada — a mensagem voltou para as falhas.");
      else toast.error(result.error);
      router.refresh();
    });
  }

  const ids = [...selected];

  return (
    <div className="space-y-4">
      {failed.length > 0 && (
        <Card className="border-danger/30">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-danger">
              <RotateCw className="h-4 w-4" /> Mensagens não enviadas ({failed.length})
            </CardTitle>
            <p className="text-sm text-foreground-muted">
              {readOnly ? "Mensagens que o sistema não conseguiu enviar." : "Selecione as que quer reenviar e escolha: enviar agora ou programar para outro horário."}
            </p>
            {disconnected && !readOnly && (
              <p className="rounded-lg border border-danger/30 bg-danger/10 p-2 text-sm text-danger">
                O WhatsApp está desconectado agora. Reconecte o número (QR code, mais abaixo nesta página) antes de reenviar, senão elas vão falhar de novo.
              </p>
            )}
          </CardHeader>
          <CardContent className="space-y-3">
            {!readOnly && (
              <div className="flex flex-wrap items-center gap-2">
                <label className="flex items-center gap-2 text-sm text-foreground-muted">
                  <input
                    type="checkbox"
                    className="h-4 w-4"
                    checked={allSelected}
                    onChange={() => setSelected(allSelected ? new Set() : new Set(resendable.map((f) => f.id)))}
                  />
                  Selecionar todas
                </label>
                <span className="text-xs text-foreground-muted">{selected.size} selecionada(s)</span>
                <div className="ml-auto flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    disabled={pending || ids.length === 0 || ids.length > MAX_NOW}
                    onClick={() => run(ids, null)}
                    title={ids.length > MAX_NOW ? `Para enviar agora: no máximo ${MAX_NOW} por vez` : undefined}
                  >
                    <Send className="h-4 w-4" /> {pending ? "Enviando..." : "Enviar agora"}
                  </Button>
                  <Button type="button" size="sm" variant="outline" disabled={pending || ids.length === 0} onClick={() => setScheduling((v) => !v)}>
                    <CalendarClock className="h-4 w-4" /> Enviar em outro horário
                  </Button>
                </div>
              </div>
            )}

            {scheduling && !readOnly && (
              <div className="flex flex-wrap items-center gap-2 rounded-xl bg-[var(--surface-subtle)] p-3">
                <span className="text-sm text-foreground-muted">Enviar em:</span>
                <Input type="datetime-local" value={sendAt} min={shopNow().toISOString().slice(0, 16)} onChange={(e) => setSendAt(e.target.value)} className="w-auto" aria-label="Data e hora do envio" />
                <Button type="button" size="sm" disabled={pending || !sendAt || ids.length === 0} onClick={() => run(ids, sendAt)}>
                  Programar {ids.length > 0 ? `(${ids.length})` : ""}
                </Button>
              </div>
            )}

            <ul className="divide-y rounded-xl border">
              {failed.map((f) => (
                <li key={f.id} className="flex items-start gap-3 p-3">
                  {!readOnly && (
                    <input
                      type="checkbox"
                      className="mt-1 h-4 w-4"
                      checked={selected.has(f.id)}
                      disabled={!f.resendable}
                      onChange={() => toggle(f.id)}
                      aria-label={`Selecionar mensagem para ${f.to}`}
                    />
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-foreground">
                      {f.to} <span className="text-xs font-normal text-foreground-muted">· {f.when}</span>
                    </p>
                    <p className="line-clamp-2 whitespace-pre-line text-xs text-foreground-muted" title={f.message}>
                      {f.resendable || f.error ? f.message : "Código de acesso do cliente — não dá para reenviar (ele pede um novo na tela de entrada)."}
                    </p>
                    {f.error && (
                      <p className="text-xs text-danger" title={f.rawError ?? undefined}>
                        Motivo: {f.error}
                        {!f.resendable && " (não dá para reenviar)"}
                      </p>
                    )}
                  </div>
                  {f.resendable && !readOnly && (
                    <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => run([f.id], null)}>
                      Reenviar
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      {scheduled.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <CalendarClock className="h-4 w-4" /> Mensagens programadas ({scheduled.length})
            </CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="divide-y rounded-xl border">
              {scheduled.map((s) => (
                <li key={s.id} className="flex items-start gap-3 p-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-foreground">
                      {s.to} <span className="text-xs font-normal text-secondary-light">· sai em {s.sendAt}</span>
                    </p>
                    <p className="line-clamp-2 whitespace-pre-line text-xs text-foreground-muted" title={s.message}>
                      {s.message}
                    </p>
                  </div>
                  {!readOnly && (
                    <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => cancel(s.id)}>
                      <X className="h-4 w-4" /> Cancelar
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
