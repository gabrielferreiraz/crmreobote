/**
 * Casos de uso do "Próximo passo" (lib/deals/next-step.ts) — funções puras:
 *
 *   node --experimental-strip-types --test scripts/test-next-step.ts
 *
 * "Agora" é sempre fixo nos testes, em UTC; Campo Grande = UTC-4.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  EMPTY_NEXT_STEP,
  defaultNextStepTitle,
  nextStepDueAt,
  nextStepSubmitLabel,
  nextStepTaskPayload,
  orderedNextStepTypes,
  quickNextStepDates,
  shouldAskNextStepAfterCompletion,
  describeNextStep,
  describeNextStepWhen,
  todayKey,
  validateNextStep,
  withNextStepType,
  type NextStep,
} from "../lib/deals/next-step.ts";
import { describeTaskDue, sortPendingTasks } from "../lib/deals/task-due.ts";

// Terça, 22/12/2026, 10:30 em Campo Grande (14:30 UTC)
const TUE_1030 = new Date("2026-12-22T14:30:00Z");
const deal = { id: "deal1", contactId: "c1", ownerId: "owner1" };

function step(partial: Partial<NextStep>): NextStep {
  return { ...EMPTY_NEXT_STEP, ...partial };
}

test("UC1 — WhatsApp feito + visita sexta 14h: payload certo, no nome do responsável", () => {
  let s = withNextStepType(EMPTY_NEXT_STEP, "VISIT", "Maria Silva");
  assert.equal(s.title, "Visita – Maria Silva");
  s = { ...s, date: "2026-12-25", time: "14:00" };
  assert.equal(validateNextStep(s, TUE_1030), null);
  assert.deepEqual(nextStepTaskPayload(s, deal), {
    title: "Visita – Maria Silva",
    type: "VISIT",
    dueAt: "2026-12-25T14:00",
    dealId: "deal1",
    contactId: "c1",
    ownerId: "owner1",
  });
  assert.equal(nextStepSubmitLabel("VISIT", true), "Registrar e agendar visita");
  assert.equal(nextStepSubmitLabel("VISIT", false), "Agendar visita", "sem registro: só agenda");
});

test("UC2 — sem próximo passo ('Nenhum'): nada a validar, botão igual ao de hoje", () => {
  assert.equal(validateNextStep(EMPTY_NEXT_STEP, TUE_1030), null);
  assert.equal(nextStepSubmitLabel(null, true), "Registrar");
  assert.throws(() => nextStepTaskPayload(EMPTY_NEXT_STEP, deal));
});

test("UC3 — visita/videochamada exigem dia E horário", () => {
  assert.equal(validateNextStep(step({ type: "VISIT", title: "Visita" }), TUE_1030), "Escolha o dia da visita");
  assert.equal(
    validateNextStep(step({ type: "VISIT", title: "Visita", date: "2026-12-23" }), TUE_1030),
    "Escolha o horário da visita",
  );
  assert.equal(
    validateNextStep(step({ type: "VIDEO_CALL", title: "V", date: "2026-12-23" }), TUE_1030),
    "Escolha o horário da videochamada",
  );
});

test("UC4 — ligação/WhatsApp sem horário vale (fica para o dia, 00:00 como o resto da tela)", () => {
  const s = step({ type: "CALL", title: "Ligação – Ana", date: "2026-12-23" });
  assert.equal(validateNextStep(s, TUE_1030), null);
  assert.equal(nextStepDueAt(s), "2026-12-23T00:00");
  assert.equal(validateNextStep({ ...s, type: "WHATSAPP" }, TUE_1030), null);
});

test("UC5 — passado é aceito (anotar depois); só a mensagem automática exige horário futuro", () => {
  assert.equal(validateNextStep(step({ type: "CALL", title: "x", date: "2026-12-21" }), TUE_1030), null);
  assert.equal(validateNextStep(step({ type: "VISIT", title: "x", date: "2026-12-22", time: "09:00" }), TUE_1030), null);
  assert.equal(
    validateNextStep(
      step({ type: "WHATSAPP", title: "x", date: "2026-12-22", time: "09:00", autoMessageEnabled: true, autoMessage: "oi" }),
      TUE_1030,
    ),
    "Para a mensagem sair sozinha, escolha um horário futuro",
  );
  // Dia que já passou: a opção nem aparece, e uma que ficou ligada é ignorada.
  const old = step({ type: "WHATSAPP", title: "x", date: "2026-12-21", time: "09:00", autoMessageEnabled: true, autoMessage: "oi" });
  assert.equal(validateNextStep(old, TUE_1030), null);
  assert.doesNotMatch(describeNextStep(old, TUE_1030).text, /sai sozinha/);
  assert.equal(validateNextStep(step({ type: "VISIT", title: "x", date: "2026-12-22", time: "16:00" }), TUE_1030), null);
  assert.equal(validateNextStep(step({ type: "CALL", title: "x", date: "2026-12-22" }), TUE_1030), null);
});

test("UC6 — título apagado é recusado (só espaços também)", () => {
  assert.equal(
    validateNextStep(step({ type: "CALL", title: "   ", date: "2026-12-23" }), TUE_1030),
    "Escreva um título para o próximo passo",
  );
});

test("UC7 — trocar de tipo atualiza o título pronto, mas não o que a pessoa escreveu", () => {
  let s = withNextStepType(EMPTY_NEXT_STEP, "CALL", "Ana");
  s = { ...s, date: "2026-12-23", time: "10:00" };
  s = withNextStepType(s, "VISIT", "Ana");
  assert.equal(s.title, "Visita – Ana");
  assert.equal(s.date, "2026-12-23", "dia escolhido continua");
  assert.equal(s.time, "10:00");
  s = { ...s, title: "Levar simulação impressa", titleEdited: true };
  s = withNextStepType(s, "VIDEO_CALL", "Ana");
  assert.equal(s.title, "Levar simulação impressa");
});

test("UC8 — acompanhante só vai em visita/videochamada; trocar para ligação descarta", () => {
  let s = withNextStepType(EMPTY_NEXT_STEP, "VISIT", "Ana");
  s = { ...s, date: "2026-12-23", time: "10:00", companionId: "sup1" };
  assert.equal(nextStepTaskPayload(s, deal).companionId, "sup1");
  s = withNextStepType(s, "CALL", "Ana");
  assert.equal(s.companionId, "");
  assert.equal("companionId" in nextStepTaskPayload(s, deal), false);
  // Mesmo se sobrar no estado por algum motivo, ligação nunca manda acompanhante
  assert.equal("companionId" in nextStepTaskPayload({ ...s, companionId: "sup1" }, deal), false);
});

test("UC9 — 'Nenhum' depois de preencher limpa tudo", () => {
  const s = withNextStepType({ ...EMPTY_NEXT_STEP, type: "VISIT", date: "2026-12-23", time: "10:00", title: "x", titleEdited: true }, null, "Ana");
  assert.deepEqual(s, EMPTY_NEXT_STEP);
});

test("UC10 — atalhos de dia: Hoje, Amanhã e os 2 próximos dias úteis", () => {
  assert.deepEqual(quickNextStepDates(TUE_1030), [
    { label: "Hoje", date: "2026-12-22" },
    { label: "Amanhã", date: "2026-12-23" },
    { label: "Quinta", date: "2026-12-24" },
    { label: "Sexta", date: "2026-12-25" },
  ]);
  // Sexta 18:00 → pula sábado/domingo nos dias da semana
  const fri = new Date("2026-12-25T22:00:00Z");
  assert.deepEqual(quickNextStepDates(fri), [
    { label: "Hoje", date: "2026-12-25" },
    { label: "Amanhã", date: "2026-12-26" },
    { label: "Segunda", date: "2026-12-28" },
    { label: "Terça", date: "2026-12-29" },
  ]);
});

test("UC11 — fuso: 22h em Campo Grande ainda é 'hoje' (02h UTC do dia seguinte)", () => {
  const late = new Date("2026-12-23T02:00:00Z"); // 22/12 22:00 em Campo Grande
  assert.equal(todayKey(late), "2026-12-22");
  assert.equal(quickNextStepDates(late)[0].date, "2026-12-22");
  assert.equal(validateNextStep(step({ type: "CALL", title: "x", date: "2026-12-22" }), late), null);
  assert.equal(
    validateNextStep(step({ type: "VISIT", title: "x", date: "2026-12-22", time: "21:00" }), late),
    null,
  );
});

test("UC12 — virada do ano nos atalhos", () => {
  const dec31 = new Date("2026-12-31T15:00:00Z"); // quinta
  const dates = quickNextStepDates(dec31).map((d) => d.date);
  assert.deepEqual(dates, ["2026-12-31", "2027-01-01", "2027-01-04", "2027-01-05"]);
});

test("UC13 — último tipo usado aparece primeiro; valor estranho no navegador é ignorado", () => {
  assert.deepEqual(orderedNextStepTypes("VISIT").map((t) => t.type), ["VISIT", "CALL", "WHATSAPP", "VIDEO_CALL"]);
  assert.deepEqual(orderedNextStepTypes(null).map((t) => t.type), ["CALL", "WHATSAPP", "VISIT", "VIDEO_CALL"]);
  assert.deepEqual(orderedNextStepTypes("<script>").map((t) => t.type), ["CALL", "WHATSAPP", "VISIT", "VIDEO_CALL"]);
});

test("UC14 — 'E agora?' só quando o negócio aberto fica sem nenhuma tarefa pendente", () => {
  const tasks = [
    { id: "t1", completedAt: null },
    { id: "t2", completedAt: new Date() },
  ];
  assert.equal(shouldAskNextStepAfterCompletion("OPEN", tasks, "t1"), true, "concluiu a única pendente");
  assert.equal(
    shouldAskNextStepAfterCompletion("OPEN", [...tasks, { id: "t3", completedAt: null }], "t1"),
    false,
    "ainda sobra outra pendente",
  );
  assert.equal(shouldAskNextStepAfterCompletion("WON", tasks, "t1"), false, "negócio ganho não pergunta");
  assert.equal(shouldAskNextStepAfterCompletion("LOST", tasks, "t1"), false, "negócio perdido não pergunta");
});

test("UC15 — formato inválido de data/hora não passa (ex.: campo meio digitado)", () => {
  assert.equal(validateNextStep(step({ type: "CALL", title: "x", date: "23/12/2026" }), TUE_1030), "Escolha o dia da ligação");
  assert.equal(validateNextStep(step({ type: "CALL", title: "x", date: "2026-12-23", time: "9h" }), TUE_1030), "Horário inválido");
});

test("UC16 — título sem nome do cliente e com espaços nas pontas", () => {
  assert.equal(defaultNextStepTitle("CALL", "  "), "Ligação");
  const s = step({ type: "CALL", title: "  Ligar de novo  ", date: "2026-12-23" });
  assert.equal(nextStepTaskPayload(s, deal).title, "Ligar de novo");
});

test("UC17 — resumo em palavras do que vai ser agendado", () => {
  const visit = withNextStepType(EMPTY_NEXT_STEP, "VISIT", "Ana");
  assert.deepEqual(describeNextStep({ ...visit, date: "2026-12-23", time: "14:00" }, TUE_1030), {
    ready: true,
    text: "Visita amanhã, 23/12, às 14:00",
  });
  assert.deepEqual(describeNextStep({ ...visit, date: "2026-12-23" }, TUE_1030), {
    ready: false,
    text: "Escolha o horário da visita",
  });
  assert.equal(describeNextStepWhen({ ...visit, date: "2026-12-22", time: "16:00" }, TUE_1030), "hoje, 22/12, às 16:00");
  assert.equal(describeNextStepWhen({ ...visit, date: "2026-12-25", time: "" }, TUE_1030), "sexta, 25/12 (sem horário)");
  assert.equal(describeNextStepWhen({ ...visit, date: "2027-02-10", time: "09:00" }, TUE_1030), "10/02/2027, às 09:00");
  assert.deepEqual(describeNextStep(EMPTY_NEXT_STEP, TUE_1030), { ready: true, text: "" });
});

test("UC18 — WhatsApp com mensagem automática exige horário e texto", () => {
  const wa = { ...withNextStepType(EMPTY_NEXT_STEP, "WHATSAPP", "Ana"), date: "2026-12-23", autoMessageEnabled: true };
  assert.equal(validateNextStep(wa, TUE_1030), "Escolha o horário para a mensagem sair sozinha");
  assert.equal(validateNextStep({ ...wa, time: "09:00" }, TUE_1030), "Escreva a mensagem que vai sair sozinha");
  const ok = { ...wa, time: "09:00", autoMessage: "Bom dia, {nome}!" };
  assert.equal(validateNextStep(ok, TUE_1030), null);
  assert.equal(describeNextStep(ok, TUE_1030).text, "WhatsApp amanhã, 23/12, às 09:00 — mensagem sai sozinha");
  // Trocar para Ligação descarta a mensagem automática
  const call = withNextStepType(ok, "CALL", "Ana");
  assert.equal(call.autoMessageEnabled, false);
  assert.equal(call.autoMessage, "");
});

test("UC19 — tarefas pendentes: quando em palavras e urgência", () => {
  // agora = terça 22/12/2026 10:30 em Campo Grande; horários de tarefa em UTC (+4h)
  assert.deepEqual(describeTaskDue(null, TUE_1030), { tone: "none", label: "Sem prazo" });
  assert.deepEqual(describeTaskDue("2026-12-22T18:00:00Z", TUE_1030), { tone: "today", label: "Hoje às 14:00" });
  assert.deepEqual(describeTaskDue("2026-12-22T13:00:00Z", TUE_1030), { tone: "overdue", label: "Atrasada · hoje às 09:00" });
  assert.deepEqual(describeTaskDue("2026-12-23T13:00:00Z", TUE_1030), { tone: "tomorrow", label: "Amanhã às 09:00" });
  assert.deepEqual(describeTaskDue("2026-12-21T13:00:00Z", TUE_1030), { tone: "overdue", label: "Atrasada · ontem às 09:00" });
  assert.deepEqual(describeTaskDue("2026-12-24T13:00:00Z", TUE_1030), { tone: "upcoming", label: "Qui, 24/12 às 09:00" });
  assert.deepEqual(describeTaskDue("2026-12-15T13:00:00Z", TUE_1030), { tone: "overdue", label: "Atrasada · 15/12 às 09:00" });
  assert.deepEqual(describeTaskDue("2027-01-20T13:00:00Z", TUE_1030), { tone: "upcoming", label: "20/01/2027 às 09:00" });
});

test("UC20 — tarefa sem horário (00:00) vale o dia todo: não atrasa no próprio dia", () => {
  // 00:00 de 22/12 em Campo Grande = 04:00 UTC
  assert.deepEqual(describeTaskDue("2026-12-22T04:00:00Z", TUE_1030), { tone: "today", label: "Hoje" });
  assert.deepEqual(describeTaskDue("2026-12-21T04:00:00Z", TUE_1030), { tone: "overdue", label: "Atrasada · ontem" });
  assert.deepEqual(describeTaskDue("2026-12-23T04:00:00Z", TUE_1030), { tone: "tomorrow", label: "Amanhã" });
});

test("UC21 — ordem: atrasadas e mais próximas primeiro, sem prazo por último", () => {
  const sorted = sortPendingTasks([
    { id: "sem", dueAt: null },
    { id: "sexta", dueAt: "2026-12-25T13:00:00Z" },
    { id: "ontem", dueAt: "2026-12-21T13:00:00Z" },
    { id: "hoje", dueAt: "2026-12-22T18:00:00Z" },
  ]);
  assert.deepEqual(sorted.map((t) => t.id), ["ontem", "hoje", "sexta", "sem"]);
});
