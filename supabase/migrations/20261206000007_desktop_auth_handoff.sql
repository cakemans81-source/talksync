-- ============================================================================
-- TalkSync One-Time Web-to-Desktop Auth Handoff Tickets (60-90s TTL)
-- Migration: 20261206000007_desktop_auth_handoff.sql
-- ============================================================================

create table if not exists public.desktop_auth_handoffs (
  ticket_hash text primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  token_hash text,
  provider text not null default 'google',
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);

create index if not exists idx_desktop_auth_handoffs_expires
  on public.desktop_auth_handoffs (expires_at);

alter table public.desktop_auth_handoffs enable row level security;

revoke all on table public.desktop_auth_handoffs from public, anon, authenticated;
grant all on table public.desktop_auth_handoffs to service_role;
