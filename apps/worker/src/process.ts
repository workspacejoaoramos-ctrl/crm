import {
  MONETARY_TYPES,
  consentPropertiesSchema,
  responsibleGamingPropertiesSchema,
  type CanonicalEvent,
} from "@crm/core";
import type { PoolClient } from "@crm/db";

export class UnknownBrandError extends Error {
  constructor(brand: string) {
    super(`Unknown brand: ${brand}`);
  }
}

export type ApplyResult = "applied" | "duplicate" | "rolled_back_before_arrival";

/**
 * Applies one canonical event to the player's state. Must run inside a transaction.
 * Idempotent: a replayed event (same brand, type and transactionId) changes nothing.
 * Tolerates out-of-order delivery: profile, consent and responsible-gaming updates only
 * win if they are newer, and a rollback that arrives before its original is honoured.
 */
export async function applyEvent(db: PoolClient, e: CanonicalEvent): Promise<ApplyResult> {
  const playerId = await upsertPlayer(db, e);

  const inserted = await db.query(
    `INSERT INTO processed_events (brand_id, type, transaction_id, player_id, occurred_at, is_rollback, rollback_of, amount)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     ON CONFLICT DO NOTHING`,
    [e.brand, e.type, e.transactionId, playerId, e.occurredAt, e.rollback, e.rollbackOf ?? null, e.amount?.value ?? null],
  );
  if (inserted.rowCount === 0) return "duplicate";

  if (e.rollback) {
    await applyRollback(db, playerId, e);
    return "applied";
  }

  if (MONETARY_TYPES.has(e.type)) {
    // The rollback may have been processed before this event (out-of-order delivery).
    const early = await db.query(
      `SELECT 1 FROM processed_events
        WHERE brand_id = $1 AND type = $2 AND is_rollback AND rollback_of = $3 LIMIT 1`,
      [e.brand, e.type, e.transactionId],
    );
    if (early.rowCount) {
      await db.query(
        `UPDATE processed_events SET rolled_back_at = now() WHERE brand_id = $1 AND type = $2 AND transaction_id = $3`,
        [e.brand, e.type, e.transactionId],
      );
      return "rolled_back_before_arrival";
    }
    await applyAggregates(db, playerId, e.type, e.amount!.value, e.occurredAt, 1);
  }

  await applyStateChanges(db, playerId, e);
  return "applied";
}

async function upsertPlayer(db: PoolClient, e: CanonicalEvent): Promise<number> {
  const { rows } = await db.query<{ id: number }>(
    `INSERT INTO players (brand_id, external_id, timezone, locale)
     SELECT b.id, $2, b.default_timezone, b.default_locale FROM brands b WHERE b.id = $1
     ON CONFLICT (brand_id, external_id) DO UPDATE SET updated_at = now()
     RETURNING id`,
    [e.brand, e.playerId],
  );
  const id = rows[0]?.id;
  if (id === undefined) throw new UnknownBrandError(e.brand);
  await db.query(
    `UPDATE players SET last_event_at = GREATEST(last_event_at, $2::timestamptz) WHERE id = $1`,
    [id, e.occurredAt],
  );
  return id;
}

async function applyRollback(db: PoolClient, playerId: number, e: CanonicalEvent): Promise<void> {
  const { rows } = await db.query<{ amount: string | null }>(
    `UPDATE processed_events SET rolled_back_at = now()
      WHERE brand_id = $1 AND type = $2 AND transaction_id = $3 AND NOT is_rollback AND rolled_back_at IS NULL
      RETURNING amount`,
    [e.brand, e.type, e.rollbackOf],
  );
  const original = rows[0];
  // Original not seen yet: it will detect this rollback when it arrives.
  if (!original || original.amount === null || !MONETARY_TYPES.has(e.type)) return;
  await applyAggregates(db, playerId, e.type, Number(original.amount), e.occurredAt, -1);
}

/** sign = 1 applies the event, -1 reverses it. Timestamps are not reverted on rollback. */
async function applyAggregates(
  db: PoolClient,
  playerId: number,
  type: string,
  amount: number,
  occurredAt: string,
  sign: 1 | -1,
): Promise<void> {
  const signed = amount * sign;
  const sql: Record<string, string> = {
    deposit: `deposit_count = deposit_count + $2, deposit_total = deposit_total + $3,
              first_deposit_at = CASE WHEN $2 > 0 THEN LEAST(first_deposit_at, $4::timestamptz) ELSE first_deposit_at END,
              last_deposit_at  = CASE WHEN $2 > 0 THEN GREATEST(last_deposit_at, $4::timestamptz) ELSE last_deposit_at END`,
    withdrawal: `withdrawal_count = withdrawal_count + $2, withdrawal_total = withdrawal_total + $3`,
    casino_bet: `bet_count = bet_count + $2, bet_total = bet_total + $3,
                 last_bet_at = CASE WHEN $2 > 0 THEN GREATEST(last_bet_at, $4::timestamptz) ELSE last_bet_at END`,
    sports_bet: `bet_count = bet_count + $2, bet_total = bet_total + $3,
                 last_bet_at = CASE WHEN $2 > 0 THEN GREATEST(last_bet_at, $4::timestamptz) ELSE last_bet_at END`,
    casino_win: `win_total = win_total + $3`,
    sports_settlement: `win_total = win_total + $3`,
  };
  const set = sql[type];
  if (!set) return;
  await db.query(`UPDATE players SET ${set}, updated_at = now() WHERE id = $1`, [playerId, sign, signed, occurredAt]);
}

async function applyStateChanges(db: PoolClient, playerId: number, e: CanonicalEvent): Promise<void> {
  if (e.type === "player_registered") {
    await db.query(`UPDATE players SET registered_at = COALESCE(registered_at, $2) WHERE id = $1`, [playerId, e.occurredAt]);
  }
  if (e.type === "login") {
    await db.query(`UPDATE players SET last_login_at = GREATEST(last_login_at, $2::timestamptz) WHERE id = $1`, [
      playerId,
      e.occurredAt,
    ]);
  }
  if (e.player) await applyProfilePatch(db, playerId, e);
  if (e.type === "consent_changed") await applyConsent(db, playerId, e);
  if (e.type === "responsible_gaming") await applyResponsibleGaming(db, playerId, e);
}

async function applyProfilePatch(db: PoolClient, playerId: number, e: CanonicalEvent): Promise<void> {
  const p = e.player!;
  // Older updates than the last one applied are ignored (out-of-order delivery).
  const { rowCount } = await db.query(
    `UPDATE players SET
        locale = COALESCE($3, locale),
        timezone = COALESCE($4, timezone),
        country = COALESCE($5, country),
        birth_date = COALESCE($6::date, birth_date),
        attributes = attributes || $7::jsonb,
        profile_updated_at = $2,
        updated_at = now()
      WHERE id = $1 AND (profile_updated_at IS NULL OR profile_updated_at <= $2)`,
    [playerId, e.occurredAt, p.locale ?? null, p.timezone ?? null, p.country ?? null, p.birthDate ?? null, JSON.stringify(p.attributes ?? {})],
  );
  if (!rowCount) return;

  if (p.email === undefined && p.phone === undefined) return;
  // A changed address resets its deliverability status; the same address keeps it.
  await db.query(
    `INSERT INTO player_contacts (player_id, email, phone) VALUES ($1, $2, $3)
     ON CONFLICT (player_id) DO UPDATE SET
        email = CASE WHEN $4 THEN EXCLUDED.email ELSE player_contacts.email END,
        email_status = CASE WHEN $4 AND EXCLUDED.email IS DISTINCT FROM player_contacts.email THEN 'unknown' ELSE player_contacts.email_status END,
        phone = CASE WHEN $5 THEN EXCLUDED.phone ELSE player_contacts.phone END,
        phone_status = CASE WHEN $5 AND EXCLUDED.phone IS DISTINCT FROM player_contacts.phone THEN 'unknown' ELSE player_contacts.phone_status END,
        updated_at = now()`,
    [playerId, p.email ?? null, p.phone ?? null, p.email !== undefined, p.phone !== undefined],
  );
}

async function applyConsent(db: PoolClient, playerId: number, e: CanonicalEvent): Promise<void> {
  const c = consentPropertiesSchema.parse(e.properties);
  await db.query(
    `INSERT INTO player_consent_history (player_id, channel, granted, source, changed_at) VALUES ($1, $2, $3, $4, $5)`,
    [playerId, c.channel, c.granted, c.source, e.occurredAt],
  );
  await db.query(
    `INSERT INTO player_consents (player_id, channel, granted, source, changed_at) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (player_id, channel) DO UPDATE
       SET granted = EXCLUDED.granted, source = EXCLUDED.source, changed_at = EXCLUDED.changed_at
       WHERE player_consents.changed_at <= EXCLUDED.changed_at`,
    [playerId, c.channel, c.granted, c.source, e.occurredAt],
  );
}

async function applyResponsibleGaming(db: PoolClient, playerId: number, e: CanonicalEvent): Promise<void> {
  const rg = responsibleGamingPropertiesSchema.parse(e.properties);
  const status = rg.status === "lifted" ? "none" : rg.status;
  const until = rg.status === "lifted" ? null : (rg.until ?? null);
  await db.query(
    `UPDATE players SET rg_status = $2, rg_until = $3, rg_updated_at = $4, updated_at = now()
      WHERE id = $1 AND (rg_updated_at IS NULL OR rg_updated_at <= $4)`,
    [playerId, status, until, e.occurredAt],
  );
}
