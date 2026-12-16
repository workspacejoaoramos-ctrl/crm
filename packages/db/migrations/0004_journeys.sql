CREATE TABLE journeys (
  id                 bigserial PRIMARY KEY,
  brand_id           text NOT NULL REFERENCES brands(id),
  name               text NOT NULL,
  description        text NOT NULL DEFAULT '',
  -- draft: never published; active: accepting entries; paused: no new entries, running players continue.
  status             text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','active','paused','archived')),
  draft              jsonb NOT NULL DEFAULT '{"nodes":[],"edges":[]}',
  settings           jsonb NOT NULL DEFAULT '{"reentry":"once"}',
  active_version_id  bigint,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (brand_id, name)
);

-- Published versions are immutable: players in a run keep the version they entered with.
CREATE TABLE journey_versions (
  id            bigserial PRIMARY KEY,
  journey_id    bigint NOT NULL REFERENCES journeys(id),
  version       integer NOT NULL,
  graph         jsonb NOT NULL,
  settings      jsonb NOT NULL,
  published_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (journey_id, version)
);
ALTER TABLE journeys ADD FOREIGN KEY (active_version_id) REFERENCES journey_versions(id);

CREATE TABLE journey_runs (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  journey_id          bigint NOT NULL REFERENCES journeys(id),
  version_id          bigint NOT NULL REFERENCES journey_versions(id),
  brand_id            text NOT NULL,
  player_id           bigint NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  player_external_id  text NOT NULL,
  status              text NOT NULL DEFAULT 'running' CHECK (status IN ('running','completed','failed','stopped')),
  current_node        text,
  variant             text,
  goal                text,
  entered_at          timestamptz NOT NULL DEFAULT now(),
  ended_at            timestamptz,
  converted_at        timestamptz
);
CREATE INDEX ON journey_runs (journey_id, player_id, entered_at DESC);
CREATE INDEX ON journey_runs (brand_id, player_external_id, entered_at DESC);
CREATE INDEX ON journey_runs (version_id, current_node) WHERE status = 'running';

-- Live counters for the editor: entries per node (port '') and exits per output port.
CREATE TABLE journey_node_stats (
  version_id  bigint NOT NULL REFERENCES journey_versions(id),
  node_id     text NOT NULL,
  port        text NOT NULL,
  count       bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (version_id, node_id, port)
);

-- Runs waiting for an event ("esperar evento"); the trigger consumer signals them.
CREATE TABLE journey_waits (
  workflow_id         text PRIMARY KEY,
  brand_id            text NOT NULL,
  player_external_id  text NOT NULL,
  event_type          text NOT NULL,
  expires_at          timestamptz NOT NULL
);
CREATE INDEX ON journey_waits (brand_id, player_external_id, event_type);

-- Bonus requests sent to the platform, with the daily budget they count against.
CREATE TABLE bonus_grants (
  id                 bigserial PRIMARY KEY,
  brand_id           text NOT NULL,
  journey_id         bigint NOT NULL REFERENCES journeys(id),
  node_id            text NOT NULL,
  run_id             uuid NOT NULL REFERENCES journey_runs(id) ON DELETE CASCADE,
  player_id          bigint NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  bonus_template_id  text NOT NULL,
  cost               numeric(18,2) NOT NULL,
  -- Day in the brand's time zone, for daily budgets.
  day                date NOT NULL,
  status             text NOT NULL CHECK (status IN ('pending','granted','rejected')),
  reason             text,
  external_id        text,
  created_at         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (run_id, node_id)
);
CREATE INDEX ON bonus_grants (journey_id, node_id, day);
