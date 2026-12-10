/**
 * Cifra/decifra as senhas das contas dos membros (Gmail, Outlook etc.) antes de
 * gravar no banco. Não é hash: o RH precisa ler a senha de volta, então a cifra
 * é reversível (AES-256-GCM). A chave fica só em CREDENTIALS_ENCRYPTION_KEY
 * (32 bytes em base64), nunca no banco e nunca a mesma de outro segredo do app.
 * Gere uma com: node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
 *
 * Formato gravado: "v1:<iv>:<authTag>:<texto cifrado>" (tudo em base64). Quem lê o
 * banco (Prisma Studio, dump) vê só isso. Valor sem o prefixo é recusado — nunca
 * se devolve texto puro por engano.
 *
 * A senha de login do CRM não passa por aqui: ela continua só em User.password (bcrypt).
 */

import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const ALGORITHM = "aes-256-gcm";
const IV_LENGTH = 12;
const PREFIX = "v1:";

function getKey(): Buffer {
  const raw = process.env.CREDENTIALS_ENCRYPTION_KEY;
  if (!raw) throw new Error("CREDENTIALS_ENCRYPTION_KEY não configurado.");
  const key = Buffer.from(raw, "base64");
  if (key.length !== 32) throw new Error("CREDENTIALS_ENCRYPTION_KEY inválido — precisa decodificar (base64) para exatamente 32 bytes.");
  return key;
}

export function encryptCredential(plaintext: string): string {
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv(ALGORITHM, getKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return `${PREFIX}${iv.toString("base64")}:${cipher.getAuthTag().toString("base64")}:${ciphertext.toString("base64")}`;
}

export function decryptCredential(stored: string): string {
  if (!stored.startsWith(PREFIX)) throw new Error("Valor não está cifrado (prefixo v1: ausente).");
  const [ivB64, tagB64, dataB64] = stored.slice(PREFIX.length).split(":");
  if (!ivB64 || !tagB64 || !dataB64) throw new Error("Valor cifrado malformado.");
  const decipher = createDecipheriv(ALGORITHM, getKey(), Buffer.from(ivB64, "base64"));
  decipher.setAuthTag(Buffer.from(tagB64, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(dataB64, "base64")), decipher.final()]).toString("utf8");
}
