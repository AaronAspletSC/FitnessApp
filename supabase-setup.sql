-- Lift Log sync: run this once in your Supabase project
-- (Dashboard -> SQL Editor -> New query -> paste -> Run).
--
-- It creates one table that holds a snapshot per profile, and two functions
-- the app calls. The table itself is locked (row level security with no
-- policies), so data can only be read or written by someone who knows your
-- private sync code, which the app generates and puts in the invite code.

create table if not exists public.liftlog_sync (
  space      text        not null,
  user_id    text        not null,
  data       jsonb       not null,
  version    bigint      not null default 1,
  updated_at timestamptz not null default now(),
  primary key (space, user_id)
);

alter table public.liftlog_sync enable row level security;
revoke all on public.liftlog_sync from anon, authenticated;

create or replace function public.liftlog_pull(p_space text, p_user text)
returns table (data jsonb, version bigint)
language sql
security definer
set search_path = public
as $$
  select s.data, s.version
  from public.liftlog_sync s
  where s.space = p_space and s.user_id = p_user;
$$;

create or replace function public.liftlog_push(p_space text, p_user text, p_data jsonb, p_version bigint)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v bigint;
begin
  -- Basic guards: a long sync code, a known profile, and a sane size (about 8 MB).
  if length(p_space) < 20 or p_user not in ('keely', 'aaron') or length(p_data::text) > 8000000 then
    return -2;
  end if;

  if p_version = 0 then
    insert into public.liftlog_sync as s (space, user_id, data)
    values (p_space, p_user, p_data)
    on conflict do nothing
    returning s.version into v;
    return coalesce(v, -1);
  end if;

  -- Only save if nobody else saved since this phone last read (otherwise -1, and the app re-merges).
  update public.liftlog_sync s
     set data = p_data, version = s.version + 1, updated_at = now()
   where s.space = p_space and s.user_id = p_user and s.version = p_version
  returning s.version into v;
  return coalesce(v, -1);
end;
$$;

revoke all on function public.liftlog_pull(text, text) from public;
revoke all on function public.liftlog_push(text, text, jsonb, bigint) from public;
grant execute on function public.liftlog_pull(text, text) to anon, authenticated;
grant execute on function public.liftlog_push(text, text, jsonb, bigint) to anon, authenticated;
