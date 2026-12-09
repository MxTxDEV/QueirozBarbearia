/**
 * Funções puras (sem acesso a banco) do motor da lista de espera — mesma
 * separação de src/lib/availability-helpers.ts, pelo mesmo motivo: testáveis
 * direto, sem "server-only" e sem tocar Prisma.
 */

/**
 * Minutos que uma vaga oferecida fica reservada só pra um cliente antes de
 * voltar pra fila. Único lugar onde esse número aparece — nunca espalhar
 * o literal 15 pelo código (ver src/lib/waitlist.ts).
 */
export const WAITLIST_HOLD_DURATION_MINUTES = 15;

/** Janela [min, max] que o cliente aceita, em torno do horário preferido. */
export function toleranceWindow(preferredTime: Date, toleranceMinutes: number): { min: Date; max: Date } {
  const toleranceMs = toleranceMinutes * 60_000;
  return {
    min: new Date(preferredTime.getTime() - toleranceMs),
    max: new Date(preferredTime.getTime() + toleranceMs),
  };
}

export function isWithinTolerance(candidate: Date, preferredTime: Date, toleranceMinutes: number): boolean {
  const { min, max } = toleranceWindow(preferredTime, toleranceMinutes);
  return candidate >= min && candidate <= max;
}

/**
 * Dado os horários livres de um dia (já calculados pelo motor de
 * disponibilidade) e a preferência de um cliente, acha o horário livre mais
 * próximo do preferido dentro da tolerância. Em empate de distância, o mais
 * cedo vence (determinístico). Retorna null se nenhum horário livre cai
 * dentro da tolerância.
 */
export function findClosestAvailableSlot<T extends { start: Date }>(
  preferredTime: Date,
  toleranceMinutes: number,
  availableSlots: readonly T[]
): T | null {
  let best: T | null = null;
  let bestDistanceMs = Infinity;

  for (const slot of availableSlots) {
    if (!isWithinTolerance(slot.start, preferredTime, toleranceMinutes)) continue;
    const distanceMs = Math.abs(slot.start.getTime() - preferredTime.getTime());
    if (distanceMs < bestDistanceMs || (distanceMs === bestDistanceMs && best && slot.start < best.start)) {
      best = slot;
      bestDistanceMs = distanceMs;
    }
  }

  return best;
}

/** Um candidato da lista de espera já resolvido contra uma vaga específica, pronto pra ser ordenado por prioridade. */
export type WaitlistCandidateMatch = {
  entryId: string;
  /** O horário oferecido bate exatamente com o horário preferido do cliente. */
  exactTimeMatch: boolean;
  /** O cliente pediu especificamente este barbeiro (não "qualquer barbeiro"). */
  requestedThisBarber: boolean;
  /** |horário oferecido - horário preferido|, em ms. */
  distanceMs: number;
  createdAt: Date;
};

/**
 * Ordem determinística de prioridade (nunca aleatória) quando mais de um
 * cliente da lista de espera é compatível com a mesma vaga:
 * 1. horário exato bate com o preferido
 * 2. pediu especificamente este barbeiro
 * 3. menor distância até o horário preferido
 * 4. entrou primeiro na lista (createdAt mais antigo)
 * 5. desempate final por id, só pra garantir uma ordem 100% estável mesmo
 *    no caso extremo de dois registros com timestamps idênticos.
 */
export function compareWaitlistCandidateMatches(a: WaitlistCandidateMatch, b: WaitlistCandidateMatch): number {
  if (a.exactTimeMatch !== b.exactTimeMatch) return a.exactTimeMatch ? -1 : 1;
  if (a.requestedThisBarber !== b.requestedThisBarber) return a.requestedThisBarber ? -1 : 1;
  if (a.distanceMs !== b.distanceMs) return a.distanceMs - b.distanceMs;
  const createdDiff = a.createdAt.getTime() - b.createdAt.getTime();
  if (createdDiff !== 0) return createdDiff;
  return a.entryId < b.entryId ? -1 : a.entryId > b.entryId ? 1 : 0;
}

/** Ordena candidatos compatíveis pela prioridade acima; o primeiro da lista é quem deve receber a oferta. */
export function rankWaitlistCandidateMatches(matches: readonly WaitlistCandidateMatch[]): WaitlistCandidateMatch[] {
  return [...matches].sort(compareWaitlistCandidateMatches);
}

// ---------------------------------------------------------------------------
// "Falta liberar quanto?" — análise de uma entrada que ainda não tem vaga
// ---------------------------------------------------------------------------

/** Algo que ocupa a agenda do barbeiro (minutos desde 00:00 do dia). */
export type BusyBlock = {
  start: number;
  end: number;
  /** Quem/o quê: nome do cliente, "Bloqueio", "Reservado na lista de espera"… */
  label: string;
  /** appointment/hold terminam sozinhos ou podem ser cancelados; block/mark são decisões da barbearia. */
  kind: "appointment" | "hold" | "block" | "mark";
};

export type WindowFit = {
  /** Melhor início (minutos desde 00:00) dentro do que o cliente aceita. */
  startMin: number;
  /** Quantos minutos desse atendimento esbarram em algo ocupado. 0 = cabe sem liberar nada. */
  overlapMin: number;
  /** O que ocupa esse horário (em ordem de início). */
  blockers: BusyBlock[];
};

/** Soma dos minutos de [start, end) cobertos por pelo menos um bloco (sem contar duas vezes onde se sobrepõem). */
export function coveredMinutes(start: number, end: number, busy: readonly BusyBlock[]): number {
  const clipped = busy
    .map((b) => [Math.max(b.start, start), Math.min(b.end, end)] as const)
    .filter(([a, b]) => b > a)
    .sort((x, y) => x[0] - y[0]);
  let total = 0;
  let curStart = 0;
  let curEnd = -1;
  for (const [a, b] of clipped) {
    if (curEnd < 0 || a > curEnd) {
      if (curEnd >= 0) total += curEnd - curStart;
      curStart = a;
      curEnd = b;
    } else if (b > curEnd) {
      curEnd = b;
    }
  }
  if (curEnd >= 0) total += curEnd - curStart;
  return total;
}

/**
 * Procura, dentro da janela que o cliente aceita (horário preferido ± tolerância), o início que MENOS esbarra em
 * agendamentos/bloqueios — é o que diz "precisa liberar X minutos". Só considera inícios na grade da equipe (de 15 em
 * 15 a partir da abertura) e que caibam inteiros num trecho de trabalho (fora do expediente e do intervalo não dá
 * para "liberar"). Empate: o mais perto do horário pedido, depois o mais cedo. Null se nenhum início cabe no expediente.
 */
export function bestFitInWindow(p: {
  /** Trechos em que o barbeiro trabalha no dia (expediente sem o intervalo). */
  segments: readonly { start: number; end: number }[];
  busy: readonly BusyBlock[];
  preferredMin: number;
  toleranceMin: number;
  durationMin: number;
  /** Primeiro minuto que ainda dá tempo (hoje: agora). */
  earliestMin?: number;
  gridOriginMin: number;
  stepMin?: number;
}): WindowFit | null {
  const step = p.stepMin ?? 15;
  const lo = p.preferredMin - p.toleranceMin;
  const hi = p.preferredMin + p.toleranceMin;
  let best: WindowFit | null = null;
  let bestDistance = Infinity;

  const first = p.gridOriginMin + Math.ceil((lo - p.gridOriginMin) / step) * step;
  for (let s = first; s <= hi; s += step) {
    if (p.earliestMin !== undefined && s < p.earliestMin) continue;
    if (!p.segments.some((seg) => s >= seg.start && s + p.durationMin <= seg.end)) continue;
    const overlap = coveredMinutes(s, s + p.durationMin, p.busy);
    const distance = Math.abs(s - p.preferredMin);
    if (!best || overlap < best.overlapMin || (overlap === best.overlapMin && distance < bestDistance)) {
      best = {
        startMin: s,
        overlapMin: overlap,
        blockers: p.busy.filter((b) => b.end > s && b.start < s + p.durationMin).sort((a, b) => a.start - b.start),
      };
      bestDistance = distance;
    }
  }
  return best;
}

/**
 * Se o que ocupa o horário termina sozinho (atendimentos) e isso acontece ainda dentro do que o cliente aceita,
 * devolve a que horas (minutos desde 00:00) a vaga passa a existir. Bloqueios e marcas da agenda não "terminam
 * sozinhos" no sentido de a vaga abrir sem ninguém fazer nada: nesses casos, null.
 */
export function naturalFreeAt(fit: WindowFit, windowMaxStartMin: number): number | null {
  if (fit.blockers.length === 0 || fit.blockers.some((b) => b.kind === "block" || b.kind === "mark")) return null;
  const freeAt = Math.max(...fit.blockers.map((b) => b.end));
  return freeAt <= windowMaxStartMin ? freeAt : null;
}
