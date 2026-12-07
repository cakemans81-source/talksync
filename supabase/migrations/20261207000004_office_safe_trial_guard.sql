-- ============================================================================
-- TalkSync Office-Safe Free Trial Guard & Retroactive 10-Min Recovery
-- Migration: 20261207000004_office_safe_trial_guard.sql
--
-- Changes:
--   1. Preserve strict per-device deduplication (`device_hash`), while allowing
--      up to 5 distinct accounts per public IP within 24 hours so coworkers /
--      testers on the same office Wi-Fi can each receive their 10-min free trial.
--   2. Retroactively grant the welcome trial to any account created while the
--      strict 1-per-72h IP guard was active that has 0s balance and no
--      trial_claim_guards record / trial_grant ledger entry.
-- ============================================================================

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
  v_device_dup boolean := false;
  v_ip_rate_limited boolean := false;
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

    if v_clean_device is not null then
      select exists (
        select 1
        from public.trial_claim_guards g
        where g.user_id <> v_user_id
          and g.device_hash = v_clean_device
      ) into v_device_dup;
    end if;

    if v_ip_hash is not null then
      select (
        select count(*)
        from public.trial_claim_guards g
        where g.user_id <> v_user_id
          and g.ip_hash = v_ip_hash
          and g.created_at >= now() - interval '24 hours'
      ) >= 5 into v_ip_rate_limited;
    end if;

    v_has_duplicate := v_device_dup or v_ip_rate_limited;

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

do $$
declare
  v_trial_sec integer;
  v_row record;
begin
  select trial_grant_seconds into v_trial_sec
  from public.service_config
  where id = 1;

  if coalesce(v_trial_sec, 0) <= 0 then
    return;
  end if;

  for v_row in
    select w.user_id, w.balance_seconds
    from public.wallets w
    where w.trial_granted = true
      and w.balance_seconds = 0
      and w.total_purchased_seconds = 0
      and w.total_used_seconds = 0
      and not exists (
        select 1
        from public.usage_ledger ul
        where ul.user_id = w.user_id
          and ul.entry_type = 'trial_grant'
      )
      and not exists (
        select 1
        from public.trial_claim_guards g
        where g.user_id = w.user_id
      )
    for update of w
  loop
    insert into public.usage_ledger (
      user_id,
      entry_type,
      delta_seconds,
      balance_after_seconds,
      reference_id,
      metadata
    )
    values (
      v_row.user_id,
      'trial_grant',
      v_trial_sec,
      v_row.balance_seconds + v_trial_sec,
      'welcome_trial:' || v_row.user_id::text,
      jsonb_build_object('source', 'office_ip_guard_recovery')
    )
    on conflict (entry_type, reference_id) do nothing;

    if found then
      update public.wallets
      set
        balance_seconds = balance_seconds + v_trial_sec,
        updated_at = now()
      where user_id = v_row.user_id;
    end if;
  end loop;
end;
$$;

notify pgrst, 'reload schema';
