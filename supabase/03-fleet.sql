-- Contract Register: Fleet (vessels, barges, tugs) and their documents.
-- Run once in Supabase: SQL Editor > New query > paste this whole file > Run.
-- Safe to run again.

-- Who may see the fleet: administrators always; others unless the
-- administrator unticks "Fleet" for them in the app (Users button).
alter table public.profiles add column if not exists fleet boolean;

create or replace function public.can_see_fleet() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select p.role = 'admin' or coalesce(p.fleet, true)
                   from public.profiles p where p.id = auth.uid()), false)
$$;
grant execute on function public.can_see_fleet() to authenticated;

-- One row per vessel; "doc" holds its details, every document and its change log.
create table if not exists public.vessels (
  id text primary key,
  doc jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid()
);

-- Same safety net as contracts: every saved state is copied to contract_history.
drop trigger if exists vessels_history on public.vessels;
create trigger vessels_history
  before insert or update or delete on public.vessels
  for each row execute function public.log_contract_change();

alter table public.vessels enable row level security;
drop policy if exists "fleet read" on public.vessels;
create policy "fleet read" on public.vessels
  for select to authenticated using (public.can_see_fleet());
drop policy if exists "fleet add" on public.vessels;
create policy "fleet add" on public.vessels
  for insert to authenticated
  with check (public.my_role() in ('admin', 'editor') and public.can_see_fleet());
drop policy if exists "fleet change" on public.vessels;
create policy "fleet change" on public.vessels
  for update to authenticated
  using (public.my_role() in ('admin', 'editor') and public.can_see_fleet())
  with check (public.my_role() in ('admin', 'editor') and public.can_see_fleet());
drop policy if exists "fleet delete" on public.vessels;
create policy "fleet delete" on public.vessels
  for delete to authenticated using (public.my_role() = 'admin');

grant select, insert, update, delete on public.vessels to authenticated;
grant all on public.vessels to service_role;

do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'vessels') then
    alter publication supabase_realtime add table public.vessels;
  end if;
end $$;
