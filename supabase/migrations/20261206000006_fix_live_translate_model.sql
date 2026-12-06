-- ============================================================================
-- Fix Live Translate Model ID (gemini-3.5-live-translate-preview) & Refund Erroneous Test Deduction
-- Migration: 20261206000006_fix_live_translate_model.sql
-- ============================================================================

alter table public.service_config
  alter column live_model set default 'gemini-3.5-live-translate-preview';

update public.service_config
set
  live_model = 'gemini-3.5-live-translate-preview',
  updated_at = now()
where id = 1
  and live_model in ('gemini-4-live-translate', 'models/gemini-4-live-translate');

do $$
declare
  v_user_id uuid := '74f65510-68e6-46fb-8907-3a42c5cff893';
  v_refund integer := 285;
  v_wallet public.wallets%rowtype;
  v_new_balance integer;
begin
  if exists (
    select 1
    from public.usage_ledger
    where entry_type = 'admin_adjust'
      and reference_id = 'refund_v024_live_model_fix_74f65510'
  ) then
    return;
  end if;

  select * into v_wallet
  from public.wallets
  where user_id = v_user_id
  for update;

  if not found then
    return;
  end if;

  v_new_balance := v_wallet.balance_seconds + v_refund;

  update public.wallets
  set
    balance_seconds = v_new_balance,
    total_used_seconds = greatest(0, total_used_seconds - v_refund),
    updated_at = now()
  where user_id = v_user_id;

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
    'admin_adjust',
    v_refund,
    v_new_balance,
    'refund_v024_live_model_fix_74f65510',
    jsonb_build_object(
      'reason', 'v0.2.4 live_model 설정(gemini-4-live-translate) 오류로 인한 미동작 테스트 시간 환불 (+285초)',
      'refundSeconds', v_refund
    )
  )
  on conflict (entry_type, reference_id) do nothing;
end;
$$;
