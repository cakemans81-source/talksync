-- Run after all migrations against a disposable PostgreSQL database.
begin;

do $$
declare
  owner_id uuid := gen_random_uuid();
  other_id uuid := gen_random_uuid();
  checkout public.toss_checkout_orders%rowtype;
  snapshot jsonb;
  canceled jsonb;
  outcome jsonb;
  reservation jsonb;
  original_attempt uuid;
  payment_id uuid;
  hold_id uuid;
begin
  insert into auth.users (id) values (owner_id), (other_id);
  update public.wallets set balance_seconds = 0, total_purchased_seconds = 0
    where user_id in (owner_id, other_id);
  assert not has_table_privilege('authenticated', 'public.toss_checkout_orders', 'SELECT');
  assert not has_table_privilege('service_role', 'public.toss_checkout_orders', 'UPDATE');
  assert not has_function_privilege('anon', 'public.apply_verified_toss_payment(jsonb,uuid)', 'EXECUTE');
  assert not has_function_privilege('service_role',
    'public.credit_toss_payment(uuid,text,text,text,integer,integer,text,timestamptz,jsonb)', 'EXECUTE');

  insert into public.toss_checkout_orders (user_id, plan_id, order_name, amount_krw, credited_seconds)
  values (owner_id, 'pass_2h', 'Time pass', 9900, 7200) returning * into checkout;
  assert checkout.order_id ~ '^[A-Za-z0-9_=-]{6,64}$';
  snapshot := jsonb_build_object(
    'orderId', checkout.order_id, 'paymentKey', 'synthetic_payment_1', 'approvedAt', now(),
    'currency', 'KRW', 'totalAmount', 9900, 'balanceAmount', 9900, 'status', 'DONE'
  );
  canceled := snapshot || '{"status":"CANCELED","balanceAmount":0}'::jsonb;

  assert public.apply_verified_toss_payment(snapshot, other_id) = '{"found":false}'::jsonb;
  assert public.apply_verified_toss_payment(snapshot || '{"orderId":"unknown_order"}', owner_id) = '{"found":false}'::jsonb;
  begin
    perform public.apply_verified_toss_payment(snapshot || '{"totalAmount":1}', owner_id);
    raise exception 'invalid amount was accepted';
  exception when raise_exception then
    if sqlerrm <> 'INVALID_TOSS_SNAPSHOT' then raise; end if;
  end;
  outcome := public.apply_verified_toss_payment(snapshot, owner_id);
  assert (outcome->>'balanceSeconds')::int = 7200 and outcome->>'alreadyProcessed' = 'false';
  assert public.apply_verified_toss_payment(snapshot, null)->>'alreadyProcessed' = 'true';
  select id into strict payment_id from public.payments where order_id = checkout.order_id;
  begin
    perform public.reserve_toss_refund(other_id, payment_id);
    raise exception 'incorrect owner was accepted';
  exception when raise_exception then
    if sqlerrm <> 'PAYMENT_NOT_FOUND' then raise; end if;
  end;

  reservation := public.reserve_toss_refund(owner_id, payment_id);
  original_attempt := (reservation->>'attemptId')::uuid;
  assert reservation->>'status' = 'REFUND_PENDING' and (reservation->>'balanceSeconds')::int = 0;
  assert public.reserve_toss_refund(owner_id, payment_id)->>'attemptId' = original_attempt::text;
  assert public.apply_verified_toss_payment(snapshot, owner_id)->>'status' = 'REFUND_PENDING';
  assert public.release_rejected_toss_refund(owner_id, payment_id, original_attempt, snapshot) = 'RELEASED';
  assert (select balance_seconds from public.wallets where user_id = owner_id) = 7200;
  reservation := public.reserve_toss_refund(owner_id, payment_id);
  assert reservation->>'attemptId' <> original_attempt::text;
  assert public.release_rejected_toss_refund(owner_id, payment_id, original_attempt, snapshot) = 'REFUND_PENDING';

  assert public.apply_verified_toss_payment(canceled, null)->>'status' = 'CANCELED';
  assert public.apply_verified_toss_payment(canceled, owner_id)->>'status' = 'CANCELED';
  assert public.release_rejected_toss_refund(owner_id, payment_id, (reservation->>'attemptId')::uuid, snapshot) = 'CANCELED';
  assert public.apply_verified_toss_payment(snapshot, owner_id)->>'status' = 'CANCELED';
  assert (select balance_seconds from public.wallets where user_id = owner_id) = 0;
  assert (select count(*) from public.usage_ledger where reference_id = checkout.order_id) = 2;

  insert into public.toss_checkout_orders (user_id, plan_id, order_name, amount_krw, credited_seconds)
  values (owner_id, 'pass_2h', 'Time pass', 9900, 7200) returning * into checkout;
  snapshot := snapshot || jsonb_build_object('orderId', checkout.order_id, 'paymentKey', 'synthetic_payment_2');
  canceled := snapshot || '{"status":"CANCELED","balanceAmount":0}'::jsonb;
  assert public.apply_verified_toss_payment(canceled, null)->>'status' = 'CANCELED';
  assert public.apply_verified_toss_payment(snapshot, owner_id)->>'status' = 'CANCELED';
  assert not exists (select 1 from public.usage_ledger where reference_id = checkout.order_id);

  insert into public.toss_checkout_orders (user_id, plan_id, order_name, amount_krw, credited_seconds)
  values (owner_id, 'pass_2h', 'Time pass', 9900, 7200) returning * into checkout;
  snapshot := snapshot || jsonb_build_object('orderId', checkout.order_id, 'paymentKey', 'synthetic_payment_3');
  canceled := snapshot || '{"status":"CANCELED","balanceAmount":0}'::jsonb;
  perform public.apply_verified_toss_payment(snapshot, owner_id);
  -- Model already used time with a 300-second hold still able to return unused time.
  update public.wallets set balance_seconds = 100 where user_id = owner_id;
  insert into public.live_session_holds (user_id, session_group_id, held_seconds, expires_at)
  values (owner_id, 'synthetic_session', 300, now() + interval '5 minutes')
  returning id into hold_id;
  perform public.apply_verified_toss_payment(canceled, null);
  perform public.apply_verified_toss_payment(canceled, null);
  assert (select toss_cancel_fenced_seconds from public.live_session_holds where id = hold_id) = 300;
  outcome := public.settle_live_hold(owner_id, hold_id, true, true);
  assert (outcome->>'balanceSeconds')::int = 0;
  assert (select balance_seconds from public.wallets where user_id = owner_id) = 0;
  assert (select balance_seconds from public.wallets where user_id = other_id) = 0;

  insert into public.toss_checkout_orders (user_id, plan_id, order_name, amount_krw, credited_seconds)
  values (owner_id, 'pass_2h', 'Time pass', 9900, 7200) returning * into checkout;
  snapshot := snapshot || jsonb_build_object('orderId', checkout.order_id, 'paymentKey', 'synthetic_payment_4');
  assert (public.apply_verified_toss_payment(snapshot, owner_id)->>'balanceSeconds')::int = 7200;
end;
$$;

rollback;
