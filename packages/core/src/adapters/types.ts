/**
 * ASSUMPTION: the operator's platforms (player account, casino, sportsbook,
 * payments) are not known yet. Each one gets an adapter that turns its native
 * payload into canonical events, so the rest of the CRM never depends on a
 * specific vendor. See docs/ASSUMPTIONS.md.
 */
export interface PlatformAdapter {
  /** Stable id used in the ingestion URL: POST /v1/ingest/:adapter */
  readonly id: string;
  /** Convert one native payload into zero or more canonical events (unvalidated). */
  toCanonical(payload: unknown): unknown[];
}

