-- ============================================================================
-- TalkSync Managed Time-Pass Wallet, Immutable Usage Ledger & Toss Payments
-- Migration: 20261206000001_talksync_billing_ledger.sql
-- ============================================================================

create extension if not exists pgcrypto;

-- 1. 전역 서비스 설정 (단일 행, 관리자만 수정 가능)
create table if not exists public.service_config (
  id smallint primary key default 1 check (id = 1),
  live_model text not null default 'gemini-3.5-live-translate-preview',
  trial_grant_seconds integer not null default 600 check (trial_grant_seconds >= 0),
  hold_seconds integer not null default 300 check (hold_seconds >= 60),
  grace_ms integer not null default 5000 check (grace_ms >= 0),
  managed_enabled boolean not null default true,
  updated_at timestamptz not null default now()
);

insert into public.service_config (id)
values (1)
on conflict (id) do nothing;

-- 2. 사용자 시간 지갑 (초 단위, 음수 불가)
create table if not exists public.wallets (
  user_id uuid primary key references auth.users (id) on delete cascade,
  balance_seconds integer not null default 0 check (balance_seconds >= 0),
  trial_granted boolean not null default false,
  total_purchased_seconds integer not null default 0 check (total_purchased_seconds >= 0),
  total_used_seconds integer not null default 0 check (total_used_seconds >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 3. 불변 시간 원장 (멱등 유니크 제약)
create table if not exists public.usage_ledger (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  entry_type text not null check (
    entry_type in (
      'trial_grant',
      'purchase',
      'session_hold',
      'session_settle_refund',
      'payment_cancel_debit',
      'admin_adjust'
    )
  ),
  delta_seconds integer not null,
  balance_after_seconds integer not null check (balance_after_seconds >= 0),
  reference_id text not null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique (entry_type, reference_id)
);

create index if not exists idx_usage_ledger_user_created
  on public.usage_ledger (user_id, created_at desc);

-- 4. Ephemeral Token 선점 홀드 레코드
create table if not exists public.live_session_holds (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  session_group_id text not null,
  held_seconds integer not null check (held_seconds > 0),
  charged_seconds integer,
  refunded_seconds integer,
  status text not null default 'held' check (status in ('held', 'settled', 'expired')),
  started_at timestamptz not null default now(),
  expires_at timestamptz not null,
  settled_at timestamptz
);

create index if not exists idx_live_session_holds_user_status
  on public.live_session_holds (user_id, status, expires_at);

-- 5. 토스페이먼츠 결제 승인 및 취소 기록
create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  order_id text not null unique,
  payment_key text unique,
  plan_id text not null,
  amount_krw integer not null check (amount_krw > 0),
  credited_seconds integer not null check (credited_seconds > 0),
  status text not null check (status in ('DONE', 'CANCELED', 'PARTIAL_CANCELED', 'ABORTED')),
  method text,
  approved_at timestamptz,
  raw_response jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_payments_user_created
  on public.payments (user_id, created_at desc);

-- ============================================================================
-- RLS (Row Level Security) — 클라이언트는 읽기 전용, 모든 쓰기는 SECURITY DEFINER RPC
-- ============================================================================
alter table public.service_config enable row level security;
alter table public.wallets enable row level security;
alter table public.usage_ledger enable row level security;
alter table public.live_session_holds enable row level security;
alter table public.payments enable row level security;

drop policy if exists "service_config_read_all" on public.service_config;
create policy "service_config_read_all"
  on public.service_config
  for select
  to anon, authenticated
  using (true);

drop policy if exists "wallets_select_own" on public.wallets;
create policy "wallets_select_own"
  on public.wallets
  for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists "usage_ledger_select_own" on public.usage_ledger;
create policy "usage_ledger_select_own"
  on public.usage_ledger
  for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists "live_session_holds_select_own" on public.live_session_holds;
create policy "live_session_holds_select_own"
  on public.live_session_holds
  for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists "payments_select_own" on public.payments;
create policy "payments_select_own"
  on public.payments
  for select
  to authenticated
  using (auth.uid() = user_id);

-- ============================================================================
-- 내부 헬퍼 및 원자적 RPC 함수
-- ============================================================================

-- A. 만료된 미정산 홀드 자동 확정 처리 (내부 호출 전용)
create or replace function public.sweep_expired_live_holds(p_user_id uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_hold record;
  v_total_expired integer := 0;
begin
  for v_hold in
    select id, held_seconds
    from public.live_session_holds
    where user_id = p_user_id
      and status = 'held'
      and expires_at < now()
    for update
  loop
    update public.live_session_holds
    set
      status = 'expired',
      charged_seconds = v_hold.held_seconds,
      refunded_seconds = 0,
      settled_at = now()
    where id = v_hold.id;

    v_total_expired := v_total_expired + v_hold.held_seconds;
  end loop;

  if v_total_expired > 0 then
    update public.wallets
    set
      total_used_seconds = total_used_seconds + v_total_expired,
      updated_at = now()
    where user_id = p_user_id;
  end if;

  return v_total_expired;
end;
$$;

-- B. 사용자 지갑 초기화 및 10분 무료 체험 지급 (내부/서비스 공용)
create or replace function public.ensure_wallet_for_user(p_user_id uuid)
returns public.wallets
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cfg public.service_config%rowtype;
  v_wallet public.wallets%rowtype;
begin
  select * into v_cfg from public.service_config where id = 1;
  if not found then
    insert into public.service_config (id) values (1) on conflict (id) do nothing;
    select * into v_cfg from public.service_config where id = 1;
  end if;

  insert into public.wallets (user_id, balance_seconds, trial_granted)
  values (p_user_id, 0, false)
  on conflict (user_id) do nothing;

  select * into v_wallet
  from public.wallets
  where user_id = p_user_id
  for update;

  if not v_wallet.trial_granted and v_cfg.trial_grant_seconds > 0 then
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
      'trial_grant',
      v_cfg.trial_grant_seconds,
      v_wallet.balance_seconds + v_cfg.trial_grant_seconds,
      'welcome_trial:' || p_user_id::text,
      jsonb_build_object('source', 'signup_welcome_trial')
    )
    on conflict (entry_type, reference_id) do nothing;

    if found then
      update public.wallets
      set
        balance_seconds = balance_seconds + v_cfg.trial_grant_seconds,
        trial_granted = true,
        updated_at = now()
      where user_id = p_user_id
      returning * into v_wallet;
    else
      update public.wallets
      set trial_granted = true, updated_at = now()
      where user_id = p_user_id
      returning * into v_wallet;
    end if;
  end if;

  return v_wallet;
end;
$$;

-- C. 클라이언트 호출용: 내 지갑 조회/초기화 + 만료 홀드 정리
create or replace function public.ensure_my_wallet()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_wallet public.wallets%rowtype;
  v_cfg public.service_config%rowtype;
begin
  if v_user_id is null then
    raise exception 'UNAUTHORIZED';
  end if;

  perform public.ensure_wallet_for_user(v_user_id);
  perform public.sweep_expired_live_holds(v_user_id);

  select * into v_wallet from public.wallets where user_id = v_user_id;
  select * into v_cfg from public.service_config where id = 1;

  return jsonb_build_object(
    'userId', v_wallet.user_id,
    'balanceSeconds', v_wallet.balance_seconds,
    'trialGranted', v_wallet.trial_granted,
    'totalPurchasedSeconds', v_wallet.total_purchased_seconds,
    'totalUsedSeconds', v_wallet.total_used_seconds,
    'liveModel', v_cfg.live_model,
    'holdSeconds', v_cfg.hold_seconds,
    'managedEnabled', v_cfg.managed_enabled
  );
end;
$$;

-- D. 신규 유저 auth.users 생성 시 자동 지갑 + 10분 무료 체험 트리거
create or replace function public.handle_new_user_wallet()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.ensure_wallet_for_user(new.id);
  return new;
end;
$$;

drop trigger if exists on_auth_user_created_talksync_wallet on auth.users;
create trigger on_auth_user_created_talksync_wallet
  after insert on auth.users
  for each row
  execute function public.handle_new_user_wallet();

-- E. 세션 홀드 선점 (service_role 전용)
create or replace function public.acquire_live_hold(
  p_user_id uuid,
  p_session_group_id text,
  p_requested_seconds integer default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cfg public.service_config%rowtype;
  v_wallet public.wallets%rowtype;
  v_target_hold integer;
  v_alloc_seconds integer;
  v_expire_seconds integer;
  v_hold public.live_session_holds%rowtype;
  v_new_balance integer;
begin
  perform public.ensure_wallet_for_user(p_user_id);

  select * into v_cfg from public.service_config where id = 1;
  select * into v_wallet from public.wallets where user_id = p_user_id for update;

  perform public.sweep_expired_live_holds(p_user_id);
  select * into v_wallet from public.wallets where user_id = p_user_id for update;

  v_target_hold := coalesce(p_requested_seconds, v_cfg.hold_seconds);
  if v_wallet.balance_seconds < 60 then
    raise exception 'INSUFFICIENT_BALANCE';
  end if;

  v_alloc_seconds := floor(least(v_wallet.balance_seconds, v_target_hold) / 60.0)::integer * 60;
  if v_alloc_seconds < 60 then
    raise exception 'INSUFFICIENT_BALANCE';
  end if;

  v_expire_seconds := greatest(180, v_alloc_seconds + 120);
  v_new_balance := v_wallet.balance_seconds - v_alloc_seconds;

  update public.wallets
  set
    balance_seconds = v_new_balance,
    updated_at = now()
  where user_id = p_user_id;

  insert into public.live_session_holds (
    user_id,
    session_group_id,
    held_seconds,
    status,
    expires_at
  )
  values (
    p_user_id,
    coalesce(nullif(trim(p_session_group_id), ''), gen_random_uuid()::text),
    v_alloc_seconds,
    'held',
    now() + make_interval(secs => v_expire_seconds)
  )
  returning * into v_hold;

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
    'session_hold',
    -v_alloc_seconds,
    v_new_balance,
    v_hold.id::text,
    jsonb_build_object('sessionGroupId', v_hold.session_group_id)
  );

  return jsonb_build_object(
    'holdId', v_hold.id,
    'heldSeconds', v_alloc_seconds,
    'remainingBalanceSeconds', v_new_balance,
    'expireSeconds', v_expire_seconds,
    'expiresAt', v_hold.expires_at,
    'liveModel', v_cfg.live_model
  );
end;
$$;

-- F. 세션 홀드 정산 및 미사용 시간 즉시 환급 (service_role 전용, 멱등)
create or replace function public.settle_live_hold(
  p_user_id uuid,
  p_hold_id uuid,
  p_force_full_refund boolean default false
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

  if p_force_full_refund or v_elapsed_ms < v_cfg.grace_ms then
    v_charged := 0;
    v_refunded := v_hold.held_seconds;
  else
    v_raw_charged := ceil(v_elapsed_ms / 60000.0)::integer * 60;
    v_charged := least(v_hold.held_seconds, greatest(60, v_raw_charged));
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
        'forceFullRefund', p_force_full_refund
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

-- G. 토스페이먼츠 승인 결제 시간권 멱등 적립 (service_role 전용)
create or replace function public.credit_toss_payment(
  p_user_id uuid,
  p_order_id text,
  p_payment_key text,
  p_plan_id text,
  p_amount_krw integer,
  p_credited_seconds integer,
  p_method text,
  p_approved_at timestamptz,
  p_raw_response jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_existing public.payments%rowtype;
  v_wallet public.wallets%rowtype;
  v_new_balance integer;
begin
  perform public.ensure_wallet_for_user(p_user_id);

  select * into v_wallet
  from public.wallets
  where user_id = p_user_id
  for update;

  select * into v_existing
  from public.payments
  where order_id = p_order_id
  for update;

  if found then
    return jsonb_build_object(
      'alreadyProcessed', true,
      'orderId', v_existing.order_id,
      'creditedSeconds', v_existing.credited_seconds,
      'balanceSeconds', v_wallet.balance_seconds
    );
  end if;

  v_new_balance := v_wallet.balance_seconds + p_credited_seconds;

  insert into public.payments (
    user_id,
    order_id,
    payment_key,
    plan_id,
    amount_krw,
    credited_seconds,
    status,
    method,
    approved_at,
    raw_response
  )
  values (
    p_user_id,
    p_order_id,
    p_payment_key,
    p_plan_id,
    p_amount_krw,
    p_credited_seconds,
    'DONE',
    p_method,
    coalesce(p_approved_at, now()),
    coalesce(p_raw_response, '{}'::jsonb)
  );

  update public.wallets
  set
    balance_seconds = v_new_balance,
    total_purchased_seconds = total_purchased_seconds + p_credited_seconds,
    updated_at = now()
  where user_id = p_user_id;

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
    'purchase',
    p_credited_seconds,
    v_new_balance,
    p_order_id,
    jsonb_build_object(
      'planId', p_plan_id,
      'amountKrw', p_amount_krw,
      'paymentKey', p_payment_key
    )
  )
  on conflict (entry_type, reference_id) do nothing;

  return jsonb_build_object(
    'alreadyProcessed', false,
    'orderId', p_order_id,
    'creditedSeconds', p_credited_seconds,
    'balanceSeconds', v_new_balance
  );
end;
$$;

-- H. 토스 웹훅 환불/취소 처리 (service_role 전용)
create or replace function public.cancel_toss_payment(
  p_payment_key text,
  p_raw_response jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_payment public.payments%rowtype;
  v_wallet public.wallets%rowtype;
  v_debit integer;
  v_new_balance integer;
begin
  select * into v_payment
  from public.payments
  where payment_key = p_payment_key
  for update;

  if not found then
    return jsonb_build_object('found', false);
  end if;

  if v_payment.status = 'CANCELED' then
    select * into v_wallet from public.wallets where user_id = v_payment.user_id;
    return jsonb_build_object(
      'found', true,
      'alreadyCanceled', true,
      'balanceSeconds', coalesce(v_wallet.balance_seconds, 0)
    );
  end if;

  select * into v_wallet
  from public.wallets
  where user_id = v_payment.user_id
  for update;

  v_debit := least(v_wallet.balance_seconds, v_payment.credited_seconds);
  v_new_balance := v_wallet.balance_seconds - v_debit;

  update public.payments
  set
    status = 'CANCELED',
    raw_response = coalesce(p_raw_response, raw_response),
    updated_at = now()
  where id = v_payment.id;

  update public.wallets
  set
    balance_seconds = v_new_balance,
    updated_at = now()
  where user_id = v_payment.user_id;

  if v_debit > 0 then
    insert into public.usage_ledger (
      user_id,
      entry_type,
      delta_seconds,
      balance_after_seconds,
      reference_id,
      metadata
    )
    values (
      v_payment.user_id,
      'payment_cancel_debit',
      -v_debit,
      v_new_balance,
      v_payment.order_id,
      jsonb_build_object('paymentKey', p_payment_key)
    )
    on conflict (entry_type, reference_id) do nothing;
  end if;

  return jsonb_build_object(
    'found', true,
    'alreadyCanceled', false,
    'debitedSeconds', v_debit,
    'balanceSeconds', v_new_balance
  );
end;
$$;

-- ============================================================================
-- 권한 최소화 (Least Privilege)
-- ============================================================================
revoke all on function public.sweep_expired_live_holds(uuid) from public, anon, authenticated;
revoke all on function public.ensure_wallet_for_user(uuid) from public, anon, authenticated;
revoke all on function public.acquire_live_hold(uuid, text, integer) from public, anon, authenticated;
revoke all on function public.settle_live_hold(uuid, uuid, boolean) from public, anon, authenticated;
revoke all on function public.credit_toss_payment(uuid, text, text, text, integer, integer, text, timestamptz, jsonb) from public, anon, authenticated;
revoke all on function public.cancel_toss_payment(text, jsonb) from public, anon, authenticated;

grant execute on function public.ensure_my_wallet() to authenticated;
grant execute on function public.acquire_live_hold(uuid, text, integer) to service_role;
grant execute on function public.settle_live_hold(uuid, uuid, boolean) to service_role;
grant execute on function public.credit_toss_payment(uuid, text, text, text, integer, integer, text, timestamptz, jsonb) to service_role;
grant execute on function public.cancel_toss_payment(text, jsonb) to service_role;
