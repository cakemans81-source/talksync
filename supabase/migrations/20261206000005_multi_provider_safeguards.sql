-- ============================================================================
-- TalkSync Multi-Provider Account Safeguards & Free Trial Abuse Prevention
-- Migration: 20261206000005_multi_provider_safeguards.sql
-- ============================================================================

-- 1. 기기(SHA-256) · 네트워크(SHA-256 IP 해시) 단위 무료 체험 중복 수령 방지 가드 테이블
create table if not exists public.trial_claim_guards (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users (id) on delete cascade,
  device_hash text,
  ip_hash text,
  created_at timestamptz not null default now()
);

create index if not exists idx_trial_claim_guards_device
  on public.trial_claim_guards (device_hash)
  where device_hash is not null;

create index if not exists idx_trial_claim_guards_ip_created
  on public.trial_claim_guards (ip_hash, created_at desc)
  where ip_hash is not null;

alter table public.trial_claim_guards enable row level security;
alter table public.trial_claim_guards force row level security;

revoke all on table public.trial_claim_guards from public, anon, authenticated;
grant all on table public.trial_claim_guards to service_role;

-- 2. 트리거·내부 지갑 초기화에서는 행(row)만 생성하고, 무료 체험 지급은
--    기기·IP 검증 컨텍스트가 있는 ensure_my_wallet() 에서 단일 수행하도록 분리
create or replace function public.ensure_wallet_for_user(p_user_id uuid)
returns public.wallets
language plpgsql
security definer
set search_path = public
as $$
declare
  v_wallet public.wallets%rowtype;
begin
  insert into public.service_config (id) values (1) on conflict (id) do nothing;

  insert into public.wallets (user_id, balance_seconds, trial_granted)
  values (p_user_id, 0, false)
  on conflict (user_id) do nothing;

  select * into v_wallet
  from public.wallets
  where user_id = p_user_id;

  return v_wallet;
end;
$$;

-- 3. PostgREST 오버로드 모호성 방지를 위해 무인자 버전 제거 후 단일 기본 인자 함수로 재정의
drop function if exists public.ensure_my_wallet();

create or replace function public.ensure_my_wallet(p_device_hash text default null)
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
  v_clean_device text := null;
  v_headers jsonb := '{}'::jsonb;
  v_client_ip text := '';
  v_ip_hash text := null;
  v_trial_blocked boolean := false;
  v_has_duplicate boolean := false;
begin
  if v_user_id is null then
    raise exception 'UNAUTHORIZED';
  end if;

  perform public.ensure_wallet_for_user(v_user_id);
  perform public.sweep_expired_live_holds(v_user_id);

  select * into v_wallet
  from public.wallets
  where user_id = v_user_id
  for update;

  select * into v_cfg from public.service_config where id = 1;
  select exists (select 1 from public.admin_users where user_id = v_user_id) into v_is_admin;

  if not v_wallet.trial_granted then
    if p_device_hash is not null and p_device_hash ~ '^[A-Fa-f0-9]{32,128}$' then
      v_clean_device := lower(p_device_hash);
    end if;

    v_headers := coalesce(nullif(current_setting('request.headers', true), ''), '{}')::jsonb;
    v_client_ip := trim(
      coalesce(
        nullif(split_part(coalesce(v_headers->>'x-forwarded-for', ''), ',', 1), ''),
        nullif(v_headers->>'cf-connecting-ip', ''),
        nullif(v_headers->>'x-real-ip', ''),
        ''
      )
    );

    if v_client_ip <> '' then
      v_ip_hash := encode(
        extensions.digest(convert_to('talksync-ip-v1:' || v_client_ip, 'UTF8'), 'sha256'::text),
        'hex'
      );
    end if;

    if v_clean_device is not null or v_ip_hash is not null then
      select exists (
        select 1
        from public.trial_claim_guards g
        where g.user_id <> v_user_id
          and (
            (v_clean_device is not null and g.device_hash = v_clean_device)
            or (
              v_ip_hash is not null
              and g.ip_hash = v_ip_hash
              and g.created_at >= now() - interval '72 hours'
            )
          )
      ) into v_has_duplicate;
    end if;

    if v_has_duplicate then
      update public.wallets
      set trial_granted = true, updated_at = now()
      where user_id = v_user_id
      returning * into v_wallet;

      v_trial_blocked := true;
    elsif v_cfg.trial_grant_seconds > 0 then
      insert into public.trial_claim_guards (user_id, device_hash, ip_hash)
      values (v_user_id, v_clean_device, v_ip_hash)
      on conflict (user_id) do nothing;

      insert into public.usage_ledger (
        user_id,
        entry_type,
        delta_seconds,
        balance_after_seconds,
        reference_id,
        metadata
      )
      values (
        v_user_id,
        'trial_grant',
        v_cfg.trial_grant_seconds,
        v_wallet.balance_seconds + v_cfg.trial_grant_seconds,
        'welcome_trial:' || v_user_id::text,
        jsonb_build_object(
          'source', 'signup_welcome_trial',
          'hasDeviceGuard', v_clean_device is not null
        )
      )
      on conflict (entry_type, reference_id) do nothing;

      if found then
        update public.wallets
        set
          balance_seconds = balance_seconds + v_cfg.trial_grant_seconds,
          trial_granted = true,
          updated_at = now()
        where user_id = v_user_id
        returning * into v_wallet;
      else
        update public.wallets
        set trial_granted = true, updated_at = now()
        where user_id = v_user_id
        returning * into v_wallet;
      end if;
    else
      update public.wallets
      set trial_granted = true, updated_at = now()
      where user_id = v_user_id
      returning * into v_wallet;
    end if;
  end if;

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
    'isAdmin', v_is_admin,
    'trialBlockedByGuard', v_trial_blocked
  );
end;
$$;

revoke all on function public.ensure_wallet_for_user(uuid) from public, anon, authenticated;
revoke all on function public.ensure_my_wallet(text) from public, anon;
grant execute on function public.ensure_my_wallet(text) to authenticated;

notify pgrst, 'reload schema';
