create table if not exists public.user_keys (
  user_id uuid primary key references auth.users(id) on delete cascade,
  encrypted_gemini_key text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.user_keys is 'Stores each authenticated user''s locally encrypted Gemini API key for TalkSync BYOK.';
comment on column public.user_keys.user_id is 'Owner user id from auth.users; also the primary key for one row per user.';
comment on column public.user_keys.encrypted_gemini_key is 'Client-side encrypted Gemini API key ciphertext. Never stores plaintext API keys.';

grant select, insert, update, delete on table public.user_keys to authenticated;

alter table public.user_keys enable row level security;
alter table public.user_keys force row level security;

drop policy if exists "Users can read their own key" on public.user_keys;
create policy "Users can read their own key"
on public.user_keys
for select
to authenticated
using ((select auth.uid()) = user_id);

drop policy if exists "Users can insert their own key" on public.user_keys;
create policy "Users can insert their own key"
on public.user_keys
for insert
to authenticated
with check ((select auth.uid()) = user_id);

drop policy if exists "Users can update their own key" on public.user_keys;
create policy "Users can update their own key"
on public.user_keys
for update
to authenticated
using ((select auth.uid()) = user_id)
with check ((select auth.uid()) = user_id);

drop policy if exists "Users can delete their own key" on public.user_keys;
create policy "Users can delete their own key"
on public.user_keys
for delete
to authenticated
using ((select auth.uid()) = user_id);
;
