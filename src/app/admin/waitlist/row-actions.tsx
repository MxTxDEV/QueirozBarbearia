"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { adminCancelWaitlistEntryAction, adminConfirmWaitlistOfferAction } from "@/actions/waitlist";
import { Button } from "@/components/ui/button";
import { ConfirmEntryModal, type ConfirmEntry } from "./confirm-entry-modal";
import type { WaitlistStatus } from "@prisma/client";

export function WaitlistRowActions({
  entryId,
  status,
  entry,
  barbers,
}: {
  entryId: string;
  status: WaitlistStatus;
  entry: ConfirmEntry;
  barbers: { id: string; name: string }[];
}) {
  const [pending, startTransition] = useTransition();
  const [confirming, setConfirming] = useState(false);
  const isActive = status === "WAITING" || status === "OFFERED";

  function cancel() {
    if (!confirm("Cancelar esta entrada da lista de espera?")) return;
    startTransition(async () => {
      const result = await adminCancelWaitlistEntryAction(entryId);
      if (result.ok) toast.success("Entrada cancelada.");
      else toast.error(result.error);
    });
  }

  function confirmManually() {
    startTransition(async () => {
      const result = await adminConfirmWaitlistOfferAction(entryId);
      if (result.ok) toast.success("Agendamento confirmado.");
      else toast.error(result.error);
    });
  }

  if (!isActive) return null;

  return (
    <div className="flex items-center justify-end gap-1">
      {status === "OFFERED" && (
        <Button type="button" size="sm" variant="secondary" disabled={pending} onClick={confirmManually}>
          Confirmar
        </Button>
      )}
      {status === "WAITING" && (
        <Button type="button" size="sm" variant="secondary" disabled={pending} onClick={() => setConfirming(true)}>
          Confirmar
        </Button>
      )}
      {confirming && <ConfirmEntryModal entry={entry} barbers={barbers} onClose={() => setConfirming(false)} />}
      <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={cancel}>
        Cancelar
      </Button>
    </div>
  );
}
