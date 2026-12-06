-- ============================================================================
-- TalkSync 1-Second Exact Usage Settlement & Duplicate-Hold Race Shield
-- Migration: 20261206000004_per_second_billing.sql
-- ============================================================================

-- E. 세션 홀드 선점 (1초 단위 잔액 허용 + 5초 이내 동시 중복 홀드 방지)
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

  -- 구형 데스크톱 클라이언트 포함 동시 시작(rx+tx 등) 시 5초 이내 중복 5분 홀드 방지
  select * into v_hold
  from public.live_session_holds
  where user_id = p_user_id
    and status = 'held'
    and started_at >= now() - interval '5 seconds'
    and expires_at > now() + interval '30 seconds'
  order by started_at desc
  limit 1;

  if found then
    return jsonb_build_object(
      'holdId', v_hold.id,
      'heldSeconds', v_hold.held_seconds,
      'remainingBalanceSeconds', v_wallet.balance_seconds,
      'expireSeconds', greatest(60, floor(extract(epoch from (v_hold.expires_at - now())))::integer),
      'expiresAt', v_hold.expires_at,
      'liveModel', v_cfg.live_model
    );
  end if;

  v_target_hold := coalesce(p_requested_seconds, v_cfg.hold_seconds);
  if v_wallet.balance_seconds < 10 then
    raise exception 'INSUFFICIENT_BALANCE';
  end if;

  v_alloc_seconds := least(v_wallet.balance_seconds, greatest(10, v_target_hold));
  if v_alloc_seconds < 10 then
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

-- F. 세션 홀드 정산 (5초 미만 전액 환불, 5초 이상 1초 단위 실제 사용 시간 차감)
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

revoke all on function public.acquire_live_hold(uuid, text, integer) from public, anon, authenticated;
revoke all on function public.settle_live_hold(uuid, uuid, boolean) from public, anon, authenticated;
grant execute on function public.acquire_live_hold(uuid, text, integer) to service_role;
grant execute on function public.settle_live_hold(uuid, uuid, boolean) to service_role;
