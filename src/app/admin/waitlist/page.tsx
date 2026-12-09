import { ClipboardList } from "lucide-react";
import { requireAdminContext } from "@/lib/require-admin";
import { countWaitlistByStatus, listWaitlistEntries } from "@/lib/data/waitlist";
import { listBarbers } from "@/lib/data/barbers";
import { listServices } from "@/lib/data/services";
import type { AppointmentRangeFilter } from "@/lib/data/appointments";
import { formatDate, formatTime } from "@/lib/utils";
import { shopNow } from "@/lib/shop-time";
import { WAITLIST_STATUS_LABEL, WAITLIST_STATUS_VARIANT } from "@/lib/labels";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { EmptyState } from "@/components/ui/empty-state";
import { WaitlistRowActions } from "./row-actions";
import { WaitlistFilters } from "./waitlist-filters";
import type { WaitlistStatus } from "@prisma/client";

const VALID_STATUS = new Set<string>(["WAITING", "OFFERED", "CONFIRMED", "CANCELLED", "EXPIRED"]);
const VALID_RANGE = new Set<string>(["today", "tomorrow", "week", "all"]);

export default async function WaitlistPage({
  searchParams,
}: {
  searchParams: Promise<{ range?: string; barberId?: string; serviceId?: string; status?: string }>;
}) {
  const user = await requireAdminContext();
  const sp = await searchParams;
  // Padrão: TODOS os que estão aguardando, de qualquer dia (antes só aparecia a próxima semana e quem estava mais longe ficava escondido).
  const statusParam = sp.status && (VALID_STATUS.has(sp.status) || sp.status === "all") ? sp.status : "WAITING";
  const range = (sp.range && VALID_RANGE.has(sp.range) ? sp.range : "all") as AppointmentRangeFilter;
  const barberId = sp.barberId || undefined;
  const serviceId = sp.serviceId || undefined;
  const status = statusParam === "all" ? undefined : (statusParam as WaitlistStatus);

  const [entries, counts, barbers, services] = await Promise.all([
    listWaitlistEntries(user.companyId, { range, barberId, serviceId, status }),
    countWaitlistByStatus(user.companyId, { range, barberId, serviceId }),
    listBarbers(user.companyId),
    listServices(user.companyId),
  ]);
  const today = new Date(Date.UTC(shopNow().getUTCFullYear(), shopNow().getUTCMonth(), shopNow().getUTCDate()));
  const barberOptions = barbers.map((b) => ({ id: b.id, name: b.name }));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-foreground">Lista de Espera</h1>
        <p className="text-sm text-foreground-muted">
          Clientes aguardando uma vaga compatível. Ofertas com HOLD ativo ficam reservadas só para aquele cliente até o prazo
          de confirmação vencer.
        </p>
      </div>

      <WaitlistFilters
        current={{ status: statusParam, range, barberId: barberId ?? "", serviceId: serviceId ?? "" }}
        counts={counts}
        barbers={barberOptions}
        services={services.map((x) => ({ id: x.id, name: x.name }))}
      />

      <Card variant="solid">
        {entries.length === 0 ? (
          <EmptyState icon={ClipboardList} title="Nenhuma entrada nesta lista" description="Ninguém com esse status e esses filtros." />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Cliente</TableHead>
                <TableHead>Serviço</TableHead>
                <TableHead>Data</TableHead>
                <TableHead>Horário</TableHead>
                <TableHead>Tolerância</TableHead>
                <TableHead>Barbeiro</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Ações</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {entries.map((entry) => (
                <TableRow key={entry.id}>
                  <TableCell className="font-medium text-foreground">{entry.customer.fullName}</TableCell>
                  <TableCell className="text-foreground-muted">{entry.service.name}</TableCell>
                  <TableCell className="text-foreground-muted">
                    {formatDate(entry.date)}
                    {entry.date < today && entry.status === "WAITING" && <p className="text-xs text-warning">data já passou</p>}
                  </TableCell>
                  <TableCell className="text-foreground-muted">{formatTime(entry.preferredTime)}</TableCell>
                  <TableCell className="text-foreground-muted">±{entry.toleranceMinutes}min</TableCell>
                  <TableCell className="text-foreground-muted">
                    {entry.status === "OFFERED" && entry.offeredBarber
                      ? `${entry.offeredBarber.name} (oferecido)`
                      : entry.barber
                        ? entry.barber.name
                        : "Qualquer barbeiro"}
                  </TableCell>
                  <TableCell>
                    <Badge variant={WAITLIST_STATUS_VARIANT[entry.status]}>{WAITLIST_STATUS_LABEL[entry.status]}</Badge>
                    {entry.status === "OFFERED" && entry.holdExpiresAt && (
                      <p className="mt-1 text-xs text-foreground-muted">até {formatTime(entry.holdExpiresAt)}</p>
                    )}
                  </TableCell>
                  <TableCell className="text-right">
                    <WaitlistRowActions
                      entryId={entry.id}
                      status={entry.status}
                      barbers={barberOptions}
                      entry={{
                        id: entry.id,
                        customerName: entry.customer.fullName,
                        serviceName: entry.service.name,
                        durationMinutes: entry.service.durationMinutes,
                        date: entry.date.toISOString().slice(0, 10),
                        preferredTime: formatTime(entry.preferredTime),
                        toleranceMinutes: entry.toleranceMinutes,
                        barberId: entry.barberId,
                      }}
                    />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Card>
    </div>
  );
}
