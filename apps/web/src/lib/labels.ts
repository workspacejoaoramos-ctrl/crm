/** Spanish (es-MX) labels for values that come from the API. */

export const EVENT_LABELS: Record<string, string> = {
  player_registered: "Registro",
  player_updated: "Actualización de perfil",
  login: "Inicio de sesión",
  deposit: "Depósito",
  withdrawal: "Retiro",
  casino_bet: "Apuesta de casino",
  casino_win: "Ganancia de casino",
  sports_bet: "Apuesta deportiva",
  sports_settlement: "Liquidación deportiva",
  consent_changed: "Cambio de consentimiento",
  responsible_gaming: "Juego responsable",
};
export const eventLabel = (t: string) => EVENT_LABELS[t] ?? t.replace(/^custom\./, "");

export const CHANNEL_LABELS: Record<string, string> = { email: "Email", sms: "SMS", push: "Push", popup: "Popup", inbox: "Buzón" };

export const BLOCK_REASONS: Record<string, string> = {
  channel_paused: "Canal pausado",
  channel_not_supported: "Canal sin proveedor",
  player_not_found: "Jugador inexistente",
  responsible_gaming: "Juego responsable",
  no_consent: "Sin consentimiento",
  suppressed: "REPEP o baja",
  missing_contact: "Sin contacto",
  contact_undeliverable: "Contacto inválido",
  missing_permit: "Marca sin permiso SEGOB",
  frequency_cap: "Límite por jugador",
  min_interval: "Intervalo mínimo",
  global_cap: "Límite diario de la marca",
};

export const MESSAGE_STATUS: Record<string, string> = {
  pending: "En cola",
  processing: "Procesando",
  deferred: "Programado",
  blocked: "Bloqueado",
  sending: "Enviando",
  sent: "Enviado",
  failed: "Falló",
  unknown: "Sin confirmar",
};

export const JOURNEY_STATUS: Record<string, string> = { draft: "Borrador", active: "Activa", paused: "Pausada", archived: "Archivada" };

export const RG_LABELS: Record<string, string> = { none: "Sin restricción", self_exclusion: "Autoexclusión", cooling_off: "Pausa temporal" };

export const WEEKDAYS = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"];

const money = new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN", maximumFractionDigits: 0 });
const num = new Intl.NumberFormat("es-MX");
const date = new Intl.DateTimeFormat("es-MX", { dateStyle: "medium", timeStyle: "short" });
const relative = new Intl.RelativeTimeFormat("es-MX", { numeric: "auto" });

export const fmtMoney = (v: number | string) => money.format(Number(v));
export const fmtNum = (v: number) => num.format(v);
export const fmtDate = (v: string | null | undefined) => (v ? date.format(new Date(v)) : "—");
export function fmtAgo(v: string | null | undefined): string {
  if (!v) return "nunca";
  const diff = (new Date(v).getTime() - Date.now()) / 1000;
  const abs = Math.abs(diff);
  if (abs < 3600) return relative.format(Math.round(diff / 60), "minute");
  if (abs < 86400) return relative.format(Math.round(diff / 3600), "hour");
  return relative.format(Math.round(diff / 86400), "day");
}

const TZ_LABELS: Record<string, string> = {
  "America/Mexico_City": "Centro",
  "America/Monterrey": "Centro",
  "America/Merida": "Centro",
  "America/Cancun": "Sureste",
  "America/Chihuahua": "Pacífico-Centro",
  "America/Mazatlan": "Pacífico",
  "America/Hermosillo": "Sonora",
  "America/Tijuana": "Noroeste",
};
/** Mexican time-zone region in plain words (players care about local time, not IANA ids). */
export const tzLabel = (tz: string | null | undefined) => (tz ? (TZ_LABELS[tz] ?? tz.replace(/^.*\//, "").replaceAll("_", " ")) : null);
export const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
