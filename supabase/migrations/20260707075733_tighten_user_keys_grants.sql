revoke all privileges on table public.user_keys from anon;
revoke all privileges on table public.user_keys from authenticated;
revoke all privileges on table public.user_keys from service_role;

grant select, insert, update, delete on table public.user_keys to authenticated;
grant select, insert, update, delete on table public.user_keys to service_role;
;
