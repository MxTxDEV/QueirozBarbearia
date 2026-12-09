import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { formatDate, formatTime } from "@/lib/utils";
import { explainWhatsappFailure } from "@/lib/whatsapp/failure";

export type HistoryMessage = {
  id: string;
  createdAt: Date;
  message: string;
  status: "PENDING" | "SENT" | "DELIVERED" | "FAILED" | "SCHEDULED";
  retriedAt: Date | null;
  scheduledFor: Date | null;
  errorMessage: string | null;
  /** Nome do cliente (ou telefone), quando a lista mostra destinatários. */
  to?: string;
};

type BadgeVariant = "success" | "warning" | "danger";

export function messageStatus(m: Pick<HistoryMessage, "status" | "retriedAt" | "scheduledFor">): { label: string; variant: BadgeVariant } {
  if (m.status === "SENT" || m.status === "DELIVERED") return { label: "Enviada", variant: "success" };
  if (m.status === "FAILED") return m.retriedAt ? { label: "Não enviada · tentada de novo", variant: "warning" } : { label: "Não enviada", variant: "danger" };
  if (m.status === "SCHEDULED") {
    return { label: `Programada${m.scheduledFor ? ` para ${formatDate(m.scheduledFor)} ${formatTime(m.scheduledFor)}` : ""}`, variant: "warning" };
  }
  return { label: "Enviando", variant: "warning" };
}

/** Lista de mensagens com o texto completo, status e, quando falhou, o motivo em português. */
export function MessageHistoryList({ messages, emptyText }: { messages: HistoryMessage[]; emptyText: string }) {
  if (messages.length === 0) return <p className="text-sm text-foreground-muted">{emptyText}</p>;
  return (
    <ul className="divide-y rounded-xl border">
      {messages.map((m) => {
        const status = messageStatus(m);
        const why = m.status === "FAILED" ? explainWhatsappFailure(m.errorMessage) : null;
        return (
          <li key={m.id} className="space-y-1 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-medium text-foreground">
                {m.to ? `${m.to} ` : ""}
                <span className="text-xs font-normal text-foreground-muted">
                  {m.to ? "· " : ""}
                  {formatDate(m.createdAt)} {formatTime(m.createdAt)}
                </span>
              </p>
              <Badge variant={status.variant}>{status.label}</Badge>
            </div>
            <p className="whitespace-pre-line break-words text-sm text-foreground-muted">{m.message}</p>
            {why && (
              <p className="text-xs text-danger" title={m.errorMessage ?? undefined}>
                Motivo: {why.text}
              </p>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** Paginação simples por links (a página é um componente de servidor). */
export function Pager({ page, pageCount, hrefFor }: { page: number; pageCount: number; hrefFor: (page: number) => string }) {
  if (pageCount <= 1) return null;
  const link = "rounded-xl border px-3 py-1.5 text-sm text-foreground-muted hover:bg-[var(--surface-subtle-hover)] hover:text-foreground";
  return (
    <nav aria-label="Páginas" className="mt-3 flex items-center justify-between gap-2">
      {page > 1 ? (
        <Link href={hrefFor(page - 1)} className={link}>
          ← Mais recentes
        </Link>
      ) : (
        <span />
      )}
      <span className="text-xs text-foreground-muted">
        Página {page} de {pageCount}
      </span>
      {page < pageCount ? (
        <Link href={hrefFor(page + 1)} className={link}>
          Mais antigas →
        </Link>
      ) : (
        <span />
      )}
    </nav>
  );
}
