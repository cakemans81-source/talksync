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

  select * into v_cfg from public.service_config where id = 1 for share;
  if v_cfg.managed_enabled is not true then raise exception 'MANAGED_DISABLED'; end if;
  select * into v_wallet from public.wallets where user_id = p_user_id for update;

  perform public.sweep_expired_live_holds(p_user_id);
  select * into v_wallet from public.wallets where user_id = p_user_id for update;

  -- 구형 데스크톱 클라이언트 포함 동시 시작(rx+tx 등) 시 5초 이내 중복 5분 홀드 방지
  select * into v_hold
  from public.live_session_holds
  where user_id = p_user_id
    and status = 'held'
    and toss_cancel_fenced_seconds = 0
    and session_group_id = p_session_group_id
    and started_at >= now() - interval '5 seconds'
    and expires_at > now() + interval '1 second'
  order by started_at desc
  limit 1;

  if found then
    return jsonb_build_object(
      'holdId', v_hold.id,
      'heldSeconds', v_hold.held_seconds,
      'remainingBalanceSeconds', v_wallet.balance_seconds,
      'expireSeconds', greatest(0, floor(extract(epoch from (v_hold.expires_at - now())))::integer),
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

  v_expire_seconds := v_alloc_seconds;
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

  select * into v_cfg from public.service_config where id = 1 for share;
  if v_cfg.managed_enabled is not true then raise exception 'MANAGED_DISABLED'; end if;

  select * into v_hold
  from public.live_session_holds
  where id = p_hold_id
    and user_id = p_user_id
  for update;

  if not found
     or v_hold.status <> 'held'
     or v_hold.toss_cancel_fenced_seconds > 0
     or least(v_hold.expires_at, v_hold.started_at + make_interval(secs => v_hold.held_seconds)) <= clock_timestamp() + interval '1 second' then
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

  return jsonb_build_object(
    'holdId', v_hold.id,
    'heldSeconds', v_hold.held_seconds,
    'expiresAt', least(v_hold.expires_at, v_hold.started_at + make_interval(secs => v_hold.held_seconds)),
    'mintedTokensCount', v_hold.minted_tokens_count,
    'remainingBalanceSeconds', coalesce(v_wallet.balance_seconds, 0),
    'liveModel', coalesce(v_cfg.live_model, 'gemini-3.5-live-translate-preview')
  );
end;
$$;

revoke all on function public.claim_live_hold_tokens(uuid, uuid, integer, integer) from public, anon, authenticated;
grant execute on function public.claim_live_hold_tokens(uuid, uuid, integer, integer) to service_role;


-- Keep the batch identity on the hold so retrying a failed issue cannot release another channel.
alter table public.live_session_holds add column grant_batches jsonb not null default '{}'::jsonb;
-- Explicit privileges also support projects without implicit public-schema table grants.
grant select on public.service_config, public.wallets, public.live_session_holds to service_role;
grant update (updated_at) on public.wallets to service_role;
grant update (minted_tokens_count, grant_batches) on public.live_session_holds to service_role;

-- Both the wallet reservation and token-slot claim must commit or roll back together.
create function public.reserve_live_token_batch(p_user_id uuid, p_group text, p_existing uuid, p_count integer)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  h uuid := p_existing;
  result jsonb;
  batch_id uuid := gen_random_uuid();
begin
  if p_count not between 1 and 2 then raise exception 'INVALID_TOKEN_COUNT'; end if;
  perform 1 from public.wallets where user_id = p_user_id for update;
  -- Late second-channel attachment may arrive just after its own previous hold ended.
  if h is not null and exists (
    select 1 from public.live_session_holds l where l.id = h and l.user_id = p_user_id
      and l.session_group_id = p_group and l.toss_cancel_fenced_seconds = 0
      and (l.status <> 'held' or least(l.expires_at, l.started_at + make_interval(secs => l.held_seconds)) <= clock_timestamp() + interval '1 second')
  ) then h := null; end if;
  if h is null then
    h := (public.acquire_live_hold(p_user_id, p_group)->>'holdId')::uuid;
  end if;
  result := public.claim_live_hold_tokens(p_user_id, h, p_count, 4);
  update public.live_session_holds set grant_batches = grant_batches || jsonb_build_object(batch_id::text, p_count) where id = h;
  return result || jsonb_build_object('reusedHold', coalesce(h=p_existing,false), 'batchId', batch_id);
end;
$$;

-- A batch that never reached the customer may return its slots once. A concurrent
-- successful channel keeps its original reservation. Only the issuing worker calls this RPC.
create function public.discard_live_token_batch(p_user_id uuid,p_hold uuid,p_batch uuid)
returns void language plpgsql security invoker set search_path = '' as $$
declare slots integer;
begin
  perform 1 from public.wallets where user_id = p_user_id for update;
  update public.live_session_holds set minted_tokens_count = minted_tokens_count - (grant_batches->>p_batch::text)::integer,
    grant_batches = grant_batches - p_batch::text
    where id = p_hold and user_id = p_user_id and status = 'held'
      and grant_batches ? p_batch::text returning minted_tokens_count into slots;
  if slots = 0 then perform public.settle_live_hold(p_user_id,p_hold,true,true); end if;
end;
$$;
revoke all on function public.reserve_live_token_batch(uuid,text,uuid,integer), public.discard_live_token_batch(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.reserve_live_token_batch(uuid,text,uuid,integer), public.discard_live_token_batch(uuid,uuid,uuid) to service_role;

create function public.can_deliver_live_grant(p_hold uuid,p_user_id uuid)
returns boolean language sql stable security invoker set search_path = '' as $$
  select exists (
    select 1 from public.live_session_holds h cross join public.service_config c
    where h.id = p_hold and h.user_id = p_user_id and h.status = 'held' and h.toss_cancel_fenced_seconds = 0 and c.id = 1 and c.managed_enabled
      and least(h.expires_at, h.started_at + make_interval(secs => h.held_seconds)) > now()
  );
$$;
revoke all on function public.can_deliver_live_grant(uuid,uuid) from public,anon,authenticated;
grant execute on function public.can_deliver_live_grant(uuid,uuid) to service_role;

-- All operations touching both rows acquire the wallet before a hold.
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
  v_fenced integer;
  v_new_balance integer;
begin
  select * into v_cfg from public.service_config where id = 1;

  select * into v_wallet
  from public.wallets
  where user_id = p_user_id
  for update;

  select * into v_hold
  from public.live_session_holds
  where id = p_hold_id
    and user_id = p_user_id
  for update;

  if not found then
    raise exception 'HOLD_NOT_FOUND';
  end if;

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

  v_fenced := least(v_refunded, v_hold.toss_cancel_fenced_seconds);
  v_refunded := v_refunded - v_fenced;
  v_new_balance := v_wallet.balance_seconds + v_refunded;

  update public.live_session_holds
  set
    status = 'settled',
    toss_cancel_fenced_seconds = v_fenced,
    charged_seconds = v_charged,
    refunded_seconds = v_refunded,
    settled_at = now()
  where id = v_hold.id;

  update public.wallets
  set
    balance_seconds = v_new_balance,
    total_used_seconds = total_used_seconds + v_charged,
    updated_at = now()
  where user_id = p_user_id
  returning balance_seconds into v_new_balance;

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
        'tossCanceledSeconds', v_fenced,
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
  perform 1 from public.wallets where user_id = p_user_id for update;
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
      toss_cancel_fenced_seconds = 0,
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
create or replace function public.sweep_all_expired_live_holds(p_limit integer default 200)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  wallet_owner uuid;
  swept integer := 0;
  max_holds integer := greatest(1, least(coalesce(p_limit,200),1000));
  swept_for_wallet integer;
  charged integer;
begin
  for wallet_owner in
    select w.user_id from public.wallets w where exists (
      select 1 from public.live_session_holds h where h.user_id = w.user_id and h.status = 'held' and h.expires_at < now()
    ) order by w.user_id limit max_holds for update of w skip locked
  loop
    with candidates as (
      select id from public.live_session_holds
      where user_id = wallet_owner and status = 'held' and expires_at < now()
      order by expires_at, id limit (max_holds - swept) for update skip locked
    ), updated as (
      update public.live_session_holds h set status = 'expired', charged_seconds = h.held_seconds,
        refunded_seconds = 0, toss_cancel_fenced_seconds = 0, settled_at = now()
      from candidates where h.id = candidates.id returning h.held_seconds
    )
    select count(*), coalesce(sum(held_seconds),0) into swept_for_wallet, charged from updated;
    if swept_for_wallet > 0 then
      update public.wallets set total_used_seconds = total_used_seconds + charged, updated_at = now()
        where user_id = wallet_owner;
      swept := swept + swept_for_wallet;
      exit when swept >= max_holds;
    end if;
  end loop;
  return swept;
end;
$$;
