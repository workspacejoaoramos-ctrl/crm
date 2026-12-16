import { intlLocale, t, tMaybe } from "../i18n";

/** Labels for values that come from the API, in the back-office language. */
export const eventLabel = (type: string) => tMaybe(`events.${type}`) ?? type.replace(/^custom\./, "");
export const channelLabel = (ch: string) => tMaybe(`channels.${ch}`) ?? ch;
export const CHANNELS = ["email", "sms", "push", "popup", "inbox"] as const;
export const blockReasonLabel = (r: string) => tMaybe(`blockReasons.${r}`) ?? r;
export const messageStatusLabel = (s: string) => tMaybe(`messageStatus.${s}`) ?? s;
export const journeyStatusLabel = (s: string) => tMaybe(`journeyStatus.${s}`) ?? s;
export const rgLabel = (s: string) => tMaybe(`rg.${s}`) ?? s;
export const fieldLabel = (id: string) => tMaybe(`fields.${id}`) ?? id;
export const nodeLabel = (type: string) => tMaybe(`nodes.${type}.label`) ?? type;
export const nodeDescription = (type: string) => tMaybe(`nodes.${type}.description`) ?? "";
/** ISO weekday 1 (Monday) … 7 (Sunday). */
export const weekdayLabel = (d: number) => tMaybe(`weekdays.${d}`) ?? String(d);

// Money stays in MXN (the operation's currency); only the number format follows the language.
export const fmtMoney = (v: number | string) =>
  new Intl.NumberFormat(intlLocale(), { style: "currency", currency: "MXN", currencyDisplay: "narrowSymbol", maximumFractionDigits: 0 }).format(Number(v));
export const fmtNum = (v: number) => new Intl.NumberFormat(intlLocale()).format(v);
export const fmtDate = (v: string | null | undefined) =>
  v ? new Intl.DateTimeFormat(intlLocale(), { dateStyle: "medium", timeStyle: "short" }).format(new Date(v)) : "—";
export function fmtAgo(v: string | null | undefined): string {
  if (!v) return t("common.never");
  const relative = new Intl.RelativeTimeFormat(intlLocale(), { numeric: "auto" });
  const diff = (new Date(v).getTime() - Date.now()) / 1000;
  const abs = Math.abs(diff);
  if (abs < 3600) return relative.format(Math.round(diff / 60), "minute");
  if (abs < 86400) return relative.format(Math.round(diff / 3600), "hour");
  return relative.format(Math.round(diff / 86400), "day");
}

const TZ_REGION: Record<string, "center" | "southeast" | "pacificCenter" | "pacific" | "sonora" | "northwest"> = {
  "America/Mexico_City": "center",
  "America/Monterrey": "center",
  "America/Merida": "center",
  "America/Cancun": "southeast",
  "America/Chihuahua": "pacificCenter",
  "America/Mazatlan": "pacific",
  "America/Hermosillo": "sonora",
  "America/Tijuana": "northwest",
};
/** Mexican time-zone region in plain words (players care about local time, not IANA ids). */
export function tzLabel(tz: string | null | undefined): string | null {
  if (!tz) return null;
  const region = TZ_REGION[tz];
  return region ? t(`tz.${region}`) : tz.replace(/^.*\//, "").replaceAll("_", " ");
}
