-- Per-brand sending configuration. Defaults follow Mexican market guidance; adjust per brand.
ALTER TABLE brands
  ADD COLUMN consent_mode    text NOT NULL DEFAULT 'opt_in' CHECK (consent_mode IN ('opt_in','opt_out')),
  ADD COLUMN send_window     jsonb NOT NULL DEFAULT '{"startHour":8,"endHour":21,"days":[1,2,3,4,5,6]}',
  -- Kill switch: channels listed here send nothing, of any category. '*' pauses all.
  ADD COLUMN paused_channels text[] NOT NULL DEFAULT '{}',
  ADD COLUMN send_limits     jsonb NOT NULL DEFAULT '{
    "minIntervalSeconds": 1800,
    "player": [
      {"channel": "*",   "windowSeconds": 86400,  "max": 3},
      {"channel": "sms", "windowSeconds": 86400,  "max": 1},
      {"channel": "*",   "windowSeconds": 604800, "max": 10}
    ],
    "global": [
      {"channel": "sms", "windowSeconds": 86400, "max": 50000}
    ]
  }',
  ADD COLUMN footer_long     text,
  ADD COLUMN footer_short    text;

-- Contacts that must not receive marketing: REPEP (PROFECO), unsubscribes, spam complaints.
-- brand_id NULL = applies to every brand (REPEP is national). Only hashes are stored.
CREATE TABLE suppressions (
  id          bigserial PRIMARY KEY,
  brand_id    text REFERENCES brands(id),
  channel     text NOT NULL CHECK (channel IN ('email','sms')),
  value_hash  bytea NOT NULL,
  source      text NOT NULL CHECK (source IN ('repep','unsubscribe','complaint','manual')),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX suppressions_unique ON suppressions (COALESCE(brand_id, ''), channel, value_hash, source);
CREATE INDEX suppressions_lookup ON suppressions (channel, value_hash);

-- Every send attempt and its outcome, including blocks with their reasons (campaign reports read this).
CREATE TABLE messages (
  id                  bigserial PRIMARY KEY,
  brand_id            text NOT NULL REFERENCES brands(id),
  player_external_id  text NOT NULL,
  channel             text NOT NULL,
  category            text NOT NULL CHECK (category IN ('marketing','operational')),
  idempotency_key     text NOT NULL,
  request             jsonb NOT NULL,
  -- pending -> processing -> (blocked | deferred | sending -> (sent | failed | unknown))
  status              text NOT NULL DEFAULT 'pending'
                      CHECK (status IN ('pending','processing','deferred','blocked','sending','sent','failed','unknown')),
  block_reasons       text[] NOT NULL DEFAULT '{}',
  send_after          timestamptz,
  provider            text,
  provider_message_id text,
  error               text,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  sent_at             timestamptz,
  UNIQUE (brand_id, idempotency_key)
);
CREATE INDEX messages_due ON messages (send_after) WHERE status = 'deferred';
CREATE INDEX messages_stuck ON messages (updated_at) WHERE status IN ('processing','sending');
CREATE INDEX messages_player ON messages (brand_id, player_external_id, created_at DESC);
