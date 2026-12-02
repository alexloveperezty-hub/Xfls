-- Account plans: Bronze, Silver, Gold, Premium, VIP Trading Ultimate.
-- They are one-time funding plans: no billing period, no end date.
-- Replaces the old subscription plans (starter, pro, elite, vip desk, lifetime).

-- Move anyone on an old plan to the closest new one
alter table public.profiles drop constraint if exists profiles_plan_check;
update public.profiles set plan = case plan
    when 'starter'  then 'bronze'
    when 'pro'      then 'silver'
    when 'elite'    then 'gold'
    when 'lifetime' then 'premium'
    else plan end,
  billing_period = case when plan in ('starter','pro','elite','vip','lifetime') then 'once' else billing_period end,
  current_period_end = case when plan in ('starter','pro','elite','vip','lifetime') then null else current_period_end end
where plan in ('starter','pro','elite','vip','lifetime');
update public.profiles set intended_plan = case intended_plan
    when 'starter' then 'bronze' when 'pro' then 'silver' when 'elite' then 'gold' when 'lifetime' then 'premium'
    else intended_plan end
where intended_plan in ('starter','pro','elite','lifetime');

alter table public.profiles add constraint profiles_plan_check
  check (plan in ('none','trial','bronze','silver','gold','premium','vip'));

-- Admins set plans by hand
create or replace function public.admin_set_plan(p_user uuid, p_plan text, p_period text default null, p_until timestamptz default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.assert_admin();
  if not exists (select 1 from public.profiles where id = p_user) then raise exception 'User not found'; end if;
  if p_plan is null or p_plan not in ('none','trial','bronze','silver','gold','premium','vip') then raise exception 'Unknown plan'; end if;
  if p_until is not null and p_until <= now() then raise exception 'The end date must be in the future'; end if;

  if p_plan = 'none' then
    update public.profiles set plan = 'none', plan_status = 'none', billing_period = null, current_period_end = null,
           trial_ends_at = least(coalesce(trial_ends_at, now()), now()), updated_at = now() where id = p_user;
  elsif p_plan = 'trial' then
    update public.profiles set plan = 'trial', plan_status = 'trialing', billing_period = null, current_period_end = null,
           trial_ends_at = coalesce(p_until, now() + interval '7 days'), updated_at = now() where id = p_user;
  else
    update public.profiles set plan = p_plan, plan_status = 'active', billing_period = 'once', current_period_end = null,
           updated_at = now() where id = p_user;
  end if;
end $$;

-- Remember the plan picked at sign-up (new plan names)
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, email, display_name, intended_plan, plan, plan_status, trial_ends_at)
  values (
    new.id,
    new.email,
    nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''),
    case when new.raw_user_meta_data ->> 'intended_plan' in ('bronze','silver','gold','premium','vip')
         then new.raw_user_meta_data ->> 'intended_plan' end,
    'trial', 'trialing', now() + interval '7 days'
  );
  return new;
end $$;

revoke execute on function public.handle_new_user() from public, anon, authenticated;
