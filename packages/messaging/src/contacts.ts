import { createHash } from "node:crypto";

/**
 * Normalizes Mexican and international numbers to E.164. Handles the legacy "+521" mobile
 * prefix (dropped in 2019) and 10-digit national numbers, the format the REPEP publishes.
 */
export function normalizePhone(raw: string): string | null {
  let digits = raw.replace(/[^\d+]/g, "");
  if (digits.startsWith("00")) digits = `+${digits.slice(2)}`;
  if (/^\d{10}$/.test(digits)) digits = `+52${digits}`;
  if (/^52\d{10}$/.test(digits)) digits = `+${digits}`;
  if (/^\+521\d{10}$/.test(digits)) digits = `+52${digits.slice(4)}`;
  return /^\+[1-9]\d{6,14}$/.test(digits) ? digits : null;
}

export function normalizeEmail(raw: string): string | null {
  const v = raw.trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? v : null;
}

/** Suppression lists store hashes, never the raw contact. */
export function contactHash(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}
