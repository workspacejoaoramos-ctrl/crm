/**
 * Simulated operator data. The real platforms (account, casino, sportsbook, payments) are not
 * integrated yet, so this generates fictitious players and their history and sends everything
 * through the real ingestion API, exercising the same path production data will take.
 *
 *   node apps/simulator/dist/main.js --players 2000 --days 60 --api http://localhost:3000 --key <api key>
 *
 * Every name, email and phone is fake (example.mx domain, 55-0000 number range).
 */
import type { CanonicalEvent } from "@crm/core";

const args = process.argv.slice(2);
const opt = (name: string, fallback: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1]! : (process.env[`SIM_${name.toUpperCase()}`] ?? fallback);
};
const PLAYERS = Number(opt("players", "1000"));
const DAYS = Number(opt("days", "60"));
const API = opt("api", "http://localhost:3000");
const KEY = opt("key", "");
const BRAND = opt("brand", "marca-mx");
const SEED = Number(opt("seed", "42"));
if (!KEY) throw new Error("--key is required (create one with create-key)");

// Deterministic PRNG so runs are reproducible.
let state = SEED;
const rand = () => ((state = (state * 1664525 + 1013904223) % 4294967296) / 4294967296);
const pick = <T>(xs: readonly T[]) => xs[Math.floor(rand() * xs.length)]!;
const between = (a: number, b: number) => a + rand() * (b - a);

const FIRST = ["Ana", "Luis", "María", "José", "Fernanda", "Carlos", "Sofía", "Diego", "Valeria", "Jorge", "Camila", "Miguel", "Daniela", "Alejandro", "Lucía", "Ricardo", "Paola", "Eduardo", "Ximena", "Roberto"];
const LAST = ["Hernández", "García", "Martínez", "López", "González", "Pérez", "Rodríguez", "Sánchez", "Ramírez", "Cruz", "Flores", "Gómez", "Morales", "Vázquez", "Reyes"];
// Population-weighted time zones: most players in the central zone.
const ZONES = [...Array(14).fill("America/Mexico_City"), ...Array(3).fill("America/Monterrey"), "America/Tijuana", "America/Tijuana", "America/Hermosillo", "America/Cancun", "America/Mazatlan"];
const GAMES = ["ruleta", "blackjack", "slots-aztec-gold", "slots-lucha-libre", "poker", "baccarat"];
const SPORTS = ["futbol-liga-mx", "futbol-champions", "nfl", "beisbol-lmp", "box"];

type Profile = "whale" | "regular" | "casual" | "dormant" | "registered_only";
const PROFILES: [Profile, number][] = [["whale", 0.03], ["regular", 0.22], ["casual", 0.35], ["dormant", 0.25], ["registered_only", 0.15]];
const profileOf = (): Profile => {
  let r = rand();
  for (const [p, w] of PROFILES) if ((r -= w) < 0) return p;
  return "casual";
};

const now = Date.now();
const iso = (t: number) => new Date(Math.min(t, now)).toISOString();
let tx = 0;
const txId = (prefix: string) => `${prefix}-${SEED}-${++tx}`;

function playerEvents(i: number): CanonicalEvent[] {
  const id = `sim-${String(i).padStart(6, "0")}`;
  const first = pick(FIRST);
  const last = pick(LAST);
  const profile = profileOf();
  const registered = now - between(1, DAYS) * 86_400_000;
  const base = { brand: BRAND, playerId: id, rollback: false, properties: {} } as const;
  const events: CanonicalEvent[] = [];
  const push = (e: Partial<CanonicalEvent> & Pick<CanonicalEvent, "type" | "occurredAt">) =>
    events.push({ ...base, transactionId: txId(e.type), ...e } as CanonicalEvent);

  push({
    type: "player_registered",
    occurredAt: iso(registered),
    player: {
      email: `${first}.${last}.${i}@example.mx`.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, ""),
      phone: `+5255${String(10_000_000 + i).slice(-8)}`,
      timezone: pick(ZONES),
      locale: "es-MX",
      country: "MX",
      birthDate: `19${Math.floor(between(60, 99))}-0${Math.floor(between(1, 9))}-1${Math.floor(between(0, 9))}`,
      attributes: { firstName: first, lastName: last, favoriteGame: pick(GAMES), channelOfOrigin: pick(["afiliado", "orgánico", "redes", "tv"]) },
    },
  });
  for (const channel of ["email", "sms", "push"] as const) {
    push({ type: "consent_changed", occurredAt: iso(registered + 1000), properties: { channel, granted: rand() < (channel === "email" ? 0.8 : 0.6), source: "registro" } });
  }
  if (rand() < 0.02) {
    push({ type: "responsible_gaming", occurredAt: iso(registered + between(1, 20) * 86_400_000), properties: { status: rand() < 0.5 ? "self_exclusion" : "cooling_off", until: new Date(now + 30 * 86_400_000).toISOString() } });
  }
  if (profile === "registered_only") return events;

  const activeUntil = profile === "dormant" ? registered + between(1, Math.max(2, (now - registered) / 86_400_000 / 2)) * 86_400_000 : now;
  const sessions = { whale: 60, regular: 25, casual: 8, dormant: 4 }[profile];
  const stake = { whale: 2000, regular: 300, casual: 100, dormant: 80 }[profile];
  for (let s = 0; s < sessions; s++) {
    const t = between(registered + 3_600_000, activeUntil);
    if (t >= now) continue;
    push({ type: "login", occurredAt: iso(t), properties: { device: pick(["android", "ios", "web"]) } });
    if (s === 0 || rand() < 0.3) {
      const dep = push({ type: "deposit", occurredAt: iso(t + 60_000), amount: { value: Math.round(stake * between(1, 5)), currency: "MXN" }, properties: { method: pick(["SPEI", "OXXO", "tarjeta"]) } });
      // A few payments bounce and are reversed.
      if (rand() < 0.03) {
        const original = events[dep - 1]!;
        push({ type: "deposit", occurredAt: iso(t + 3_600_000), rollback: true, rollbackOf: original.transactionId });
      }
    }
    const bets = Math.floor(between(1, 8));
    for (let b = 0; b < bets; b++) {
      const sports = rand() < 0.4;
      const amount = Math.round(stake * between(0.1, 1));
      const at = t + (b + 2) * 120_000;
      push({ type: sports ? "sports_bet" : "casino_bet", occurredAt: iso(at), amount: { value: amount, currency: "MXN" }, properties: sports ? { sport: pick(SPORTS) } : { game: pick(GAMES) } });
      if (rand() < 0.45) {
        push({ type: sports ? "sports_settlement" : "casino_win", occurredAt: iso(at + 60_000), amount: { value: Math.round(amount * between(1.2, 3)), currency: "MXN" } });
      }
    }
    if (rand() < 0.05) push({ type: "withdrawal", occurredAt: iso(t + 3_600_000), amount: { value: Math.round(stake * between(1, 4)), currency: "MXN" } });
  }
  return events;
}

let sent = 0;
let rejected = 0;
let batch: CanonicalEvent[] = [];
const flush = async () => {
  if (!batch.length) return;
  const res = await fetch(`${API}/v1/events`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": KEY },
    body: JSON.stringify(batch),
  });
  const body = (await res.json()) as { accepted?: number; rejected?: unknown[] };
  if (!res.ok && res.status !== 202) throw new Error(`Ingestion failed: ${res.status} ${JSON.stringify(body).slice(0, 500)}`);
  sent += body.accepted ?? 0;
  rejected += body.rejected?.length ?? 0;
  if (body.rejected?.length) console.warn(JSON.stringify(body.rejected.slice(0, 3)));
  batch = [];
};

for (let i = 1; i <= PLAYERS; i++) {
  for (const e of playerEvents(i)) {
    batch.push(e);
    if (batch.length === 500) await flush();
  }
}
await flush();
console.log(JSON.stringify({ players: PLAYERS, events: sent, rejected }));
