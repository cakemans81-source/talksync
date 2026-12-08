-- Minimal auth schema for the disposable PostgreSQL cluster on the CI runner.
create role anon;
create role authenticated;
create role service_role bypassrls;
create schema auth;
create schema extensions;
create extension pgcrypto with schema extensions;
grant usage on schema public, auth, extensions to anon, authenticated, service_role;
create table auth.users (
  id uuid primary key, email text, created_at timestamptz default now(), deleted_at timestamptz,
  last_sign_in_at timestamptz, raw_app_meta_data jsonb
);
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
