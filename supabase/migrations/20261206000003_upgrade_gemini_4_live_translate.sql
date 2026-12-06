-- ============================================================================
-- Upgrade Default Live Translation Model to Gemini 4 Live Translate (2026-12-03 GA)
-- Migration: 20261206000003_upgrade_gemini_4_live_translate.sql
-- ============================================================================

alter table public.service_config
  alter column live_model set default 'gemini-4-live-translate';

update public.service_config
set
  live_model = 'gemini-4-live-translate',
  updated_at = now()
where id = 1
  and live_model = 'gemini-3.5-live-translate-preview';
