-- notification_db schema (idempotent)
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL,
  user_id UUID,
  type VARCHAR(64) NOT NULL,
  message TEXT NOT NULL,
  correlation_id VARCHAR(100),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (order_id, type)
);

CREATE INDEX IF NOT EXISTS idx_notifications_order_id ON notifications (order_id);

CREATE TABLE IF NOT EXISTS processed_events (
  event_id VARCHAR(100) NOT NULL,
  consumer VARCHAR(100) NOT NULL,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (event_id, consumer)
);

CREATE TABLE IF NOT EXISTS dead_letter_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  queue VARCHAR(150) NOT NULL,
  pattern VARCHAR(150),
  payload JSONB NOT NULL,
  headers JSONB,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
