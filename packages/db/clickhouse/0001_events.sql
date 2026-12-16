CREATE TABLE IF NOT EXISTS events
(
    brand          LowCardinality(String),
    player_id      String,
    type           LowCardinality(String),
    transaction_id String,
    occurred_at    DateTime64(3, 'UTC'),
    received_at    DateTime64(3, 'UTC'),
    is_rollback    UInt8,
    rollback_of    String,
    amount         Nullable(Decimal(18, 2)),
    currency       LowCardinality(String),
    properties     String
)
ENGINE = ReplacingMergeTree(received_at)
PARTITION BY toYYYYMM(occurred_at)
ORDER BY (brand, player_id, type, transaction_id)
