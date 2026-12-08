create table public.toss_checkout_orders (
  order_id text primary key default ('TS_' || gen_random_uuid()::text),
  user_id uuid not null references auth.users(id) on delete cascade,
  plan_id text not null,
  order_name text not null,
  amount_krw integer not null check (amount_krw > 0),
  credited_seconds integer not null check (credited_seconds > 0),
  created_at timestamptz not null default now()
);
create index toss_checkout_orders_user_id_idx on public.toss_checkout_orders(user_id);
alter table public.toss_checkout_orders enable row level security;
revoke all on public.toss_checkout_orders from public, anon, authenticated, service_role;
grant select, insert on public.toss_checkout_orders to service_role;

alter table public.payments
  drop constraint payments_status_check,
  add constraint payments_status_check
    check (status in ('DONE', 'REFUND_PENDING', 'CANCELED', 'PARTIAL_CANCELED', 'ABORTED')),
  add column refund_attempt_id uuid,
  add column refund_pending_since timestamptz;

alter table public.live_session_holds
  add column toss_cancel_fenced_seconds integer not null default 0
    check (toss_cancel_fenced_seconds between 0 and held_seconds);

-- The old implementation set CANCELED before contacting Toss. Preserve its debit
-- when the old response does not establish a full cancellation.
update public.payments p
set status = 'REFUND_PENDING',
    refund_attempt_id = gen_random_uuid(),
    refund_pending_since = l.created_at
from public.usage_ledger l
where p.status = 'CANCELED'
  and l.entry_type = 'payment_cancel_debit'
  and l.user_id = p.user_id
  and l.reference_id = p.order_id
  and l.metadata->>'source' = 'self_refund'
  and (
    p.raw_response->>'status' is distinct from 'CANCELED'
    or p.raw_response->'balanceAmount' is distinct from '0'::jsonb
    or p.raw_response->>'paymentKey' is distinct from p.payment_key
    or p.raw_response->>'orderId' is distinct from p.order_id
  );

-- The authenticated confirmation path supplies its user ID. The webhook has
-- only a verified Toss snapshot and resolves the owner from the stored order.
create function public.apply_verified_toss_payment(p_snapshot jsonb, p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.toss_checkout_orders%rowtype;
  v_payment public.payments%rowtype;
  v_wallet public.wallets%rowtype;
  v_order_id text := p_snapshot->>'orderId';
  v_payment_key text := p_snapshot->>'paymentKey';
  v_status text := p_snapshot->>'status';
  v_receipt jsonb := jsonb_strip_nulls(jsonb_build_object(
    'status', v_status, 'receipt', p_snapshot->'receipt'
  ));
  v_already_processed boolean := false;
  v_debit integer;
  v_fenced integer;
begin
  if coalesce(v_order_id, '') = '' or coalesce(v_payment_key, '') = ''
    or v_status is null or v_status not in ('DONE', 'CANCELED')
    or p_snapshot->>'currency' is distinct from 'KRW'
    or (v_status = 'CANCELED' and p_snapshot->'balanceAmount' is distinct from '0'::jsonb)
  then
    raise exception 'INVALID_TOSS_SNAPSHOT';
  end if;

  select * into v_order
  from public.toss_checkout_orders
  where order_id = v_order_id;
  if not found then
    select * into v_payment
    from public.payments
    where order_id = v_order_id and payment_key = v_payment_key;
    if not found then
      return jsonb_build_object('found', false);
    end if;
    v_order.user_id := v_payment.user_id;
    v_order.amount_krw := v_payment.amount_krw;
  end if;

  if p_user_id is not null and v_order.user_id <> p_user_id then
    return jsonb_build_object('found', false);
  end if;
  if p_snapshot->'totalAmount' is distinct from to_jsonb(v_order.amount_krw)
    or (v_status = 'DONE' and p_snapshot->'balanceAmount' is distinct from to_jsonb(v_order.amount_krw))
  then
    raise exception 'INVALID_TOSS_SNAPSHOT';
  end if;

  -- All payment mutations take the owner's wallet lock before the payment lock.
  perform public.ensure_wallet_for_user(v_order.user_id);
  select * into strict v_wallet
  from public.wallets
  where user_id = v_order.user_id
  for update;

  select * into v_payment
  from public.payments
  where order_id = v_order_id
  for update;
  if found then
    if v_payment.user_id <> v_order.user_id
      or v_payment.payment_key is distinct from v_payment_key
      or v_payment.amount_krw <> v_order.amount_krw
    then
      raise exception 'PAYMENT_ORDER_MISMATCH';
    end if;
    v_already_processed := true;
    if v_status = 'CANCELED' and v_payment.status <> 'CANCELED' then
      if v_payment.status in ('DONE', 'PARTIAL_CANCELED') then
        v_debit := least(v_wallet.balance_seconds, v_payment.credited_seconds);
        -- Fence only existing holds, which may still be refunded. Time already
        -- charged from those holds, or spent before the cancellation, creates no
        -- liability against later purchases.
        with available_holds as (
          select id, held_seconds - toss_cancel_fenced_seconds as capacity,
                 coalesce(sum(held_seconds - toss_cancel_fenced_seconds) over (
                   order by started_at, id rows between unbounded preceding and 1 preceding
                 ), 0) as earlier_capacity
          from public.live_session_holds
          where user_id = v_order.user_id and status = 'held'
            and held_seconds > toss_cancel_fenced_seconds
        ), fenced_holds as (
          update public.live_session_holds h
          set toss_cancel_fenced_seconds = h.toss_cancel_fenced_seconds +
            least(a.capacity, v_payment.credited_seconds - v_debit - a.earlier_capacity)::integer
          from available_holds a
          where h.id = a.id and v_payment.credited_seconds - v_debit > a.earlier_capacity
          returning least(a.capacity, v_payment.credited_seconds - v_debit - a.earlier_capacity) as added
        )
        select coalesce(sum(added), 0)::integer into v_fenced from fenced_holds;

        update public.wallets
        set balance_seconds = balance_seconds - v_debit,
            total_purchased_seconds = greatest(0, total_purchased_seconds - v_payment.credited_seconds),
            updated_at = now()
        where user_id = v_order.user_id
        returning * into v_wallet;

        insert into public.usage_ledger (
          user_id, entry_type, delta_seconds, balance_after_seconds, reference_id, metadata
        ) values (
          v_order.user_id, 'payment_cancel_debit', -v_debit, v_wallet.balance_seconds,
          v_order_id, jsonb_build_object('source', 'toss_cancel', 'heldSecondsFenced', v_fenced)
        );
      end if;

      update public.payments
      set status = 'CANCELED', raw_response = v_receipt, updated_at = now()
      where id = v_payment.id
      returning * into v_payment;
    end if;
  else
    -- Record verified cancellation ahead of an in-flight approval without
    -- crediting the wallet. A later DONE snapshot cannot reopen this payment.
    insert into public.payments (
      user_id, order_id, payment_key, plan_id, amount_krw, credited_seconds,
      status, method, approved_at, raw_response
    ) values (
      v_order.user_id, v_order_id, v_payment_key, v_order.plan_id,
      v_order.amount_krw, v_order.credited_seconds, v_status, p_snapshot->>'method',
      (p_snapshot->>'approvedAt')::timestamptz, v_receipt
    ) returning * into v_payment;

    if v_status = 'DONE' then
      update public.wallets
      set balance_seconds = balance_seconds + v_order.credited_seconds,
          total_purchased_seconds = total_purchased_seconds + v_order.credited_seconds,
          updated_at = now()
      where user_id = v_order.user_id
      returning * into v_wallet;

      insert into public.usage_ledger (
        user_id, entry_type, delta_seconds, balance_after_seconds, reference_id, metadata
      ) values (
        v_order.user_id, 'purchase', v_order.credited_seconds, v_wallet.balance_seconds,
        v_order_id, jsonb_build_object('planId', v_order.plan_id, 'amountKrw', v_order.amount_krw)
      );
    end if;
  end if;

  return jsonb_build_object(
    'found', true, 'status', v_payment.status, 'alreadyProcessed', v_already_processed,
    'orderId', v_order_id, 'planId', v_payment.plan_id, 'orderName', v_order.order_name,
    'creditedSeconds', v_payment.credited_seconds, 'balanceSeconds', v_wallet.balance_seconds
  );
end;
$$;

create function public.reserve_toss_refund(p_user_id uuid, p_payment_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_wallet public.wallets%rowtype;
  v_payment public.payments%rowtype;
  v_paid_at timestamptz;
  v_debited_seconds integer;
begin
  select * into v_wallet from public.wallets where user_id = p_user_id for update;
  if not found then
    raise exception 'PAYMENT_NOT_FOUND';
  end if;
  select * into v_payment
  from public.payments
  where id = p_payment_id and user_id = p_user_id
  for update;
  if not found then
    raise exception 'PAYMENT_NOT_FOUND';
  end if;
  if v_payment.status not in ('DONE', 'REFUND_PENDING', 'CANCELED')
    or coalesce(v_payment.payment_key, '') = ''
  then
    raise exception 'PAYMENT_NOT_REFUNDABLE';
  end if;

  if v_payment.status = 'DONE' then
    v_paid_at := coalesce(v_payment.approved_at, v_payment.created_at);
    if v_paid_at < now() - interval '7 days' then
      raise exception 'REFUND_WINDOW_EXPIRED';
    end if;
    if exists (
      select 1 from public.live_session_holds
      where user_id = p_user_id and status = 'held'
    ) then
      raise exception 'ACTIVE_SESSION_EXISTS';
    end if;
    if exists (
      select 1 from public.live_session_holds
      where user_id = p_user_id and charged_seconds > 0 and started_at >= v_paid_at
    ) then
      raise exception 'ALREADY_USED';
    end if;
    if v_wallet.balance_seconds < v_payment.credited_seconds then
      raise exception 'INSUFFICIENT_UNUSED_BALANCE';
    end if;

    update public.payments
    set status = 'REFUND_PENDING',
        refund_attempt_id = gen_random_uuid(),
        refund_pending_since = coalesce(refund_pending_since, now()),
        updated_at = now()
    where id = v_payment.id
    returning * into v_payment;

    update public.wallets
    set balance_seconds = balance_seconds - v_payment.credited_seconds,
        total_purchased_seconds = greatest(0, total_purchased_seconds - v_payment.credited_seconds),
        updated_at = now()
    where user_id = p_user_id
    returning * into v_wallet;

    insert into public.usage_ledger (
      user_id, entry_type, delta_seconds, balance_after_seconds, reference_id, metadata
    ) values (
      p_user_id, 'payment_cancel_debit', -v_payment.credited_seconds, v_wallet.balance_seconds,
      v_payment.order_id, jsonb_build_object('source', 'self_refund')
    );
  end if;

  select -delta_seconds into v_debited_seconds
  from public.usage_ledger
  where user_id = p_user_id and entry_type = 'payment_cancel_debit' and reference_id = v_payment.order_id;

  return jsonb_build_object(
    'status', v_payment.status, 'attemptId', v_payment.refund_attempt_id,
    'orderId', v_payment.order_id, 'paymentKey', v_payment.payment_key,
    'amountKrw', v_payment.amount_krw, 'debitedSeconds', coalesce(v_debited_seconds, 0),
    'balanceSeconds', v_wallet.balance_seconds,
    'canReplay', coalesce(v_payment.refund_pending_since > now() - interval '14 days', false)
  );
end;
$$;

-- A definitive provider rejection plus a fresh unchanged balance is required
-- before the Edge Function may release a reservation.
create function public.release_rejected_toss_refund(
  p_user_id uuid, p_payment_id uuid, p_attempt_id uuid, p_snapshot jsonb
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_payment public.payments%rowtype;
begin
  perform 1 from public.wallets where user_id = p_user_id for update;
  if not found then
    raise exception 'PAYMENT_NOT_FOUND';
  end if;
  select * into strict v_payment from public.payments
  where id = p_payment_id and user_id = p_user_id for update;

  if v_payment.status <> 'REFUND_PENDING'
    or p_attempt_id is null or v_payment.refund_attempt_id is distinct from p_attempt_id
  then
    return v_payment.status;
  end if;
  if p_snapshot->>'status' is distinct from 'DONE'
    or p_snapshot->>'currency' is distinct from 'KRW'
    or p_snapshot->>'paymentKey' is distinct from v_payment.payment_key
    or p_snapshot->>'orderId' is distinct from v_payment.order_id
    or p_snapshot->'totalAmount' is distinct from to_jsonb(v_payment.amount_krw)
    or p_snapshot->'balanceAmount' is distinct from to_jsonb(v_payment.amount_krw)
  then
    raise exception 'INVALID_TOSS_SNAPSHOT';
  end if;

  delete from public.usage_ledger
  where user_id = p_user_id and entry_type = 'payment_cancel_debit'
    and reference_id = v_payment.order_id and metadata->>'source' = 'self_refund'
    and delta_seconds = -v_payment.credited_seconds;
  if not found then
    raise exception 'REFUND_RESERVATION_MISSING';
  end if;

  update public.payments
  set status = 'DONE', refund_attempt_id = null, updated_at = now()
  where id = p_payment_id;
  update public.wallets
  set balance_seconds = balance_seconds + v_payment.credited_seconds,
      total_purchased_seconds = total_purchased_seconds + v_payment.credited_seconds,
      updated_at = now()
  where user_id = p_user_id;
  return 'RELEASED';
end;
$$;

revoke execute on function public.credit_toss_payment(uuid, text, text, text, integer, integer, text, timestamptz, jsonb)
  from public, anon, authenticated, service_role;
revoke execute on function public.cancel_toss_payment(text, jsonb) from public, anon, authenticated, service_role;
revoke execute on function public.prepare_self_refund_payment(uuid, uuid) from public, anon, authenticated, service_role;
revoke execute on function public.rollback_self_refund_payment(uuid) from public, anon, authenticated, service_role;
revoke execute on function public.finalize_self_refund_payment(uuid, jsonb) from public, anon, authenticated, service_role;

revoke all on function public.apply_verified_toss_payment(jsonb, uuid) from public, anon, authenticated;
revoke all on function public.reserve_toss_refund(uuid, uuid) from public, anon, authenticated;
revoke all on function public.release_rejected_toss_refund(uuid, uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.apply_verified_toss_payment(jsonb, uuid) to service_role;
grant execute on function public.reserve_toss_refund(uuid, uuid) to service_role;
grant execute on function public.release_rejected_toss_refund(uuid, uuid, uuid, jsonb) to service_role;

notify pgrst, 'reload schema';
