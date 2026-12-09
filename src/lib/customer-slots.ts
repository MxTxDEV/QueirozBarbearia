/**
 * Grade de horários que o CLIENTE vê ao agendar pelo link — parte PURA (sem banco), testável.
 *
 * O painel da barbearia continua oferecendo todos os horários de 15 em 15 minutos. Já o cliente vê só
 * uma sequência: "a cada N minutos" (padrão 45), contada a partir de uma hora de início escolhida pela
 * barbearia — ou, se não escolheu, a partir do início do expediente de cada barbeiro naquele dia.
 * Se o barbeiro tem intervalo (almoço) no dia, a contagem RECOMEÇA quando o intervalo termina: o primeiro
 * horário da tarde é a hora em que ele volta, e daí segue de N em N minutos.
 */

export const CUSTOMER_SLOT_STEP_DEFAULT = 45;
export const CUSTOMER_SLOT_STEP_MIN = 5;
export const CUSTOMER_SLOT_STEP_MAX = 240;

export type CustomerSlotConfig = {
  /** Intervalo entre um horário e o próximo, em minutos. */
  stepMin: number;
  /** "HH:MM" em que a contagem começa; null = no início do expediente de cada barbeiro. */
  startHHMM: string | null;
};

export const DEFAULT_CUSTOMER_SLOTS: CustomerSlotConfig = { stepMin: CUSTOMER_SLOT_STEP_DEFAULT, startHHMM: null };

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
export const isValidHHMM = (value: string) => HHMM.test(value);
export const hhmmToMin = (value: string) => {
  const [h, m] = value.split(":").map(Number);
  return h * 60 + m;
};
export const minToHHMM = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

/** Lê o que está salvo; valor ausente ou inválido volta ao padrão (45 min, início do expediente). */
export function normalizeCustomerSlotConfig(step: unknown, start: unknown): CustomerSlotConfig {
  const n = typeof step === "number" ? step : typeof step === "string" && step.trim() !== "" ? Number(step) : NaN;
  const stepMin = Number.isInteger(n) && n >= CUSTOMER_SLOT_STEP_MIN && n <= CUSTOMER_SLOT_STEP_MAX ? n : CUSTOMER_SLOT_STEP_DEFAULT;
  const startHHMM = typeof start === "string" && isValidHHMM(start.trim()) ? start.trim() : null;
  return { stepMin, startHHMM };
}

/** Minuto (desde 00:00) em que a contagem começa naquele dia. */
export function gridOriginMinutes(config: CustomerSlotConfig, dayStartMin: number): number {
  return config.startHHMM ? hhmmToMin(config.startHHMM) : dayStartMin;
}

/**
 * Primeiro horário da grade que cabe no expediente do dia. Se a contagem começa DEPOIS da abertura, nada
 * antes dela é oferecido ao cliente; se começa ANTES (ou na própria abertura), segue a mesma sequência
 * até o primeiro ponto que cai dentro do expediente.
 */
export function firstGridMinute(config: CustomerSlotConfig, dayStartMin: number): number {
  const origin = gridOriginMinutes(config, dayStartMin);
  if (origin >= dayStartMin) return origin;
  return origin + Math.ceil((dayStartMin - origin) / config.stepMin) * config.stepMin;
}

/** Intervalo (almoço) do barbeiro naquele dia, em minutos desde 00:00. */
export type DayBreakMin = { startMin: number; endMin: number };

/**
 * O intervalo só reinicia a contagem se terminar DEPOIS do primeiro horário da grade. Se a barbearia escolheu
 * uma hora de início depois do intervalo ("nada antes das 14:00"), essa escolha continua valendo.
 */
function restartsAfterBreak(config: CustomerSlotConfig, dayStartMin: number, dayBreak: DayBreakMin | null | undefined): dayBreak is DayBreakMin {
  return !!dayBreak && dayBreak.endMin > firstGridMinute(config, dayStartMin);
}

/**
 * Esse horário de início está na grade do cliente? (usado também para barrar pedido fora da grade no servidor)
 * Com intervalo no dia: antes dele vale a grade do expediente; depois dele, a grade recomeça na hora em que ele termina.
 */
export function isOnCustomerGrid(startMin: number, dayStartMin: number, config: CustomerSlotConfig, dayBreak?: DayBreakMin | null): boolean {
  const onMainGrid = (() => {
    const origin = gridOriginMinutes(config, dayStartMin);
    return startMin >= origin && (startMin - origin) % config.stepMin === 0;
  })();
  if (!restartsAfterBreak(config, dayStartMin, dayBreak)) return onMainGrid;
  if (startMin < dayBreak.startMin) return onMainGrid;
  return startMin >= dayBreak.endMin && (startMin - dayBreak.endMin) % config.stepMin === 0;
}

/**
 * Todos os horários de início que o cliente pode ver num dia, em minutos desde 00:00 (crescente).
 * Ainda falta o filtro de cada horário (duração do serviço, agendamentos, bloqueios): isso é com `getAvailableSlots`.
 */
export function customerGridMinutes(config: CustomerSlotConfig, dayStartMin: number, dayEndMin: number, dayBreak?: DayBreakMin | null): number[] {
  const out: number[] = [];
  const restart = restartsAfterBreak(config, dayStartMin, dayBreak);
  const beforeLimit = restart ? dayBreak.startMin : dayEndMin;
  for (let minute = firstGridMinute(config, dayStartMin); minute < beforeLimit; minute += config.stepMin) out.push(minute);
  if (restart) for (let minute = dayBreak.endMin; minute < dayEndMin; minute += config.stepMin) out.push(minute);
  return out;
}

/** Primeiros horários da grade, para a prévia na tela de configuração. */
export function customerSlotExamples(config: CustomerSlotConfig, fallbackDayStart = "08:00", count = 6): string[] {
  const dayStartMin = hhmmToMin(fallbackDayStart);
  const out: string[] = [];
  for (let minute = firstGridMinute(config, dayStartMin); out.length < count && minute < 24 * 60; minute += config.stepMin) out.push(minToHHMM(minute));
  return out;
}
