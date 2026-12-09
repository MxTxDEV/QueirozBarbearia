import { prisma } from "@/lib/prisma";
import { whatsappConnectionStatus } from "@/lib/whatsapp";
import { formatDate, formatTime } from "@/lib/utils";
import { Card, CardContent, CardHeader, CardTitle, CardValue } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { requireAdminContext } from "@/lib/require-admin";
import { WhatsappQrConnectPanel } from "./qr-connect-panel";
import { AutomationsEditor, type RuleDto } from "./automations-editor";
import { listAutomations } from "@/lib/whatsapp/automations";
import { loadMessageSettings, resolveBookingLink } from "@/lib/whatsapp/message-settings";
import Link from "next/link";
import { SchedulerNotice } from "./scheduler-notice";
import { FailedMessages } from "./failed-messages";
import { isResendable } from "@/lib/whatsapp/retry";
import { explainWhatsappFailure } from "@/lib/whatsapp/failure";
import { MessageHistoryList, Pager } from "@/components/whatsapp/message-history";

/**
 * Sempre dinâmica: a página consulta o estado da conexão do WhatsApp em
 * tempo real. Sem isso, o Next tenta pré-renderizar a rota durante o build,
 * a chamada `no-store` dispara um DynamicServerError para forçar o bailout,
 * e esse erro de controle acaba capturado pelo try/catch do cliente HTTP —
 * poluindo o log do build com uma falha que não existe.
 */
export const dynamic = "force-dynamic";

const SENT_PER_PAGE = 25;

type View = "conexao" | "historico" | "mensagens";

export default async function WhatsappSettingsPage({ searchParams }: { searchParams: Promise<{ tab?: string; page?: string }> }) {
  const user = await requireAdminContext();
  const { tab, page } = await searchParams;
  // Só o administrador mexe nas mensagens automáticas (barbeiro vê conexão e histórico).
  const canEditMessages = user.role === "ADMIN";
  const showMessages = canEditMessages && tab === "mensagens";

  if (showMessages) {
    const [rules, messageSettings] = await Promise.all([listAutomations(user.companyId), loadMessageSettings(user.companyId)]);
    const suggestedLink = await resolveBookingLink(user.companyId, { ...messageSettings, bookingLink: "" });
    const dtos: RuleDto[] = rules.map((r) => ({
      id: r.id,
      kind: r.kind as RuleDto["kind"],
      name: r.name,
      enabled: r.enabled,
      template: r.template,
      audience: r.audience as RuleDto["audience"],
      offsetMinutes: r.offsetMinutes,
      sendTime: r.sendTime,
      dayOfMonth: r.dayOfMonth,
      version: r.updatedAt.toISOString(),
    }));
    return (
      <div className="space-y-6">
        <PageHeader subtitle="Escolha o que é enviado, para quem, quando e com qual texto." />
        <Tabs active="mensagens" canEditMessages />
        <SchedulerNotice />
        <AutomationsEditor rules={dtos} companyName={user.companyName ?? ""} messageSettings={messageSettings} suggestedLink={suggestedLink} />
      </div>
    );
  }

  const status = await whatsappConnectionStatus(user.companyId);

  // ---------------------------------------------------------------- Histórico
  if (tab === "historico") {
    const pageNumber = Math.max(1, Number.parseInt(page ?? "1", 10) || 1);
    const sentWhere = { companyId: user.companyId, direction: "OUTBOUND" as const, status: { in: ["SENT", "DELIVERED"] as ("SENT" | "DELIVERED")[] } };
    const sentTotal = await prisma.whatsappMessage.count({ where: sentWhere });
    const pageCount = Math.max(1, Math.ceil(sentTotal / SENT_PER_PAGE));
    const currentPage = Math.min(pageNumber, pageCount);
    const [sentRows, failedPending, scheduledRows] = await Promise.all([
      prisma.whatsappMessage.findMany({
        where: sentWhere,
        orderBy: { createdAt: "desc" },
        skip: (currentPage - 1) * SENT_PER_PAGE,
        take: SENT_PER_PAGE,
        include: { customer: true },
      }),
      prisma.whatsappMessage.findMany({
        where: { companyId: user.companyId, status: "FAILED", retriedAt: null, direction: "OUTBOUND" },
        orderBy: { createdAt: "desc" },
        take: 100,
        include: { customer: true },
      }),
      prisma.whatsappMessage.findMany({
        where: { companyId: user.companyId, status: "SCHEDULED" },
        orderBy: { scheduledFor: "asc" },
        take: 100,
        include: { customer: true },
      }),
    ]);

    return (
      <div className="space-y-6">
        <PageHeader subtitle="Tudo o que o sistema enviou e o que não conseguiu enviar." />
        <Tabs active="historico" canEditMessages={canEditMessages} />

        <div className="grid items-start gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">Mensagens enviadas ({sentTotal})</CardTitle>
            </CardHeader>
            <CardContent>
              <MessageHistoryList
                emptyText="Nenhuma mensagem enviada ainda."
                messages={sentRows.map((m) => ({
                  id: m.id,
                  createdAt: m.createdAt,
                  message: m.message,
                  status: m.status,
                  retriedAt: m.retriedAt,
                  scheduledFor: m.scheduledFor,
                  errorMessage: m.errorMessage,
                  to: m.customer?.fullName ?? m.phone,
                }))}
              />
              <Pager page={currentPage} pageCount={pageCount} hrefFor={(n) => `/admin/whatsapp?tab=historico&page=${n}`} />
            </CardContent>
          </Card>

          <div className="space-y-4">
            {failedPending.length === 0 && scheduledRows.length === 0 && (
              <Card>
                <CardHeader>
                  <CardTitle>Mensagens não enviadas (0)</CardTitle>
                </CardHeader>
                <CardContent className="text-sm text-foreground-muted">Nenhuma mensagem com falha ou aguardando envio.</CardContent>
              </Card>
            )}
            <FailedMessages
              readOnly={!canEditMessages}
              disconnected={status.configuredKind === "evolution" && !status.connected}
              failed={failedPending.map((m) => {
                const why = explainWhatsappFailure(m.errorMessage);
                return {
                  id: m.id,
                  when: `${formatDate(m.createdAt)} ${formatTime(m.createdAt)}`,
                  to: m.customer?.fullName ?? m.phone,
                  message: m.message,
                  error: why?.text ?? null,
                  rawError: m.errorMessage,
                  resendable: isResendable(m.message) && !why?.blocksResend,
                };
              })}
              scheduled={scheduledRows.map((m) => ({
                id: m.id,
                to: m.customer?.fullName ?? m.phone,
                message: m.message,
                sendAt: m.scheduledFor ? `${formatDate(m.scheduledFor)} ${formatTime(m.scheduledFor)}` : "—",
              }))}
            />
          </div>
        </div>
      </div>
    );
  }

  // ---------------------------------------------------------------- Conexão
  const lastMessage = await prisma.whatsappMessage.findFirst({
    where: { companyId: user.companyId, status: { not: "SCHEDULED" } },
    orderBy: { createdAt: "desc" },
  });

  return (
    <div className="space-y-6">
      <PageHeader subtitle="Status da integração e conexão do número." />
      <Tabs active="conexao" canEditMessages={canEditMessages} />
      <SchedulerNotice />

      <div className="grid gap-4 sm:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Status da conexão</CardTitle>
          </CardHeader>
          <CardContent>
            <Badge variant={status.connected ? "success" : "warning"}>
              {status.connected
                ? "Conectado (API real)"
                : status.configuredKind === "evolution"
                  ? "Aguardando conexão"
                  : "Modo de desenvolvimento (mock)"}
            </Badge>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Último envio</CardTitle>
          </CardHeader>
          <CardContent>
            <CardValue className="text-base">
              {lastMessage ? `${formatDate(lastMessage.createdAt)} ${formatTime(lastMessage.createdAt)}` : "—"}
            </CardValue>
          </CardContent>
        </Card>
      </div>

      {status.configuredKind === "evolution" && (
        <WhatsappQrConnectPanel connected={status.connected} connectedNumber={status.connectedNumber} />
      )}

      {status.configuredKind !== "evolution" && !status.connected && (
        <Card>
          <CardContent className="text-sm text-foreground-muted">
            Nenhum provedor real de WhatsApp está configurado. Defina{" "}
            <code className="rounded bg-[var(--surface-subtle)] px-1">WHATSAPP_PROVIDER=evolution</code> (ou{" "}
            <code className="rounded bg-[var(--surface-subtle)] px-1">cloud_api</code>) e as credenciais
            correspondentes nas variáveis de ambiente para ativar o envio real. Enquanto isso, todas as mensagens são
            simuladas e registradas normalmente no histórico.
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function PageHeader({ subtitle }: { subtitle: string }) {
  return (
    <div>
      <h1 className="text-2xl font-semibold text-foreground">WhatsApp</h1>
      <p className="text-sm text-foreground-muted">{subtitle}</p>
    </div>
  );
}

function Tabs({ active, canEditMessages }: { active: View; canEditMessages: boolean }) {
  const tab = (id: View, href: string, label: string) => (
    <Link
      href={href}
      aria-current={active === id ? "page" : undefined}
      className={
        active === id
          ? "rounded-xl border border-secondary bg-secondary/20 px-4 py-2 text-sm font-medium text-foreground"
          : "rounded-xl border px-4 py-2 text-sm text-foreground-muted hover:bg-[var(--surface-subtle-hover)] hover:text-foreground"
      }
    >
      {label}
    </Link>
  );
  return (
    <nav aria-label="Seções do WhatsApp" className="flex flex-wrap gap-2">
      {tab("conexao", "/admin/whatsapp", "Conexão")}
      {tab("historico", "/admin/whatsapp?tab=historico", "Histórico")}
      {canEditMessages && tab("mensagens", "/admin/whatsapp?tab=mensagens", "Mensagens automáticas")}
    </nav>
  );
}
