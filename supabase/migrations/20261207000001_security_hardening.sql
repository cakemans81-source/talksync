-- ============================================================================
-- TalkSync Production Security Hardening
-- Migration: 20261207000001_security_hardening.sql
--
-- Fixes:
--   1. Per-hold ephemeral token cap (max 4 tokens/hold) via claim_live_hold_tokens
--   2. Server-enforced 15s cap on client forceFullRefund in settle_live_hold
--   3. AI transcript summary rate-limit & audit log table (summary_usage_logs)
--   4. Supabase advisor cleanup: handle_new_user_wallet revoke, check_is_admin
--      SECURITY INVOKER, and (select auth.uid()) RLS initplan optimization
-- ============================================================================

-- 1. 홀드당 발급 가능한 Ephemeral Token 수량 제한 + 원자적 할당 RPC
alter table public.live_session_holds
  add column if not exists minted_tokens_count integer not null default 0 check (minted_tokens_count >= 0);

create or replace function public.claim_live_hold_tokens(
  p_user_id uuid,
  p_hold_id uuid,
  p_token_count integer default 1,
  p_max_tokens integer default 4
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_hold public.live_session_holds%rowtype;
  v_wallet public.wallets%rowtype;
  v_cfg public.service_config%rowtype;
  v_requested integer;
  v_limit integer;
begin
  v_requested := greatest(1, coalesce(p_token_count, 1));
  v_limit := greatest(1, coalesce(p_max_tokens, 4));

  select * into v_hold
  from public.live_session_holds
  where id = p_hold_id
    and user_id = p_user_id
  for update;

  if not found
     or v_hold.status <> 'held'
     or v_hold.expires_at <= now() + interval '15 seconds' then
    raise exception 'HOLD_NOT_ACTIVE';
  end if;

  if v_hold.minted_tokens_count + v_requested > v_limit then
    raise exception 'HOLD_TOKEN_LIMIT_EXCEEDED';
  end if;

  update public.live_session_holds
  set minted_tokens_count = minted_tokens_count + v_requested
  where id = v_hold.id
  returning * into v_hold;

  select * into v_wallet from public.wallets where user_id = p_user_id;
  select * into v_cfg from public.service_config where id = 1;

  return jsonb_build_object(
    'holdId', v_hold.id,
    'heldSeconds', v_hold.held_seconds,
    'expiresAt', v_hold.expires_at,
    'mintedTokensCount', v_hold.minted_tokens_count,
    'remainingBalanceSeconds', coalesce(v_wallet.balance_seconds, 0),
    'liveModel', coalesce(v_cfg.live_model, 'gemini-3.5-live-translate-preview')
  );
end;
$$;

revoke all on function public.claim_live_hold_tokens(uuid, uuid, integer, integer) from public, anon, authenticated;
grant execute on function public.claim_live_hold_tokens(uuid, uuid, integer, integer) to service_role;

-- 2. 클라이언트 forceFullRefund 악용 방지 (초기 연결 15초 이내만 허용, 서버 오류 시 p_server_override 사용)
drop function if exists public.settle_live_hold(uuid, uuid, boolean);

create or replace function public.settle_live_hold(
  p_user_id uuid,
  p_hold_id uuid,
  p_force_full_refund boolean default false,
  p_server_override boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cfg public.service_config%rowtype;
  v_hold public.live_session_holds%rowtype;
  v_wallet public.wallets%rowtype;
  v_elapsed_ms double precision;
  v_grace_ms integer;
  v_client_force_cap_ms integer;
  v_allow_full_refund boolean;
  v_raw_charged integer;
  v_charged integer;
  v_refunded integer;
  v_new_balance integer;
begin
  select * into v_cfg from public.service_config where id = 1;

  select * into v_hold
  from public.live_session_holds
  where id = p_hold_id
    and user_id = p_user_id
  for update;

  if not found then
    raise exception 'HOLD_NOT_FOUND';
  end if;

  select * into v_wallet
  from public.wallets
  where user_id = p_user_id
  for update;

  if v_hold.status <> 'held' then
    return jsonb_build_object(
      'holdId', v_hold.id,
      'status', v_hold.status,
      'chargedSeconds', coalesce(v_hold.charged_seconds, v_hold.held_seconds),
      'refundedSeconds', coalesce(v_hold.refunded_seconds, 0),
      'balanceSeconds', v_wallet.balance_seconds
    );
  end if;

  v_elapsed_ms := greatest(0, extract(epoch from (now() - v_hold.started_at)) * 1000.0);
  v_grace_ms := greatest(0, coalesce(v_cfg.grace_ms, 5000));
  v_client_force_cap_ms := greatest(v_grace_ms, 15000);

  v_allow_full_refund :=
    (v_elapsed_ms < v_grace_ms)
    or (coalesce(p_force_full_refund, false) and coalesce(p_server_override, false))
    or (coalesce(p_force_full_refund, false) and v_elapsed_ms <= v_client_force_cap_ms);

  if v_allow_full_refund then
    v_charged := 0;
    v_refunded := v_hold.held_seconds;
  else
    v_raw_charged := ceil(v_elapsed_ms / 1000.0)::integer;
    v_charged := least(v_hold.held_seconds, greatest(1, v_raw_charged));
    v_refunded := v_hold.held_seconds - v_charged;
  end if;

  v_new_balance := v_wallet.balance_seconds + v_refunded;

  update public.live_session_holds
  set
    status = 'settled',
    charged_seconds = v_charged,
    refunded_seconds = v_refunded,
    settled_at = now()
  where id = v_hold.id;

  update public.wallets
  set
    balance_seconds = v_new_balance,
    total_used_seconds = total_used_seconds + v_charged,
    updated_at = now()
  where user_id = p_user_id;

  if v_refunded > 0 then
    insert into public.usage_ledger (
      user_id,
      entry_type,
      delta_seconds,
      balance_after_seconds,
      reference_id,
      metadata
    )
    values (
      p_user_id,
      'session_settle_refund',
      v_refunded,
      v_new_balance,
      v_hold.id::text,
      jsonb_build_object(
        'chargedSeconds', v_charged,
        'forceFullRefund', coalesce(p_force_full_refund, false),
        'forceRefundIgnored', (coalesce(p_force_full_refund, false) and not v_allow_full_refund)
      )
    )
    on conflict (entry_type, reference_id) do nothing;
  end if;

  return jsonb_build_object(
    'holdId', v_hold.id,
    'status', 'settled',
    'chargedSeconds', v_charged,
    'refundedSeconds', v_refunded,
    'balanceSeconds', v_new_balance
  );
end;
$$;

revoke all on function public.settle_live_hold(uuid, uuid, boolean, boolean) from public, anon, authenticated;
grant execute on function public.settle_live_hold(uuid, uuid, boolean, boolean) to service_role;

-- 3. AI 회의록 요약 호출 빈도 제한(Rate Limit) 및 감사 로그 테이블 (service_role 전용)
create table if not exists public.summary_usage_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  prompt_chars integer not null default 0 check (prompt_chars >= 0),
  created_at timestamptz not null default now()
);

create index if not exists idx_summary_usage_logs_user_created
  on public.summary_usage_logs (user_id, created_at desc);

alter table public.summary_usage_logs enable row level security;
alter table public.summary_usage_logs force row level security;

revoke all on table public.summary_usage_logs from public, anon, authenticated;
grant all on table public.summary_usage_logs to service_role;

-- 4. Supabase Security / Performance Advisors 정리
revoke all on function public.handle_new_user_wallet() from public, anon, authenticated;

create or replace function public.check_is_admin()
returns boolean
language sql
stable
security invoker
set search_path = public
as $$
  select exists (
    select 1
    from public.admin_users
    where user_id = (select auth.uid())
  );
$$;

revoke all on function public.check_is_admin() from public, anon;
grant execute on function public.check_is_admin() to authenticated;

drop policy if exists "wallets_select_own" on public.wallets;
create policy "wallets_select_own"
  on public.wallets
  for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "usage_ledger_select_own" on public.usage_ledger;
create policy "usage_ledger_select_own"
  on public.usage_ledger
  for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "live_session_holds_select_own" on public.live_session_holds;
create policy "live_session_holds_select_own"
  on public.live_session_holds
  for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "payments_select_own" on public.payments;
create policy "payments_select_own"
  on public.payments
  for select
  to authenticated
  using ((select auth.uid()) = user_id);

notify pgrst, 'reload schema';
