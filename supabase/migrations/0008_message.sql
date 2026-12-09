-- Message reader: the keyword bonus added to the score, and what Claude Haiku
-- read from the visitor's message (information only; it never routes).
-- Paste into Supabase -> SQL Editor -> Run. Safe to re-run.
alter table public.leads
  add column if not exists message_bonus int not null default 0,
  add column if not exists use_case text,
  add column if not exists buying_signal text check (buying_signal in ('high', 'medium', 'low'));
