import { createHash, timingSafeEqual } from "node:crypto";

export type PayFastFields = Record<string, string>;

function encodePayFastValue(value: string) {
  return encodeURIComponent(value.trim())
    .replace(/[!'()*]/g, (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`)
    .replace(/%20/g, "+");
}

export function createPayFastSignature(fields: PayFastFields, passphrase?: string) {
  const pairs = Object.entries(fields)
    .filter(([key, value]) => key !== "signature" && value !== "")
    .map(([key, value]) => `${key}=${encodePayFastValue(value)}`);
  if (passphrase?.trim()) pairs.push(`passphrase=${encodePayFastValue(passphrase)}`);
  return createHash("md5").update(pairs.join("&")).digest("hex");
}

export function isValidPayFastSignature(fields: PayFastFields, passphrase?: string) {
  const supplied = fields.signature;
  if (!supplied || !/^[a-f\d]{32}$/i.test(supplied)) return false;
  const expected = createPayFastSignature(fields, passphrase);
  return timingSafeEqual(Buffer.from(supplied.toLowerCase()), Buffer.from(expected));
}
