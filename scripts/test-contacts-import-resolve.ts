/**
 * Importação de contatos — contato já existente ganha dado novo (cargo,
 * origem, tag…), mas nunca o nome; "liberado" (sem responsável / responsável
 * inativo) é decidido pela MESMA regra que a prévia e o commit compartilham
 * (contactUpdateEligible, ver lib/team-scope.ts) — aqui testado junto do
 * motor puro de resolução (lib/contacts/import-resolve.ts): o que diverge, e
 * quais tags a planilha traz que o contato ainda não tem.
 *
 *   node --experimental-transform-types --import ./scripts/alias-loader.mjs --test scripts/test-contacts-import-resolve.ts
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveImportPlan, customFieldColumnKey, type ExistingContactInput, type MemberInput } from "../lib/contacts/import-resolve.ts";
import type { CustomFieldDefinitionLike } from "../lib/custom-fields.ts";
import { contactUpdateEligible, type DealScope } from "../lib/team-scope.ts";

const members: MemberInput[] = [{ userId: "u1", name: "Fulano", email: "fulano@x.com" }];

function existing(overrides: Partial<ExistingContactInput> = {}): ExistingContactInput {
  return {
    id: "c1",
    name: "Ana Souza",
    phoneNormalized: null,
    whatsappNormalized: "67999999999",
    responsavelId: "u1",
    responsavelName: "Fulano",
    responsavelActive: true,
    jobTitle: "Médico",
    source: "Indicação",
    company: null,
    email: null,
    tags: ["vip"],
    zipCode: null,
    address: null,
    addressNumber: null,
    addressComplement: null,
    neighborhood: null,
    city: null,
    state: null,
    customFieldValues: null,
    ...overrides,
  };
}

function plan(csvRow: string, existingContacts: ExistingContactInput[]) {
  return resolveImportPlan({
    dataRows: [csvRow.split(";")],
    rawHeaderRow: "Nome;Cargo;Origem;WhatsApp;Tags".split(";"),
    existingContacts,
    members,
    jobTitleOptions: ["Médico", "Médico MS"],
    sourceOptions: ["Indicação", "Instagram"],
    includeWrites: true,
  });
}

test("linha duplicada: cargo/origem novos entram em divergentFields; nome nunca entra", () => {
  const p = plan("Ana Souza;Médico MS;Instagram;+5567999999999;", [existing()]);
  const row = p.rows[0];
  assert.equal(row.willImport, false);
  assert.ok(row.existingContact);
  const fields = row.existingContact!.divergentFields.map((f) => f.field);
  assert.deepEqual(fields.sort(), ["jobTitle", "source"]);
  assert.ok(!fields.includes("name" as never), "nome nunca é um campo atualizável");
  const update = p.writes!.contactUpdates.find((u) => u.id === "c1");
  assert.ok(update);
  assert.equal(update!.data.jobTitle, "Médico MS");
  assert.equal(update!.data.source, "Instagram");
});

test("tag nova da planilha vira tagsToAdd; tag que já existe (case-insensitive) não duplica", () => {
  const p = plan("Ana Souza;Médico;Indicação;+5567999999999;VIP, Quente", [existing({ tags: ["vip"] })]);
  const row = p.rows[0];
  // "VIP" já existe (case-insensitive) — só "Quente" é novidade.
  assert.deepEqual(row.existingContact!.tagsToAdd, ["Quente"]);
  const update = p.writes!.contactUpdates.find((u) => u.id === "c1");
  assert.ok(update, "só tag nova já é motivo pra entrar em contactUpdates, mesmo sem outro campo divergente");
  assert.deepEqual(update!.tagsToAdd, ["Quente"]);
  assert.deepEqual(update!.data, {}, "sem outro campo divergente, data fica vazio — só tagsToAdd muda");
});

test("nada novo (cargo/origem/tag iguais): contato não entra em contactUpdates", () => {
  const p = plan("Ana Souza;Médico;Indicação;+5567999999999;vip", [existing({ tags: ["VIP"] })]);
  const row = p.rows[0];
  assert.equal(row.existingContact!.divergentFields.length, 0);
  assert.equal(row.existingContact!.tagsToAdd.length, 0);
  assert.equal(p.writes!.contactUpdates.some((u) => u.id === "c1"), false);
});

test("célula vazia nunca apaga o que já está salvo", () => {
  const p = plan("Ana Souza;;;+5567999999999;", [existing()]);
  const row = p.rows[0];
  assert.equal(row.existingContact!.divergentFields.length, 0);
  assert.equal(row.existingContact!.tagsToAdd.length, 0);
});

// ─── Campos personalizados (coluna extra, não limitado a uma só) ──────────

const planoDef: CustomFieldDefinitionLike = { id: "cf1", label: "Plano", type: "TEXT", options: [], required: false };
const vipDef: CustomFieldDefinitionLike = { id: "cf2", label: "VIP?", type: "BOOLEAN", options: [], required: false };
const customFieldDefinitions = [planoDef, vipDef];

function planWithCustomFields(csvRow: string, existingContacts: ExistingContactInput[]) {
  return resolveImportPlan({
    dataRows: [csvRow.split(";")],
    rawHeaderRow: ["Nome", "Cargo", "Origem", "WhatsApp", "Tags", "Plano", "VIP?"],
    existingContacts,
    members,
    jobTitleOptions: ["Médico", "Médico MS"],
    sourceOptions: ["Indicação", "Instagram"],
    customFieldDefinitions,
    includeWrites: true,
  });
}

test("contato novo: duas colunas de campo personalizado (não limitado a uma) viram customFieldValues", () => {
  const p = planWithCustomFields("Carlos Lima;Médico;Indicação;+5567988888888;;Ouro;true", []);
  const row = p.rows[0];
  assert.equal(row.willImport, true);
  const created = p.writes!.newContacts.find((c) => c.name === "Carlos Lima");
  assert.ok(created);
  assert.deepEqual(created!.customFieldValues, { cf1: "Ouro", cf2: true });
});

test("contato existente: campo personalizado divergente aparece em customFieldChanges e no merge de contactUpdates", () => {
  const p = planWithCustomFields(
    "Ana Souza;Médico;Indicação;+5567999999999;;Ouro;true",
    [existing({ customFieldValues: { [planoDef.id]: "Prata" } })],
  );
  const row = p.rows[0];
  const changes = row.existingContact!.customFieldChanges;
  assert.equal(changes.length, 2);
  const plano = changes.find((c) => c.id === planoDef.id)!;
  assert.equal(plano.oldValue, "Prata");
  assert.equal(plano.newValue, "Ouro");
  assert.equal(plano.rawValue, "Ouro");
  const update = p.writes!.contactUpdates.find((u) => u.id === "c1");
  assert.ok(update);
  // merged = o que já tinha (plano antigo some, pois virou "Ouro") + o novo VIP.
  assert.deepEqual(update!.customFieldValues, { [planoDef.id]: "Ouro", [vipDef.id]: true });
});

test("contato existente: campo personalizado IGUAL ao que já estava não entra em customFieldChanges", () => {
  const p = planWithCustomFields(
    "Ana Souza;Médico;Indicação;+5567999999999;;Ouro;",
    [existing({ customFieldValues: { [planoDef.id]: "Ouro" } })],
  );
  const row = p.rows[0];
  assert.equal(row.existingContact!.customFieldChanges.length, 0);
});

test("customFieldColumnKey gera chave estável por id de definição", () => {
  assert.equal(customFieldColumnKey("cf1"), "custom:cf1");
});

// ─── contactUpdateEligible (mesma regra na prévia e no commit, ver
// GET /api/contacts/import/preview e POST /api/contacts/import) ───────────

const ALL: DealScope = { type: "all" };
const scopeOf = (...ownerIds: string[]): DealScope => ({ type: "owners", ownerIds });

test("Dono (scope 'all') sempre pode atualizar, seja quem for o responsável", () => {
  assert.equal(contactUpdateEligible(ALL, { responsavelId: "outro", responsavelActive: true }), true);
});

test("contato sem responsável está liberado pra qualquer um atualizar", () => {
  assert.equal(contactUpdateEligible(scopeOf("eu"), { responsavelId: null, responsavelActive: false }), true);
});

test("responsável que saiu da empresa (inativo) libera o contato mesmo fora do escopo", () => {
  assert.equal(contactUpdateEligible(scopeOf("eu"), { responsavelId: "saiu", responsavelActive: false }), true);
});

test("responsável ATIVO dentro do escopo de quem importa pode atualizar", () => {
  assert.equal(contactUpdateEligible(scopeOf("eu", "colega-da-equipe"), { responsavelId: "colega-da-equipe", responsavelActive: true }), true);
});

test("responsável ATIVO de outro consultor, fora do escopo, bloqueia — mesmo não sendo o próprio importador", () => {
  assert.equal(contactUpdateEligible(scopeOf("eu"), { responsavelId: "outro-consultor", responsavelActive: true }), false);
});
