import { heartbeat } from "@temporalio/activity";
import type { Client } from "@temporalio/client";
import { TOPICS, eventKey, type Producer } from "@crm/bus";
import { withTransaction, type ClickHouseClient, type Pool } from "@crm/db";
import { isTrigger, type JourneyGraph } from "@crm/journeys";
import { localParts, zonedTimeToUtc, type SendRequest } from "@crm/messaging";
import { playerMatches, recomputeSegment } from "@crm/segments";
import type { BonusProvider } from "./bonus.js";
import { loadActiveJourney, startRun } from "./runs.js";

export interface ActivityDeps {
  pool: Pool;
  ch: ClickHouseClient;
  producer: Pick<Producer, "send">;
  temporal: Client;
  bonus: BonusProvider;
}

interface RunCtx {
  runId: string;
  versionId: number;
  journeyId: number;
  brand: string;
  playerId: number;
  playerExternalId: string;
}

const CHANNEL: Record<string, SendRequest["channel"]> = {
  send_email: "email",
  send_sms: "sms",
  send_push: "push",
  send_popup: "popup",
  send_inbox: "inbox",
};

export function createActivities(deps: ActivityDeps) {
  const { pool, ch, producer, temporal, bonus } = deps;

  return {
    async loadGraph(versionId: number): Promise<JourneyGraph> {
      const r = await pool.query<{ graph: JourneyGraph }>(`SELECT graph FROM journey_versions WHERE id = $1`, [versionId]);
      if (!r.rows[0]) throw new Error(`Journey version ${versionId} not found`);
      return r.rows[0].graph;
    },

    /** Counts the exit through `port`, the entry into `next`, and moves the run's position. */
    async recordStep(s: RunCtx & { nodeId: string; port: string; next: string | null; entered: boolean }): Promise<void> {
      await withTransaction(pool, async (db) => {
        const bump = (node: string, port: string) =>
          db.query(
            `INSERT INTO journey_node_stats (version_id, node_id, port, count) VALUES ($1, $2, $3, 1)
             ON CONFLICT (version_id, node_id, port) DO UPDATE SET count = journey_node_stats.count + 1`,
            [s.versionId, node, port],
          );
        if (s.entered) await bump(s.nodeId, "");
        if (s.port) await bump(s.nodeId, s.port);
        if (s.next) await bump(s.next, "");
        await db.query(`UPDATE journey_runs SET current_node = $2 WHERE id = $1`, [s.runId, s.next]);
      });
    },

    async finishRun(s: { runId: string; status: "completed" | "failed" }): Promise<void> {
      await pool.query(`UPDATE journey_runs SET status = $2, current_node = NULL, ended_at = now() WHERE id = $1 AND status = 'running'`, [
        s.runId,
        s.status,
      ]);
    },

    /** Hands the message to the dispatcher, which applies every compliance rule. */
    async sendMessage(s: RunCtx & { nodeId: string; nodeType: string; config: Record<string, unknown>; event: Record<string, unknown> }) {
      const c = s.config as { category?: "marketing" | "operational"; subject?: string; title?: string; html?: string; text: string };
      const request: SendRequest = {
        idempotencyKey: `${s.runId}:${s.nodeId}`,
        brand: s.brand,
        playerId: s.playerExternalId,
        channel: CHANNEL[s.nodeType]!,
        category: c.category ?? "marketing",
        content: { subject: c.subject ?? c.title, html: c.html, text: c.text },
        data: { event: s.event },
        source: { kind: "journey", ref: `${s.journeyId}:${s.nodeId}` },
      };
      await producer.send({
        topic: TOPICS.sendRequests,
        messages: [{ key: eventKey(s.brand, s.playerExternalId), value: JSON.stringify(request) }],
      });
    },

    /** Milliseconds until the next HH:MM in the player's time zone. */
    async msUntilLocalTime(s: { playerId: number; time: string }): Promise<number> {
      const tz = (await pool.query<{ timezone: string }>(`SELECT timezone FROM players WHERE id = $1`, [s.playerId])).rows[0]?.timezone ?? "America/Mexico_City";
      const [h, m] = s.time.split(":").map(Number) as [number, number];
      const now = new Date();
      const p = localParts(now, tz);
      for (let d = 0; d <= 1; d++) {
        const day = new Date(Date.UTC(p.year, p.month - 1, p.day + d));
        const at = zonedTimeToUtc(day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate(), h, tz).getTime() + m * 60_000;
        if (at > now.getTime()) return at - now.getTime();
      }
      return 0;
    },

    async registerWait(s: { workflowId: string; brand: string; playerExternalId: string; eventType: string; timeoutMs: number }) {
      await pool.query(
        `INSERT INTO journey_waits (workflow_id, brand_id, player_external_id, event_type, expires_at)
         VALUES ($1, $2, $3, $4, now() + make_interval(secs => $5 / 1000.0))
         ON CONFLICT (workflow_id) DO UPDATE SET event_type = EXCLUDED.event_type, expires_at = EXCLUDED.expires_at`,
        [s.workflowId, s.brand, s.playerExternalId, s.eventType, s.timeoutMs],
      );
    },

    async clearWait(workflowId: string) {
      await pool.query(`DELETE FROM journey_waits WHERE workflow_id = $1`, [workflowId]);
    },

    async setVariant(s: { runId: string; variant: string }) {
      await pool.query(`UPDATE journey_runs SET variant = $2 WHERE id = $1`, [s.runId, s.variant]);
    },

    async checkProfile(s: { brand: string; playerId: number; definition: unknown }): Promise<boolean> {
      return playerMatches(pool, ch, s.brand, s.playerId, s.definition);
    },

    async changeTag(s: { playerId: number; tag: string; add: boolean }) {
      await pool.query(
        s.add
          ? `UPDATE players SET tags = array_append(tags, $2), updated_at = now() WHERE id = $1 AND NOT ($2 = ANY(tags))`
          : `UPDATE players SET tags = array_remove(tags, $2), updated_at = now() WHERE id = $1`,
        [s.playerId, s.tag],
      );
    },

    /**
     * Configured by internal analysts only. Before production: restrict destinations to an
     * allow-list to prevent requests to internal services (SSRF).
     */
    async callWebhook(s: RunCtx & { nodeId: string; url: string; method: string; event: Record<string, unknown> }) {
      const res = await fetch(s.url, {
        method: s.method,
        headers: { "content-type": "application/json", "idempotency-key": `${s.runId}:${s.nodeId}` },
        body: JSON.stringify({ journeyId: s.journeyId, nodeId: s.nodeId, runId: s.runId, brand: s.brand, playerId: s.playerExternalId, event: s.event }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) throw new Error(`Webhook returned ${res.status}`);
    },

    /**
     * Requests a bonus from the platform, within the node's daily budget. Blocked for players
     * under a responsible-gaming restriction. Idempotent per run and node.
     */
    async grantBonus(s: RunCtx & { nodeId: string; bonusTemplateId: string; cost: number; dailyBudget: number }): Promise<boolean> {
      const reserved = await withTransaction(pool, async (db) => {
        const existing = (await db.query<{ status: string }>(`SELECT status FROM bonus_grants WHERE run_id = $1 AND node_id = $2`, [s.runId, s.nodeId])).rows[0];
        if (existing) return existing.status === "granted" ? "already_granted" : existing.status === "pending" ? "pending" : "rejected";
        // Serialize grants of this node so two runs cannot both fit the last slice of budget.
        await db.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`bonus:${s.journeyId}:${s.nodeId}`]);
        const ctx = (
          await db.query<{ rg_status: string; rg_until: Date | null; tz: string }>(
            `SELECT p.rg_status, p.rg_until, b.default_timezone AS tz FROM players p JOIN brands b ON b.id = p.brand_id WHERE p.id = $1`,
            [s.playerId],
          )
        ).rows[0]!;
        const today = localDate(new Date(), ctx.tz);
        const insert = (status: string, reason: string | null) =>
          db.query(
            `INSERT INTO bonus_grants (brand_id, journey_id, node_id, run_id, player_id, bonus_template_id, cost, day, status, reason)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
            [s.brand, s.journeyId, s.nodeId, s.runId, s.playerId, s.bonusTemplateId, s.cost, today, status, reason],
          );
        if (ctx.rg_status !== "none" && (!ctx.rg_until || ctx.rg_until > new Date())) {
          await insert("rejected", "responsible_gaming");
          return "rejected";
        }
        const spent = Number(
          (
            await db.query<{ total: string }>(
              `SELECT COALESCE(sum(cost), 0) AS total FROM bonus_grants
                WHERE journey_id = $1 AND node_id = $2 AND day = $3 AND status IN ('pending', 'granted')`,
              [s.journeyId, s.nodeId, today],
            )
          ).rows[0]!.total,
        );
        if (spent + s.cost > s.dailyBudget) {
          await insert("rejected", "daily_budget");
          return "rejected";
        }
        await insert("pending", null);
        return "pending";
      });
      if (reserved === "already_granted") return true;
      if (reserved === "rejected") return false;

      const result = await bonus.grant({
        brand: s.brand,
        playerExternalId: s.playerExternalId,
        bonusTemplateId: s.bonusTemplateId,
        reference: `${s.runId}:${s.nodeId}`,
      });
      await pool.query(
        `UPDATE bonus_grants SET status = $3, reason = $4, external_id = $5 WHERE run_id = $1 AND node_id = $2`,
        [s.runId, s.nodeId, result.ok ? "granted" : "rejected", result.ok ? null : result.reason, result.ok ? result.externalId : null],
      );
      return result.ok;
    },

    async markGoal(s: { runId: string; name: string }) {
      await pool.query(`UPDATE journey_runs SET goal = $2, converted_at = COALESCE(converted_at, now()) WHERE id = $1`, [s.runId, s.name]);
    },

    /** Scheduled campaign: recompute the trigger segment, then enter its members in pages. */
    async enterSegmentMembers(s: { journeyId: number }): Promise<number> {
      const journey = await loadActiveJourney(pool, s.journeyId);
      if (!journey) return 0;
      const graph = (await pool.query<{ graph: JourneyGraph }>(`SELECT graph FROM journey_versions WHERE id = $1`, [journey.versionId])).rows[0]!.graph;
      const segmentId = Number(graph.nodes.find((n) => isTrigger(n.type))!.config.segmentId);
      await recomputeSegment(pool, ch, segmentId);
      let started = 0;
      let after = 0;
      for (;;) {
        const page = (
          await pool.query<{ id: number; external_id: string }>(
            `SELECT p.id, p.external_id FROM segment_members m JOIN players p ON p.id = m.player_id
              WHERE m.segment_id = $1 AND p.id > $2 ORDER BY p.id LIMIT 500`,
            [segmentId, after],
          )
        ).rows;
        if (!page.length) break;
        for (const p of page) {
          if ((await startRun(pool, temporal, journey, { id: p.id, externalId: p.external_id })) === "started") started++;
        }
        after = page[page.length - 1]!.id;
        heartbeat(after);
      }
      return started;
    },

    async refreshSegmentEntryJourneys(): Promise<number> {
      const journeys = (
        await pool.query<{ id: number; segment_id: string }>(
          `SELECT j.id, n->'config'->>'segmentId' AS segment_id
             FROM journeys j JOIN journey_versions v ON v.id = j.active_version_id, jsonb_array_elements(v.graph->'nodes') n
            WHERE j.status = 'active' AND n->>'type' = 'trigger_segment_entry'`,
        )
      ).rows;
      const bySegment = new Map<number, number[]>();
      for (const j of journeys) bySegment.set(Number(j.segment_id), [...(bySegment.get(Number(j.segment_id)) ?? []), j.id]);
      let started = 0;
      for (const [segmentId, journeyIds] of bySegment) {
        const { entered } = await recomputeSegment(pool, ch, segmentId);
        heartbeat(segmentId);
        if (!entered.length) continue;
        const players = (await pool.query<{ id: number; external_id: string }>(`SELECT id, external_id FROM players WHERE id = ANY($1)`, [entered])).rows;
        for (const journeyId of journeyIds) {
          const journey = await loadActiveJourney(pool, journeyId);
          if (!journey) continue;
          for (const p of players) {
            if ((await startRun(pool, temporal, journey, { id: p.id, externalId: p.external_id })) === "started") started++;
          }
        }
      }
      return started;
    },
  };
}

export type Activities = ReturnType<typeof createActivities>;

function localDate(at: Date, tz: string): string {
  const p = localParts(at, tz);
  return `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
}
