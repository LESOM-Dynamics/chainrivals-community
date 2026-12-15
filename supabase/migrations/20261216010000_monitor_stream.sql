-- Real-time contract monitors (both editions).
-- last_block: how far the log scan has read for this monitor (polling fallback and stream worker
-- share it, so a reconnect backfills from here and nothing is missed or reported twice).
alter table public.monitored_contracts add column if not exists last_block bigint;
alter table public.monitored_contracts add column if not exists stream_seen_at timestamptz;
