-- Execute once in the SQL Editor of YOUR private Supabase project.
create table if not exists public.grim_kv (
  key text primary key,
  data jsonb not null,
  version uuid not null
);
alter table public.grim_kv enable row level security;
revoke all on table public.grim_kv from public, anon, authenticated;
grant usage on schema public to service_role;
grant select, insert, update, delete on table public.grim_kv to service_role;
notify pgrst, 'reload schema';
