import type { Channel } from "@crm/core";
import type { Pool } from "@crm/db";
import {
  contactHash,
  evaluatePolicy,
  normalizeEmail,
  normalizePhone,
  renderMessage,
  signUnsubscribe,
  type BlockReason,
  type Gateway,
  type SendRequest,
  type SendWindow,
} from "@crm/messaging";
import type { Redis } from "ioredis";
import { reserveSend, sendLimitsSchema } from "./caps.js";

export interface DispatcherDeps {
  pool: Pool;
  redis: Redis;
  gateways: Partial<Record<Channel, Gateway>>;
  publicBaseUrl: string;
  unsubscribeSecret: string;
  now?: () => Date;
}

export type DispatchOutcome = "duplicate" | "skipped" | "blocked" | "deferred" | "sent" | "failed";

/**
 * The only component allowed to call a provider. Every message, from any source, passes the
 * compliance policy, the frequency caps and the legal footer here.
 *
 * Delivery semantics are at-most-once towards providers: a message is marked "sending" before
 * the provider call, and a crash after that point leaves it "unknown" instead of resending.
 * For marketing to millions of players, a lost message is cheaper than a duplicate SMS.
 */
export class Dispatcher {
  private readonly now: () => Date;

  constructor(private readonly deps: DispatcherDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  /** Records the request (idempotently) and processes it. */
  async submit(req: SendRequest): Promise<DispatchOutcome> {
    const { rows } = await this.deps.pool.query<{ id: number }>(
      `INSERT INTO messages (brand_id, player_external_id, channel, category, idempotency_key, request)
       SELECT $1, $2, $3, $4, $5, $6 WHERE EXISTS (SELECT 1 FROM brands WHERE id = $1)
       ON CONFLICT (brand_id, idempotency_key) DO NOTHING
       RETURNING id`,
      [req.brand, req.playerId, req.channel, req.category, req.idempotencyKey, JSON.stringify(req)],
    );
    const id = rows[0]?.id;
    if (id === undefined) return "duplicate";
    return this.process(id);
  }

  /** Processes a pending or due deferred message. Safe to call concurrently: claiming is atomic. */
  async process(id: number): Promise<DispatchOutcome> {
    const { pool } = this.deps;
    const claimed = await pool.query<{ request: SendRequest }>(
      `UPDATE messages SET status = 'processing', updated_at = now()
        WHERE id = $1 AND status IN ('pending', 'deferred') RETURNING request`,
      [id],
    );
    const req = claimed.rows[0]?.request;
    if (!req) return "skipped";

    try {
      const ctx = await this.loadContext(req);
      const decision = evaluatePolicy({ ...ctx.policy, now: this.now() });
      if (decision.decision === "block") return this.block(id, decision.reasons);
      if (decision.decision === "defer") {
        await pool.query(
          `UPDATE messages SET status = 'deferred', send_after = $2, updated_at = now() WHERE id = $1`,
          [id, decision.sendAfter],
        );
        return "deferred";
      }

      if (req.category === "marketing") {
        const cap = await reserveSend(this.deps.redis, ctx.limits, {
          brand: req.brand,
          playerId: req.playerId,
          channel: req.channel,
          now: this.now(),
        });
        if (cap !== "ok") return this.block(id, [cap]);
      }

      const unsubscribeUrl =
        req.category === "marketing"
          ? `${this.deps.publicBaseUrl}/u/${signUnsubscribe({ brand: req.brand, playerId: req.playerId, channel: req.channel }, this.deps.unsubscribeSecret)}`
          : undefined;
      const rendered = await renderMessage({
        channel: req.channel,
        category: req.category,
        content: req.content,
        variables: { ...req.data, player: ctx.variables, brand: { name: ctx.brandLegal.name } },
        brand: ctx.brandLegal,
        unsubscribeUrl,
      });
      const gateway = this.deps.gateways[req.channel]!;

      await pool.query(`UPDATE messages SET status = 'sending', provider = $2, updated_at = now() WHERE id = $1`, [id, gateway.id]);
      try {
        const result = await gateway.send({
          ...rendered,
          messageId: id,
          to: ctx.policy.contact.address!,
          headers: unsubscribeUrl
            ? { "List-Unsubscribe": `<${unsubscribeUrl}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" }
            : undefined,
        });
        await pool.query(
          `UPDATE messages SET status = 'sent', provider_message_id = $2, sent_at = now(), updated_at = now() WHERE id = $1`,
          [id, result.providerMessageId ?? null],
        );
        return "sent";
      } catch (err) {
        await this.fail(id, err);
        return "failed";
      }
    } catch (err) {
      // Anything before the provider call (template error, bad config): fail visibly, never send.
      await this.fail(id, err);
      return "failed";
    }
  }

  /** Re-queues due deferred messages. Policy is evaluated again: the player may have self-excluded overnight. */
  async processDue(limit = 200): Promise<number> {
    const { rows } = await this.deps.pool.query<{ id: number }>(
      `SELECT id FROM messages WHERE status = 'deferred' AND send_after <= $1 ORDER BY send_after LIMIT $2`,
      [this.now(), limit],
    );
    for (const { id } of rows) await this.process(id);
    return rows.length;
  }

  /** Recovers messages left behind by a crash. */
  async recoverStuck(olderThanSeconds = 300): Promise<void> {
    const cutoff = new Date(this.now().getTime() - olderThanSeconds * 1000);
    // Never reached a provider: safe to retry.
    await this.deps.pool.query(
      `UPDATE messages SET status = 'pending', updated_at = now() WHERE status = 'processing' AND updated_at < $1`,
      [cutoff],
    );
    // May or may not have reached the provider: do not resend.
    await this.deps.pool.query(
      `UPDATE messages SET status = 'unknown', updated_at = now() WHERE status = 'sending' AND updated_at < $1`,
      [cutoff],
    );
    const { rows } = await this.deps.pool.query<{ id: number }>(
      `SELECT id FROM messages WHERE status = 'pending' AND updated_at < $1 LIMIT 500`,
      [cutoff],
    );
    for (const { id } of rows) await this.process(id);
  }

  private async block(id: number, reasons: BlockReason[]): Promise<"blocked"> {
    await this.deps.pool.query(
      `UPDATE messages SET status = 'blocked', block_reasons = $2, updated_at = now() WHERE id = $1`,
      [id, reasons],
    );
    return "blocked";
  }

  private async fail(id: number, err: unknown): Promise<void> {
    await this.deps.pool.query(`UPDATE messages SET status = 'failed', error = $2, updated_at = now() WHERE id = $1`, [
      id,
      (err as Error).message?.slice(0, 1000) ?? String(err),
    ]);
  }

  private async loadContext(req: SendRequest) {
    const { pool } = this.deps;
    const brand = (
      await pool.query(
        `SELECT name, segob_permit, consent_mode, send_window, paused_channels, send_limits, footer_long, footer_short
           FROM brands WHERE id = $1`,
        [req.brand],
      )
    ).rows[0];
    const player = (
      await pool.query(
        `SELECT p.id, p.external_id, p.timezone, p.locale, p.country, p.attributes, p.tags, p.rg_status, p.rg_until,
                p.deposit_count, p.deposit_total, p.last_deposit_at, p.last_login_at,
                c.email, c.email_status, c.phone, c.phone_status, pc.granted AS consent
           FROM players p
           LEFT JOIN player_contacts c ON c.player_id = p.id
           LEFT JOIN player_consents pc ON pc.player_id = p.id AND pc.channel = $3
          WHERE p.brand_id = $1 AND p.external_id = $2`,
        [req.brand, req.playerId, req.channel],
      )
    ).rows[0];

    let address: string | null = null;
    let status = "unknown";
    if (player && req.channel === "email") {
      address = player.email ? normalizeEmail(player.email) : null;
      status = player.email_status;
    } else if (player && req.channel === "sms") {
      address = player.phone ? normalizePhone(player.phone) : null;
      status = player.phone_status;
    }

    let suppressed = false;
    if (address && (req.channel === "email" || req.channel === "sms")) {
      const s = await pool.query(
        `SELECT 1 FROM suppressions WHERE channel = $1 AND value_hash = $2 AND (brand_id IS NULL OR brand_id = $3) LIMIT 1`,
        [req.channel, contactHash(address), req.brand],
      );
      suppressed = (s.rowCount ?? 0) > 0;
    }

    return {
      limits: sendLimitsSchema.parse(brand.send_limits),
      brandLegal: { name: brand.name, segobPermit: brand.segob_permit, footerLong: brand.footer_long, footerShort: brand.footer_short },
      variables: player
        ? {
            ...player.attributes,
            id: player.external_id,
            locale: player.locale,
            country: player.country,
            tags: player.tags,
            depositCount: player.deposit_count,
            depositTotal: Number(player.deposit_total),
            lastDepositAt: player.last_deposit_at,
            lastLoginAt: player.last_login_at,
          }
        : {},
      policy: {
        request: { channel: req.channel, category: req.category },
        supportedChannels: Object.keys(this.deps.gateways) as Channel[],
        brand: {
          pausedChannels: brand.paused_channels,
          consentMode: brand.consent_mode,
          window: brand.send_window as SendWindow,
          segobPermit: brand.segob_permit,
        },
        player: player ? { timezone: player.timezone, rgStatus: player.rg_status, rgUntil: player.rg_until } : null,
        contact: { address, status },
        consent: player?.consent ?? undefined,
        suppressed,
      },
    };
  }
}
