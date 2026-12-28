/**
 * "Próximo passo" — agendar a próxima tarefa no mesmo gesto em que se registra
 * o que acabou de ser feito (ex.: "mandei WhatsApp" + "visita sexta 14h"), ou
 * logo depois de concluir uma tarefa (pedido do usuário, 12/2026).
 *
 * Funções PURAS (sem React, sem banco) — usadas pela tela e pelos testes:
 *
 *   node --experimental-strip-types --test scripts/test-next-step.ts
 *
 * Datas sempre no calendário de Campo Grande (America/Campo_Grande, UTC-4,
 * sem horário de verão) — mesmo fuso de lib/timezone.ts. Não importa de lá
 * para o arquivo continuar rodando sozinho no teste.
 */

export type NextStepType = "CALL" | "WHATSAPP" | "VISIT" | "VIDEO_CALL";

export const NEXT_STEP_TYPES: { type: NextStepType; label: string; noun: string }[] = [
  { type: "CALL", label: "Ligação", noun: "ligação" },
  { type: "WHATSAPP", label: "WhatsApp", noun: "WhatsApp" },
  { type: "VISIT", label: "Visita", noun: "visita" },
  { type: "VIDEO_CALL", label: "Videochamada", noun: "videochamada" },
];

export type NextStep = {
  type: NextStepType | null;
  /** "AAAA-MM-DD" */
  date: string;
  /** "HH:MM" ou "" */
  time: string;
  title: string;
  /** A pessoa mexeu no título — trocar o tipo não sobrescreve mais. */
  titleEdited: boolean;
  companionId: string;
  /** Só WhatsApp: mandar a mensagem sozinha no horário marcado. */
  autoMessageEnabled: boolean;
  autoMessage: string;
};

export const EMPTY_NEXT_STEP: NextStep = {
  type: null,
  date: "",
  time: "",
  title: "",
  titleEdited: false,
  companionId: "",
  autoMessageEnabled: false,
  autoMessage: "",
};

export const NEXT_STEP_STORAGE_KEY = "crm:proximo-passo:ultimo-tipo";

const TZ = "America/Campo_Grande";
const DAY_MS = 24 * 60 * 60 * 1000;
const WEEKDAY_LABELS = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];

export function isNextStepType(value: unknown): value is NextStepType {
  return NEXT_STEP_TYPES.some((t) => t.type === value);
}

/** Visita e videochamada têm hora marcada com o cliente — sem hora não serve. */
export function nextStepNeedsTime(type: NextStepType | null): boolean {
  return type === "VISIT" || type === "VIDEO_CALL";
}

export function nextStepAllowsCompanion(type: NextStepType | null): boolean {
  return type === "VISIT" || type === "VIDEO_CALL";
}

export function nextStepLabel(type: NextStepType): string {
  return NEXT_STEP_TYPES.find((t) => t.type === type)?.label ?? type;
}

export function defaultNextStepTitle(type: NextStepType, contactName: string): string {
  const name = contactName.trim();
  return name ? `${nextStepLabel(type)} – ${name}` : nextStepLabel(type);
}

/** Troca o tipo mantendo o que faz sentido (data, hora, título editado). */
export function withNextStepType(step: NextStep, type: NextStepType | null, contactName: string): NextStep {
  if (type === null) return { ...EMPTY_NEXT_STEP };
  return {
    ...step,
    type,
    title: step.titleEdited ? step.title : defaultNextStepTitle(type, contactName),
    companionId: nextStepAllowsCompanion(type) ? step.companionId : "",
    autoMessageEnabled: type === "WHATSAPP" ? step.autoMessageEnabled : false,
    autoMessage: type === "WHATSAPP" ? step.autoMessage : "",
  };
}

function campoGrandeParts(date: Date): { key: string; weekday: number; hhmm: string } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    weekday: "short",
  }).formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  const hour = get("hour") === "24" ? "00" : get("hour");
  const weekday = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(get("weekday"));
  return { key: `${get("year")}-${get("month")}-${get("day")}`, weekday, hhmm: `${hour}:${get("minute")}` };
}

export function todayKey(now: Date = new Date()): string {
  return campoGrandeParts(now).key;
}

/**
 * Atalhos de data: Hoje, Amanhã e os 2 próximos dias úteis depois de amanhã
 * (nome do dia da semana). Sábado/domingo só aparecem como "Hoje"/"Amanhã".
 */
export function quickNextStepDates(now: Date = new Date()): { label: string; date: string }[] {
  const options = [
    { label: "Hoje", date: campoGrandeParts(now).key },
    { label: "Amanhã", date: campoGrandeParts(new Date(now.getTime() + DAY_MS)).key },
  ];
  for (let offset = 2; options.length < 4 && offset < 10; offset += 1) {
    const parts = campoGrandeParts(new Date(now.getTime() + offset * DAY_MS));
    if (parts.weekday === 0 || parts.weekday === 6) continue;
    options.push({ label: WEEKDAY_LABELS[parts.weekday], date: parts.key });
  }
  return options;
}

/**
 * A mensagem automática do WhatsApp só existe para hoje em diante: com um dia
 * que já passou a opção nem aparece, e uma que tenha ficado ligada é ignorada.
 */
export function allowsAutoMessage(step: NextStep, now: Date = new Date()): boolean {
  return step.type === "WHATSAPP" && !!step.date && step.date >= campoGrandeParts(now).key;
}

/** Mensagem do que falta, ou null se está pronto (ou se não tem próximo passo). */
export function validateNextStep(step: NextStep, now: Date = new Date()): string | null {
  if (!step.type) return null;
  const noun = NEXT_STEP_TYPES.find((t) => t.type === step.type)?.noun ?? "tarefa";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(step.date)) return `Escolha o dia da ${noun}`;
  if (step.time && !/^\d{2}:\d{2}$/.test(step.time)) return "Horário inválido";
  if (nextStepNeedsTime(step.type) && !step.time) return `Escolha o horário da ${noun}`;
  // Data passada é aceita: é comum ligar ou mandar mensagem e só anotar depois.
  // Só a mensagem automática precisa de horário futuro (não dá para enviar no passado).
  if (step.autoMessageEnabled && allowsAutoMessage(step, now)) {
    if (!step.time) return "Escolha o horário para a mensagem sair sozinha";
    if (isPastNextStep(step, now)) return "Para a mensagem sair sozinha, escolha um horário futuro";
    if (!step.autoMessage.trim()) return "Escreva a mensagem que vai sair sozinha";
  }
  if (!step.title.trim()) return "Escreva um título para o próximo passo";
  return null;
}

/** O dia (ou a hora de hoje) já ficou para trás — registro feito depois do fato. */
export function isPastNextStep(step: NextStep, now: Date = new Date()): boolean {
  const today = campoGrandeParts(now);
  return step.date < today.key || (step.date === today.key && !!step.time && step.time < today.hhmm);
}

/** Mesmo formato que o resto da tela manda para POST /api/tasks (hora de Campo Grande). */
export function nextStepDueAt(step: NextStep): string {
  return `${step.date}T${step.time || "00:00"}`;
}

/**
 * Texto do botão: registrar só, agendar só, ou os dois.
 * hasRecord = a pessoa escreveu o que fez.
 */
export function nextStepSubmitLabel(type: NextStepType | null, hasRecord: boolean): string {
  if (!type) return "Registrar";
  const noun = NEXT_STEP_TYPES.find((t) => t.type === type)?.noun ?? "tarefa";
  return hasRecord ? `Registrar e agendar ${noun}` : `Agendar ${noun}`;
}

const MONTH_DAY = (date: string) => `${date.slice(8, 10)}/${date.slice(5, 7)}`;

/** "amanhã, 23/12, às 14:00" — o quando, em palavras. */
export function describeNextStepWhen(step: NextStep, now: Date = new Date()): string {
  if (!step.date) return "";
  const today = campoGrandeParts(now).key;
  const days = Math.round((Date.parse(step.date) - Date.parse(today)) / DAY_MS);
  let day: string;
  if (days === 0) day = `hoje, ${MONTH_DAY(step.date)}`;
  else if (days === 1) day = `amanhã, ${MONTH_DAY(step.date)}`;
  else if (days > 1 && days < 7) {
    const weekday = new Date(`${step.date}T12:00:00Z`).getUTCDay();
    day = `${WEEKDAY_LABELS[weekday].toLowerCase()}, ${MONTH_DAY(step.date)}`;
  } else day = `${MONTH_DAY(step.date)}/${step.date.slice(0, 4)}`;
  return step.time ? `${day}, às ${step.time}` : `${day} (sem horário)`;
}

/** "Visita amanhã, 23/12, às 14:00" ou o que falta preencher. */
export function describeNextStep(step: NextStep, now: Date = new Date()): { ready: boolean; text: string } {
  if (!step.type) return { ready: true, text: "" };
  const problem = validateNextStep(step, now);
  if (problem) return { ready: false, text: problem };
  const auto = step.autoMessageEnabled && allowsAutoMessage(step, now) ? " — mensagem sai sozinha" : "";
  return { ready: true, text: `${nextStepLabel(step.type)} ${describeNextStepWhen(step, now)}${auto}` };
}

/** Último tipo usado primeiro; o resto na ordem padrão. */
export function orderedNextStepTypes(lastUsed: unknown): typeof NEXT_STEP_TYPES {
  if (!isNextStepType(lastUsed)) return NEXT_STEP_TYPES;
  const first = NEXT_STEP_TYPES.find((t) => t.type === lastUsed)!;
  return [first, ...NEXT_STEP_TYPES.filter((t) => t.type !== lastUsed)];
}

/** Corpo de POST /api/tasks. O responsável é sempre o do negócio. */
export function nextStepTaskPayload(
  step: NextStep,
  deal: { id: string; contactId: string; ownerId: string },
): Record<string, string> {
  if (!step.type) throw new Error("Próximo passo sem tipo");
  return {
    title: step.title.trim(),
    type: step.type,
    dueAt: nextStepDueAt(step),
    dealId: deal.id,
    contactId: deal.contactId,
    ownerId: deal.ownerId,
    ...(nextStepAllowsCompanion(step.type) && step.companionId ? { companionId: step.companionId } : {}),
  };
}

/**
 * Depois de concluir uma tarefa: só pergunta "E agora?" quando o negócio está
 * em andamento e ficaria SEM nenhuma tarefa pendente — com outra tarefa já
 * marcada, a pergunta só atrapalharia.
 */
export function shouldAskNextStepAfterCompletion(
  dealStatus: string,
  tasks: { id: string; completedAt: unknown }[],
  completedTaskId: string,
): boolean {
  if (dealStatus !== "OPEN") return false;
  return !tasks.some((t) => t.id !== completedTaskId && !t.completedAt);
}
