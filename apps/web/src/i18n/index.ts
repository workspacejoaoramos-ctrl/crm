import { es } from "./es";
import { pt } from "./pt";
import { en } from "./en";

/**
 * Back-office language (the analyst's). Content sent to players stays in es-MX whatever this is.
 * The language lives at module level so plain helpers (labels, summaries) can translate too;
 * the app remounts when it changes (see main.tsx).
 */
export type Locale = "pt" | "en" | "es";
export const LOCALES: { id: Locale; label: string; intl: string }[] = [
  { id: "pt", label: "Português", intl: "pt-BR" },
  { id: "en", label: "English", intl: "en-US" },
  { id: "es", label: "Español", intl: "es-MX" },
];

type Widen<T> = { [K in keyof T]: T[K] extends string ? string : Widen<T[K]> };
export type Dict = Widen<typeof es>;

type Leaves<T, P extends string = ""> = {
  [K in keyof T & string]: T[K] extends string ? `${P}${K}` : Leaves<T[K], `${P}${K}.`>;
}[keyof T & string];
export type Key = Leaves<typeof es>;

const DICTS: Record<Locale, Dict> = { es, pt, en };
const STORAGE = "crm.locale";

function detect(): Locale {
  const saved = localStorage.getItem(STORAGE);
  if (saved === "pt" || saved === "en" || saved === "es") return saved;
  const nav = navigator.language.toLowerCase();
  return nav.startsWith("pt") ? "pt" : nav.startsWith("es") ? "es" : "en";
}

let current: Locale = detect();
document.documentElement.lang = intlLocale();

export const getLocale = () => current;
export function intlLocale(): string {
  return LOCALES.find((l) => l.id === current)!.intl;
}
export function setLocale(l: Locale) {
  current = l;
  localStorage.setItem(STORAGE, l);
  document.documentElement.lang = intlLocale();
  window.dispatchEvent(new Event(LOCALE_EVENT));
}
export const LOCALE_EVENT = "crm:locale";

function lookup(dict: Dict, key: string): string | undefined {
  let v: unknown = dict;
  for (const part of key.split(".")) v = (v as Record<string, unknown> | undefined)?.[part];
  return typeof v === "string" ? v : undefined;
}

/** Translate a key, filling {placeholders}. Falls back to Spanish, then to the key itself. */
export function t(key: Key, params: Record<string, string | number> = {}): string {
  const s = lookup(DICTS[current], key) ?? lookup(es as Dict, key) ?? key;
  return s.replace(/\{(\w+)\}/g, (_, k: string) => String(params[k] ?? ""));
}

/** Translate a dynamic key (API values such as event types). Returns undefined when missing. */
export function tMaybe(key: string, params: Record<string, string | number> = {}): string | undefined {
  const s = lookup(DICTS[current], key) ?? lookup(es as Dict, key);
  return s?.replace(/\{(\w+)\}/g, (_, k: string) => String(params[k] ?? ""));
}

/** "1 error" / "3 errors": dictionaries hold `one` and `other` forms under the key. */
export function tCount(key: string, n: number): string {
  return tMaybe(`${key}.${n === 1 ? "one" : "other"}`, { n: n.toLocaleString(intlLocale()) }) ?? String(n);
}
