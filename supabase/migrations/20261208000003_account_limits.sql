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

    -- Separate lock namespaces and a consistent device-then-IP acquisition order.
    if v_clean_device is not null then
      perform pg_advisory_xact_lock(8101, hashtext(v_clean_device));
    end if;
    if v_ip_hash is not null then
      perform pg_advisory_xact_lock(8102, hashtext(v_ip_hash));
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

create or replace function public.reserve_summary_request(p_user_id uuid, p_prompt_chars integer)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare
  recent_minute integer;
  recent_hour integer;
begin
  if p_prompt_chars not between 1 and 45000 then raise exception 'INVALID_LENGTH'; end if;
  perform pg_advisory_xact_lock(8103, hashtext(p_user_id::text));
  select count(*) filter (where created_at >= clock_timestamp() - interval '1 minute'), count(*)
    into recent_minute, recent_hour from public.summary_usage_logs
    where user_id = p_user_id and created_at >= clock_timestamp() - interval '1 hour';
  if recent_minute >= 3 or recent_hour >= 10 then return false; end if;
  insert into public.summary_usage_logs(user_id, prompt_chars) values (p_user_id, p_prompt_chars);
  return true;
end;
$$;

create or replace function public.set_console_admin(p_actor uuid, p_target uuid, p_email text, p_grant boolean)
returns void language plpgsql security invoker set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(8104, 1);
  perform 1 from public.admin_users where user_id = p_actor and role = 'super_admin' for update;
  if not found then raise exception 'SUPER_ADMIN_REQUIRED'; end if;
  if p_grant then
    insert into public.admin_users(user_id, email, role) values (p_target, p_email, 'admin')
    on conflict (user_id) do nothing;
  else
    perform 1 from public.admin_users where user_id = p_target and role = 'super_admin' for update;
    if found then raise exception 'CANNOT_REVOKE_SUPER_ADMIN'; end if;
    delete from public.admin_users where user_id = p_target and role = 'admin';
  end if;
end;
$$;
revoke all on function public.reserve_summary_request(uuid,integer), public.set_console_admin(uuid,uuid,text,boolean) from public,anon,authenticated;
grant execute on function public.reserve_summary_request(uuid,integer), public.set_console_admin(uuid,uuid,text,boolean) to service_role;
