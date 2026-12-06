-- ============================================================================
-- TalkSync Self-Refund (Unused 7-day Withdrawal) & Min Desktop Version Gate
-- Migration: 20261207000003_self_refund_and_min_version.sql
-- ============================================================================

-- 1. service_config에 최소 데스크톱 버전 컬럼 추가
alter table public.service_config
  add column if not exists min_desktop_version text not null default '0.2.8';

-- 2. ensure_my_wallet(text) 확장: minDesktopVersion 포함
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
    'minDesktopVersion', coalesce(v_cfg.min_desktop_version, '0.2.8'),
    'isAdmin', v_is_admin,
    'trialBlockedByGuard', v_trial_blocked
  );
end;
$$;

revoke all on function public.ensure_my_wallet(text) from public, anon;
grant execute on function public.ensure_my_wallet(text) to authenticated;

-- 3. 미사용 7일 이내 셀프 청약철회 사전 잠금 및 원자적 차감 (service_role 전용)
create or replace function public.prepare_self_refund_payment(
  p_user_id uuid,
  p_payment_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_wallet public.wallets%rowtype;
  v_payment public.payments%rowtype;
  v_paid_at timestamptz;
  v_new_balance integer;
begin
  perform public.sweep_expired_live_holds(p_user_id);

  select * into v_wallet
  from public.wallets
  where user_id = p_user_id
  for update;

  if not found then
    raise exception 'PAYMENT_NOT_FOUND';
  end if;

  select * into v_payment
  from public.payments
  where id = p_payment_id
    and user_id = p_user_id
  for update;

  if not found then
    raise exception 'PAYMENT_NOT_FOUND';
  end if;

  if v_payment.status <> 'DONE' or coalesce(v_payment.payment_key, '') = '' then
    raise exception 'PAYMENT_NOT_REFUNDABLE';
  end if;

  v_paid_at := coalesce(v_payment.approved_at, v_payment.created_at);
  if v_paid_at < now() - interval '7 days' then
    raise exception 'REFUND_WINDOW_EXPIRED';
  end if;

  if exists (
    select 1
    from public.live_session_holds h
    where h.user_id = p_user_id
      and h.status = 'held'
      and h.expires_at > now()
  ) then
    raise exception 'ACTIVE_SESSION_EXISTS';
  end if;

  if exists (
    select 1
    from public.live_session_holds h
    where h.user_id = p_user_id
      and coalesce(h.charged_seconds, 0) > 0
      and h.started_at >= v_paid_at
  ) then
    raise exception 'ALREADY_USED';
  end if;

  if v_wallet.balance_seconds < v_payment.credited_seconds then
    raise exception 'INSUFFICIENT_UNUSED_BALANCE';
  end if;

  v_new_balance := v_wallet.balance_seconds - v_payment.credited_seconds;

  update public.payments
  set
    status = 'CANCELED',
    updated_at = now()
  where id = v_payment.id;

  update public.wallets
  set
    balance_seconds = v_new_balance,
    total_purchased_seconds = greatest(0, total_purchased_seconds - v_payment.credited_seconds),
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
    'payment_cancel_debit',
    -v_payment.credited_seconds,
    v_new_balance,
    v_payment.order_id,
    jsonb_build_object(
      'paymentKey', v_payment.payment_key,
      'source', 'self_refund'
    )
  )
  on conflict (entry_type, reference_id) do nothing;

  return jsonb_build_object(
    'paymentId', v_payment.id,
    'orderId', v_payment.order_id,
    'paymentKey', v_payment.payment_key,
    'amountKrw', v_payment.amount_krw,
    'debitedSeconds', v_payment.credited_seconds,
    'balanceSeconds', v_new_balance
  );
end;
$$;

-- 4. 토스 API 취소 실패 시 원상복구 롤백 (service_role 전용)
create or replace function public.rollback_self_refund_payment(
  p_payment_id uuid
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_payment public.payments%rowtype;
  v_wallet public.wallets%rowtype;
begin
  select * into v_payment
  from public.payments
  where id = p_payment_id
  for update;

  if not found or v_payment.status <> 'CANCELED' then
    return;
  end if;

  select * into v_wallet
  from public.wallets
  where user_id = v_payment.user_id
  for update;

  delete from public.usage_ledger
  where entry_type = 'payment_cancel_debit'
    and reference_id = v_payment.order_id
    and coalesce(metadata->>'source', '') = 'self_refund';

  if found then
    update public.payments
    set
      status = 'DONE',
      updated_at = now()
    where id = v_payment.id;

    update public.wallets
    set
      balance_seconds = balance_seconds + v_payment.credited_seconds,
      total_purchased_seconds = total_purchased_seconds + v_payment.credited_seconds,
      updated_at = now()
    where user_id = v_payment.user_id;
  end if;
end;
$$;

-- 5. 토스 취소 성공 응답 원문 확정 저장 (service_role 전용)
create or replace function public.finalize_self_refund_payment(
  p_payment_id uuid,
  p_raw_response jsonb
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.payments
  set
    raw_response = coalesce(p_raw_response, raw_response),
    updated_at = now()
  where id = p_payment_id;
end;
$$;

revoke all on function public.prepare_self_refund_payment(uuid, uuid) from public, anon, authenticated;
revoke all on function public.rollback_self_refund_payment(uuid) from public, anon, authenticated;
revoke all on function public.finalize_self_refund_payment(uuid, jsonb) from public, anon, authenticated;

grant execute on function public.prepare_self_refund_payment(uuid, uuid) to service_role;
grant execute on function public.rollback_self_refund_payment(uuid) to service_role;
grant execute on function public.finalize_self_refund_payment(uuid, jsonb) to service_role;

notify pgrst, 'reload schema';
