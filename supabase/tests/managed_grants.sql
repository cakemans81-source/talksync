begin;
do $$
declare
  owner uuid := gen_random_uuid();
  hold jsonb;
  shared jsonb;
  rejected boolean := false;
begin
  insert into auth.users(id) values (owner);
  update public.wallets set balance_seconds = 11 where user_id = owner;
  set local role service_role;
  hold := public.reserve_live_token_batch(owner,'short-wallet',null,1);
  if (hold->>'heldSeconds')::integer <> 11 or not exists (
    select 1 from public.live_session_holds where id = (hold->>'holdId')::uuid and expires_at-started_at = interval '11 seconds'
  ) then raise exception 'Grant outlived reserved time'; end if;
  shared := public.reserve_live_token_batch(owner,'short-wallet',(hold->>'holdId')::uuid,1);
  perform public.discard_live_token_batch(owner,(hold->>'holdId')::uuid,(hold->>'batchId')::uuid);
  perform public.discard_live_token_batch(owner,(hold->>'holdId')::uuid,(hold->>'batchId')::uuid);
  if not public.can_deliver_live_grant((shared->>'holdId')::uuid,owner)
     or (select minted_tokens_count from public.live_session_holds where id=(hold->>'holdId')::uuid) <> 1 then
    raise exception 'Failed request invalidated another channel';
  end if;
  reset role;
  update public.service_config set managed_enabled=false;
  set local role service_role;
  if public.can_deliver_live_grant((hold->>'holdId')::uuid,owner) then raise exception 'Disabled grant could be delivered'; end if;
  begin
    perform public.reserve_live_token_batch(owner,'short-wallet',(hold->>'holdId')::uuid,1);
  exception when raise_exception then
    if sqlerrm <> 'MANAGED_DISABLED' then raise; end if;
    rejected := true;
  end;
  if not rejected then raise exception 'Disabled grant was renewed'; end if;
  perform public.discard_live_token_batch(owner,(hold->>'holdId')::uuid,(shared->>'batchId')::uuid);
  if (select balance_seconds from public.wallets where user_id=owner) <> 11 then raise exception 'Undelivered batch refund incorrect'; end if;
  reset role;
  -- A late second channel must obtain a new reservation instead of using the settled hold.
  update public.service_config set managed_enabled=true;
  shared := public.reserve_live_token_batch(owner,'short-wallet',(hold->>'holdId')::uuid,1);
  if shared->>'holdId' = hold->>'holdId' or (shared->>'reusedHold')::boolean then raise exception 'Stale hold reused'; end if;
  perform public.discard_live_token_batch(owner,(shared->>'holdId')::uuid,(shared->>'batchId')::uuid);

  insert into public.live_session_holds(user_id,session_group_id,held_seconds,expires_at)
  select owner, 'expired-' || n, 10, now()-interval '1 second' from generate_series(1,2) n;
  if public.sweep_all_expired_live_holds(1) <> 1 or not exists(
    select 1 from public.live_session_holds where user_id=owner and session_group_id like 'expired-%' and status='held'
  ) then raise exception 'Sweep exceeded its batch limit'; end if;
  if has_function_privilege('authenticated','public.reserve_live_token_batch(uuid,text,uuid,integer)','execute')
     or has_table_privilege('authenticated','public.user_keys','select') then raise exception 'Client privileges too broad'; end if;
end;
$$;
rollback;
