-- ============================================================================
-- TalkSync Admin Console (/admin), Encrypted Server Vault & Wallet Controls
-- Migration: 20261206000002_talksync_admin_console.sql
-- ============================================================================

-- 1. service_config 에 공개용 토스 클라이언트 키(test_ck_ / live_ck_) 컬럼 추가
alter table public.service_config
  add column if not exists toss_client_key text not null default '';

-- 2. 관리자 화이트리스트 테이블 (클라이언트 쓰기 전면 차단)
create table if not exists public.admin_users (
  user_id uuid primary key references auth.users (id) on delete cascade,
  email text,
  role text not null default 'super_admin' check (role in ('super_admin', 'admin')),
  created_at timestamptz not null default now()
);

alter table public.admin_users enable row level security;
alter table public.admin_users force row level security;

revoke all on table public.admin_users from public, anon, authenticated;
grant select on table public.admin_users to authenticated;
grant all on table public.admin_users to service_role;

drop policy if exists "admin_users_select_own" on public.admin_users;
create policy "admin_users_select_own"
  on public.admin_users
  for select
  to authenticated
  using ((select auth.uid()) = user_id);

-- 프로젝트 소유자 단독 계정(1명)만 존재하는 초기 환경이면 첫 계정을 자동 등록
insert into public.admin_users (user_id, email, role)
select id, email, 'super_admin'
from auth.users
where (select count(*) from auth.users) = 1
  and not exists (select 1 from public.admin_users)
on conflict (user_id) do nothing;

-- 3. 서버 전용 암호화 키 금고 (anon / authenticated 접근 전면 차단)
create table if not exists public.admin_secrets (
  key_name text primary key check (key_name in ('GEMINI_API_KEY', 'TOSS_SECRET_KEY')),
  ciphertext_b64 text not null,
  iv_b64 text not null,
  masked_hint text not null,
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now()
);

alter table public.admin_secrets enable row level security;
alter table public.admin_secrets force row level security;

revoke all on table public.admin_secrets from public, anon, authenticated;
grant select, insert, update, delete on table public.admin_secrets to service_role;

-- 4. 관리자 여부 조회 RPC
create or replace function public.check_is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.admin_users
    where user_id = auth.uid()
  );
$$;

revoke all on function public.check_is_admin() from public, anon;
grant execute on function public.check_is_admin() to authenticated;

-- 5. ensure_my_wallet() 확장: tossClientKey & isAdmin 포함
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
  v_is_admin boolean := false;
begin
  if v_user_id is null then
    raise exception 'UNAUTHORIZED';
  end if;

  perform public.ensure_wallet_for_user(v_user_id);
  perform public.sweep_expired_live_holds(v_user_id);

  select * into v_wallet from public.wallets where user_id = v_user_id;
  select * into v_cfg from public.service_config where id = 1;
  select exists (select 1 from public.admin_users where user_id = v_user_id) into v_is_admin;

  return jsonb_build_object(
    'userId', v_wallet.user_id,
    'balanceSeconds', v_wallet.balance_seconds,
    'trialGranted', v_wallet.trial_granted,
    'totalPurchasedSeconds', v_wallet.total_purchased_seconds,
    'totalUsedSeconds', v_wallet.total_used_seconds,
    'liveModel', v_cfg.live_model,
    'holdSeconds', v_cfg.hold_seconds,
    'managedEnabled', v_cfg.managed_enabled,
    'tossClientKey', coalesce(v_cfg.toss_client_key, ''),
    'isAdmin', v_is_admin
  );
end;
$$;

-- 6. 관리자 회원 시간권 보너스 지급/차감 원자적 RPC (service_role 전용)
create or replace function public.admin_adjust_wallet_seconds(
  p_admin_user_id uuid,
  p_target_user_id uuid,
  p_delta_seconds integer,
  p_reason text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_wallet public.wallets%rowtype;
  v_new_balance integer;
  v_actual_delta integer;
begin
  if not exists (select 1 from public.admin_users where user_id = p_admin_user_id) then
    raise exception 'NOT_ADMIN';
  end if;

  if p_delta_seconds is null or p_delta_seconds = 0 then
    raise exception 'INVALID_DELTA';
  end if;

  perform public.ensure_wallet_for_user(p_target_user_id);

  select * into v_wallet
  from public.wallets
  where user_id = p_target_user_id
  for update;

  v_new_balance := greatest(0, v_wallet.balance_seconds + p_delta_seconds);
  v_actual_delta := v_new_balance - v_wallet.balance_seconds;

  update public.wallets
  set
    balance_seconds = v_new_balance,
    updated_at = now()
  where user_id = p_target_user_id;

  insert into public.usage_ledger (
    user_id,
    entry_type,
    delta_seconds,
    balance_after_seconds,
    reference_id,
    metadata
  )
  values (
    p_target_user_id,
    'admin_adjust',
    v_actual_delta,
    v_new_balance,
    gen_random_uuid()::text,
    jsonb_build_object(
      'adminUserId', p_admin_user_id,
      'requestedDeltaSeconds', p_delta_seconds,
      'reason', coalesce(nullif(trim(p_reason), ''), '관리자 수동 조정')
    )
  );

  return jsonb_build_object(
    'userId', p_target_user_id,
    'actualDeltaSeconds', v_actual_delta,
    'balanceSeconds', v_new_balance
  );
end;
$$;

revoke all on function public.admin_adjust_wallet_seconds(uuid, uuid, integer, text) from public, anon, authenticated;
grant execute on function public.admin_adjust_wallet_seconds(uuid, uuid, integer, text) to service_role;
