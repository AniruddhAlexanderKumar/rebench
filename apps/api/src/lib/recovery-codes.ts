import { randomBytes } from "node:crypto";
import { hashToken } from "./tokens.js";

/** Codes have 128 bits of entropy; formatting is for paper readability only. */
export function generateRecoveryCodes(count = 10): string[] {
  return Array.from({ length: count }, () => {
    const raw = randomBytes(16).toString("hex").toUpperCase();
    return `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}-${raw.slice(12, 16)}-${raw.slice(16)}`;
  });
}
export function recoveryCodeHash(code: string): string {
  return hashToken(code.replace(/-/g, "").trim().toUpperCase());
}
