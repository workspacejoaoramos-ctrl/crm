-- Brands: each licensed brand has its own SEGOB permit and default time zone.
CREATE TABLE brands (
  id               text PRIMARY KEY CHECK (id ~ '^[a-z0-9_-]{1,50}$'),
  name             text NOT NULL,
  default_timezone text NOT NULL DEFAULT 'America/Mexico_City',
  default_locale   text NOT NULL DEFAULT 'es-MX',
  currency         char(3) NOT NULL DEFAULT 'MXN',
  segob_permit     text,
  created_at       timestamptz NOT NULL DEFAULT now()
);

-- Ingestion API keys, stored as SHA-256 hashes. One brand per key.
CREATE TABLE api_keys (
  id           bigserial PRIMARY KEY,
  brand_id     text NOT NULL REFERENCES brands(id),
  key_hash     bytea NOT NULL UNIQUE,
  label        text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  revoked_at   timestamptz
);

-- Player profile and hot state used by segments and journeys.
CREATE TABLE players (
  id                 bigserial PRIMARY KEY,
  brand_id           text NOT NULL REFERENCES brands(id),
  external_id        text NOT NULL,
  locale             text,
  timezone           text,
  country            char(2),
  birth_date         date,
  attributes         jsonb NOT NULL DEFAULT '{}'::jsonb,
  tags               text[] NOT NULL DEFAULT '{}',
  -- Responsible gaming: any active block suppresses all marketing.
  rg_status          text NOT NULL DEFAULT 'none' CHECK (rg_status IN ('none','self_exclusion','cooling_off')),
  rg_until           timestamptz,
  rg_updated_at      timestamptz,
  -- Aggregated activity, kept in the brand currency. Rollbacks reverse them.
  registered_at      timestamptz,
  last_login_at      timestamptz,
  deposit_count      integer NOT NULL DEFAULT 0,
  deposit_total      numeric(18,2) NOT NULL DEFAULT 0,
  first_deposit_at   timestamptz,
  last_deposit_at    timestamptz,
  withdrawal_count   integer NOT NULL DEFAULT 0,
  withdrawal_total   numeric(18,2) NOT NULL DEFAULT 0,
  bet_count          integer NOT NULL DEFAULT 0,
  bet_total          numeric(18,2) NOT NULL DEFAULT 0,
  win_total          numeric(18,2) NOT NULL DEFAULT 0,
  last_bet_at        timestamptz,
  last_event_at      timestamptz,
  profile_updated_at timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (brand_id, external_id)
);

-- PII lives apart from the profile so access can be restricted separately (LFPDPPP).
CREATE TABLE player_contacts (
  player_id      bigint PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
  email          text,
  email_status   text NOT NULL DEFAULT 'unknown' CHECK (email_status IN ('unknown','valid','bounced','complained')),
  phone          text,
  phone_status   text NOT NULL DEFAULT 'unknown' CHECK (phone_status IN ('unknown','valid','invalid')),
  updated_at     timestamptz NOT NULL DEFAULT now()
);

-- Current marketing consent per channel, plus full history (date and source are required by LFPDPPP).
CREATE TABLE player_consents (
  player_id   bigint NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  channel     text NOT NULL,
  granted     boolean NOT NULL,
  source      text NOT NULL,
  changed_at  timestamptz NOT NULL,
  PRIMARY KEY (player_id, channel)
);

CREATE TABLE player_consent_history (
  id          bigserial PRIMARY KEY,
  player_id   bigint NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  channel     text NOT NULL,
  granted     boolean NOT NULL,
  source      text NOT NULL,
  changed_at  timestamptz NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON player_consent_history (player_id, changed_at);

-- Idempotency ledger: one row per (brand, type, transaction). Full event history lives in ClickHouse.
-- Monetary data is kept here so rollbacks can reverse the profile aggregates.
CREATE TABLE processed_events (
  brand_id        text NOT NULL,
  type            text NOT NULL,
  transaction_id  text NOT NULL,
  player_id       bigint NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  occurred_at     timestamptz NOT NULL,
  is_rollback     boolean NOT NULL DEFAULT false,
  rollback_of     text,
  amount          numeric(18,2),
  rolled_back_at  timestamptz,
  processed_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (brand_id, type, transaction_id)
);
CREATE INDEX ON processed_events (brand_id, rollback_of) WHERE is_rollback;
