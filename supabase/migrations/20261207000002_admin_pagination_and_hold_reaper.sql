-- ============================================================================
-- TalkSync Admin Pagination, Exact Revenue/Metrics & Global Expired-Hold Reaper
-- Migration: 20261207000002_admin_pagination_and_hold_reaper.sql
-- ============================================================================

-- 1. Partial index for fast expired-hold sweeping
create index if not exists idx_live_session_holds_active_expires
  on public.live_session_holds (expires_at)
  where status = 'held';

-- 2. Global expired hold reaper (service_role / internal only)
create or replace function public.sweep_all_expired_live_holds(p_limit integer default 200)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_limit integer := greatest(1, least(coalesce(p_limit, 200), 1000));
  v_swept_count integer := 0;
begin
  with target_holds as (
    select id
    from public.live_session_holds
    where status = 'held'
      and expires_at < now()
    order by expires_at asc
    limit v_limit
    for update skip locked
  ),
  updated_holds as (
    update public.live_session_holds h
    set
      status = 'expired',
      charged_seconds = h.held_seconds,
      refunded_seconds = 0,
      settled_at = now()
    from target_holds th
    where h.id = th.id
    returning h.user_id, h.held_seconds
  ),
  per_user as (
    select
      user_id,
      sum(held_seconds)::integer as total_expired_seconds,
      count(*)::integer as hold_count
    from updated_holds
    group by user_id
  ),
  updated_wallets as (
    update public.wallets w
    set
      total_used_seconds = w.total_used_seconds + pu.total_expired_seconds,
      updated_at = now()
    from per_user pu
    where w.user_id = pu.user_id
    returning pu.hold_count
  )
  select
    coalesce((select sum(hold_count)::integer from per_user), 0)
    + coalesce((select 0 * count(*)::integer from updated_wallets), 0)
  into v_swept_count;

  return v_swept_count;
end;
$$;

revoke all on function public.sweep_all_expired_live_holds(integer) from public, anon, authenticated;
grant execute on function public.sweep_all_expired_live_holds(integer) to service_role;

-- 3. Safely attempt 5-minute pg_cron schedule without failing migration if unavailable
do $$
declare
  v_job_id bigint;
begin
  create extension if not exists pg_cron;

  select jobid into v_job_id
  from cron.job
  where jobname = 'talksync-sweep-expired-holds'
  limit 1;

  if v_job_id is not null then
    perform cron.unschedule(v_job_id);
  end if;

  perform cron.schedule(
    'talksync-sweep-expired-holds',
    '*/5 * * * *',
    $cron$select public.sweep_all_expired_live_holds(200);$cron$
  );
exception
  when others then
    raise notice 'pg_cron schedule skipped: %', sqlerrm;
end
$$;

-- 4. Server-side admin dashboard aggregation + user pagination/search RPC (service_role only)
create or replace function public.admin_query_dashboard(
  p_search text default '',
  p_page integer default 1,
  p_per_page integer default 25
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_page integer := greatest(1, coalesce(p_page, 1));
  v_per_page integer := greatest(1, least(coalesce(p_per_page, 25), 100));
  v_offset integer := (v_page - 1) * v_per_page;
  v_q text := trim(coalesce(p_search, ''));
  v_total_users bigint := 0;
  v_total_revenue_krw bigint := 0;
  v_total_used_seconds bigint := 0;
  v_active_holds_count bigint := 0;
  v_matched_users bigint := 0;
  v_users jsonb := '[]'::jsonb;
begin
  perform public.sweep_all_expired_live_holds(200);

  select count(*) into v_total_users
  from auth.users
  where deleted_at is null;

  select coalesce(sum(
    case
      when status = 'DONE' then amount_krw::bigint
      when status = 'PARTIAL_CANCELED' and (raw_response ? 'balanceAmount')
        then greatest(0, coalesce((raw_response->>'balanceAmount')::bigint, 0))
      else 0
    end
  ), 0)
  into v_total_revenue_krw
  from public.payments;

  select coalesce(sum(total_used_seconds::bigint), 0)
  into v_total_used_seconds
  from public.wallets;

  select count(*)
  into v_active_holds_count
  from public.live_session_holds
  where status = 'held'
    and expires_at > now();

  select count(*)
  into v_matched_users
  from auth.users u
  where u.deleted_at is null
    and (
      v_q = ''
      or coalesce(u.email, '') ilike '%' || v_q || '%'
      or u.id::text ilike '%' || v_q || '%'
    );

  select coalesce(jsonb_agg(to_jsonb(page_rows)), '[]'::jsonb)
  into v_users
  from (
    select
      u.id as "id",
      coalesce(u.email, '') as "email",
      coalesce(u.raw_app_meta_data->>'provider', 'email') as "provider",
      u.created_at as "createdAt",
      u.last_sign_in_at as "lastSignInAt",
      coalesce(w.balance_seconds, 0) as "balanceSeconds",
      coalesce(w.trial_granted, false) as "trialGranted",
      coalesce(w.total_purchased_seconds, 0) as "totalPurchasedSeconds",
      coalesce(w.total_used_seconds, 0) as "totalUsedSeconds",
      (a.user_id is not null) as "isAdmin",
      a.role as "adminRole"
    from auth.users u
    left join public.wallets w on w.user_id = u.id
    left join public.admin_users a on a.user_id = u.id
    where u.deleted_at is null
      and (
        v_q = ''
        or coalesce(u.email, '') ilike '%' || v_q || '%'
        or u.id::text ilike '%' || v_q || '%'
      )
    order by u.created_at desc
    limit v_per_page
    offset v_offset
  ) page_rows;

  return jsonb_build_object(
    'stats', jsonb_build_object(
      'totalUsers', v_total_users,
      'totalRevenueKrw', v_total_revenue_krw,
      'totalUsedMinutes', round(v_total_used_seconds::numeric / 60.0),
      'activeHoldsCount', v_active_holds_count
    ),
    'pagination', jsonb_build_object(
      'page', v_page,
      'perPage', v_per_page,
      'matchedUsers', v_matched_users,
      'totalPages', greatest(1, ceil(v_matched_users::numeric / v_per_page)::integer)
    ),
    'users', coalesce(v_users, '[]'::jsonb)
  );
end;
$$;

revoke all on function public.admin_query_dashboard(text, integer, integer) from public, anon, authenticated;
grant execute on function public.admin_query_dashboard(text, integer, integer) to service_role;
