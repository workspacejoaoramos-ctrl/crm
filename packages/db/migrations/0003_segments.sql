CREATE TABLE segments (
  id                bigserial PRIMARY KEY,
  brand_id          text NOT NULL REFERENCES brands(id),
  name              text NOT NULL,
  description       text NOT NULL DEFAULT '',
  -- dynamic: recomputed from the definition; static: members imported (e.g. CSV) and kept as-is.
  kind              text NOT NULL DEFAULT 'dynamic' CHECK (kind IN ('dynamic','static')),
  definition        jsonb,
  member_count      integer NOT NULL DEFAULT 0,
  last_computed_at  timestamptz,
  archived_at       timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (brand_id, name)
);

CREATE TABLE segment_members (
  segment_id  bigint NOT NULL REFERENCES segments(id) ON DELETE CASCADE,
  player_id   bigint NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  joined_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (segment_id, player_id)
);
CREATE INDEX ON segment_members (player_id);
