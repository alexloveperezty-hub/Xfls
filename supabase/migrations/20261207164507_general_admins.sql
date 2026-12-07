-- General admins vs account managers.
-- Every admin can still view and manage every account (admin_list_accounts and the
-- admin_* functions check assert_admin only). What changes is who gets users ASSIGNED:
-- only admins with is_manager = true. A "general admin" (is_manager = false) is never
-- auto-assigned, never picks up unassigned users, and can't be picked as a manager.

alter table public.admins
  add column if not exists is_manager boolean not null default true;

-- New sign-ups go to the account manager with the fewest users (none if there are no managers).
create or replace function public.assign_account_manager() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.account_manager_id is null then
    select a.user_id into new.account_manager_id
    from public.admins a
    left join public.profiles p on p.account_manager_id = a.user_id
    where a.user_id <> new.id and a.is_manager
    group by a.user_id, a.created_at
    order by count(p.id), a.created_at
    limit 1;
  end if;
  return new;
end $$;

-- A new account manager picks up everyone who has no manager yet. General admins don't.
create or replace function public.admin_takes_unassigned() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.is_manager then
    update public.profiles set account_manager_id = new.user_id
     where account_manager_id is null and id <> new.user_id
       and id not in (select user_id from public.admins);
  end if;
  return new;
end $$;

create or replace function public.admin_assign_manager(p_user uuid, p_manager uuid)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.assert_admin();
  if not exists (select 1 from public.profiles where id = p_user) then raise exception 'User not found'; end if;
  if p_manager is not null and not exists (select 1 from public.admins where user_id = p_manager and is_manager) then
    raise exception 'That admin is not an account manager.';
  end if;
  update public.profiles set account_manager_id = p_manager, updated_at = now() where id = p_user;
end $$;

-- Turn an admin into a general admin (p_on = false) or an account manager (p_on = true).
-- Turning it off hands their users to the remaining managers (fewest users first),
-- or leaves them unassigned if there are none. Turning it on picks up unassigned users.
create or replace function public.admin_set_is_manager(p_user uuid, p_on boolean)
returns int
language plpgsql security definer set search_path = '' as $$
declare r record; m uuid; n int := 0;
begin
  perform public.assert_admin();
  if not exists (select 1 from public.admins where user_id = p_user) then raise exception 'That person is not an admin.'; end if;
  update public.admins set is_manager = coalesce(p_on, false) where user_id = p_user;

  if coalesce(p_on, false) then
    update public.profiles set account_manager_id = p_user, updated_at = now()
     where account_manager_id is null and id <> p_user and id not in (select user_id from public.admins);
    get diagnostics n = row_count;
  else
    for r in select id from public.profiles where account_manager_id = p_user order by created_at loop
      select a.user_id into m
      from public.admins a left join public.profiles p on p.account_manager_id = a.user_id
      where a.is_manager and a.user_id <> r.id
      group by a.user_id, a.created_at order by count(p.id), a.created_at limit 1;
      update public.profiles set account_manager_id = m, updated_at = now() where id = r.id;   -- m is null when no managers remain
      n := n + 1;
    end loop;
  end if;
  return n;
end $$;
revoke execute on function public.admin_set_is_manager(uuid, boolean) from public, anon;
grant execute on function public.admin_set_is_manager(uuid, boolean) to authenticated;

-- Admin list now says who is a manager.
drop function if exists public.admin_list_admins();
create function public.admin_list_admins()
returns table (user_id uuid, email text, name text, display_name text, contact text, managed int, is_manager boolean)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.assert_admin();
  return query
  select a.user_id, p.email,
         coalesce(nullif(a.display_name, ''), nullif(p.display_name, ''), split_part(p.email, '@', 1)),
         a.display_name, a.contact,
         (select count(*)::int from public.profiles x where x.account_manager_id = a.user_id),
         a.is_manager
  from public.admins a join public.profiles p on p.id = a.user_id
  order by a.created_at;
end $$;
revoke execute on function public.admin_list_admins() from public, anon;
grant execute on function public.admin_list_admins() to authenticated;
