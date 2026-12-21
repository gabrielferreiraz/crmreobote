// Rodar: npx tsx scripts/test-phone-line-transfer.ts
import assert from "node:assert/strict";
import { planLine } from "../lib/phone-devices/line-transfer";

const base = { id: "a", model: "Realme Note 50", imei1: null, imei2: null, line1: "67 9 8212-0286 Vivo", line2: null, status: "DISPONIVEL", holderMemberId: null, holderName: null } as const;
const N = "67982120286";
const kind = (d: object, model: string | null = null, imei: string | null = null) => planLine([{ ...base, ...d }], N, model, imei);

assert.equal(planLine([], N, null, null).kind, "NEW");
assert.equal(kind({ line1: "67 98888-0000" }).kind, "NEW");
assert.equal(kind({}).kind, "ASSIGN");
assert.equal(kind({ line1: "+55 (67) 8212-0286" }).kind, "ASSIGN"); // gravado sem o 9
assert.equal(kind({}, "realme note 50 ").kind, "ASSIGN");
assert.deepEqual(kind({}, "Realme Note 50", "123456789012345"), { kind: "ASSIGN", device: { ...base }, fillImei: true });
assert.equal(kind({ imei2: "123456789012345" }, "Outro nome", "123456789012345").kind, "ASSIGN");
assert.equal(kind({ imei1: "999999999999999" }, "Realme Note 50", "123456789012345").kind, "MOVE");
const move = kind({ line1: null, line2: "67 9 8212-0286 Claro" }, "Moto G");
assert.ok(move.kind === "MOVE" && move.field === "line2" && move.value === "67 9 8212-0286 Claro");
for (const d of [{ holderMemberId: "m" }, { holderName: "Fulano" }, { status: "PERDIDO" }, { status: "MANUTENCAO" }, { status: "PERDIDO", holderMemberId: "m" }]) {
  assert.equal(kind(d).kind, "BLOCKED");
}
// Aparelho antigo perdido + aparelho disponível com o mesmo número: usa o disponível.
const two = planLine([{ ...base, id: "perdido", status: "PERDIDO" }, { ...base, id: "livre" }], N, null, null);
assert.ok(two.kind === "ASSIGN" && two.device.id === "livre");
console.log("ok");
