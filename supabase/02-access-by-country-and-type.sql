-- Contract Register: access by country, contract type and service family.
-- Run once in Supabase: SQL Editor > New query > paste this whole file > Run.
-- Safe to run again.
--
-- For each person the administrator can limit (in the app, Users button):
--   countries  : e.g. {Brazil,Uruguay}            empty = all countries
--   categories : e.g. {charter} or {service}      empty = all contract types
--   services   : e.g. {bunkering,agency}          empty = all service families
-- Administrators always see everything.

alter table public.profiles add column if not exists countries text[];
alter table public.profiles add column if not exists categories text[];
alter table public.profiles add column if not exists services text[];

-- true when the person signed in may see this contract
create or replace function public.can_see(d jsonb) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((
    select case when p.role = 'admin' then true else
      (coalesce(cardinality(p.countries), 0) = 0 or (d ->> 'country') = any (p.countries))
      and (coalesce(cardinality(p.categories), 0) = 0 or (d ->> 'category') = any (p.categories))
      and (coalesce(cardinality(p.services), 0) = 0
           or coalesce(d ->> 'category', '') <> 'service'
           or exists (select 1 from jsonb_array_elements_text(coalesce(d -> 'services', '[]'::jsonb)) s(v)
                      where s.v = any (p.services)))
    end
    from public.profiles p where p.id = auth.uid()
  ), false)
$$;
grant execute on function public.can_see(jsonb) to authenticated;

drop policy if exists "members read contracts" on public.contracts;
create policy "members read contracts" on public.contracts
  for select to authenticated using (public.can_see(doc));

drop policy if exists "editors add contracts" on public.contracts;
create policy "editors add contracts" on public.contracts
  for insert to authenticated
  with check (public.my_role() in ('admin', 'editor') and public.can_see(doc));

drop policy if exists "editors change contracts" on public.contracts;
create policy "editors change contracts" on public.contracts
  for update to authenticated
  using (public.my_role() in ('admin', 'editor') and public.can_see(doc))
  with check (public.my_role() in ('admin', 'editor') and public.can_see(doc));
