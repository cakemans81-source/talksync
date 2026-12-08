-- Unbound tickets created during rollout cannot be consumed by the new endpoint.
alter table public.desktop_auth_handoffs
  add column device_challenge text check (device_challenge ~ '^[0-9a-f]{64}$');

-- New clients use a non-exportable per-account device key. Preserve the historical
-- data for an owner-approved retention decision while cutting off old client access.
revoke all privileges on table public.user_keys from public, anon, authenticated, service_role;
