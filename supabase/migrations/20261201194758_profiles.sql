-- Bullcrest Trade: accounts (design.md §5.1–5.3)
-- Creates a profile row for every new auth user, with a 7-day trial.
-- Users can read and edit their own profile, but never their plan or billing columns.

create table if not exists public.profiles (
  id                     uuid primary key references auth.users(id) on delete cascade,
  email                  text not null,
  display_name           text,
  intended_plan          text,
  plan                   text not null default 'trial'
                           check (plan in ('none','trial','starter','pro','elite','vip','lifetime')),
  plan_status            text not null default 'trialing'
                           check (plan_status in ('trialing','active','past_due','canceled','none')),
  billing_period         text check (billing_period in ('m','q','y','once')),
  trial_ends_at          timestamptz,
  current_period_end     timestamptz,
  stripe_customer_id     text unique,
  stripe_subscription_id text unique,
  alert_email            boolean not null default true,
  alert_push             boolean not null default false,
  markets                text[] not null default '{forex}',
  telegram_chat_id       text,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now()
);

alter table public.profiles enable row level security;

drop policy if exists "read own profile" on public.profiles;
create policy "read own profile" on public.profiles
  for select to authenticated using (id = (select auth.uid()));

drop policy if exists "update own profile" on public.profiles;
create policy "update own profile" on public.profiles
  for update to authenticated using (id = (select auth.uid())) with check (id = (select auth.uid()));

-- Column privileges: RLS limits rows, this limits columns.
revoke insert, update, delete on public.profiles from anon, authenticated;
grant select on public.profiles to authenticated;
grant update (display_name, alert_email, alert_push, markets, updated_at) on public.profiles to authenticated;

-- Profile row on sign-up
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, email, display_name, intended_plan, plan, plan_status, trial_ends_at)
  values (
    new.id,
    new.email,
    nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''),
    case when new.raw_user_meta_data ->> 'intended_plan' in ('starter','pro','elite','vip','lifetime')
         then new.raw_user_meta_data ->> 'intended_plan' end,
    'trial', 'trialing', now() + interval '7 days'
  );
  return new;
end $$;

revoke execute on function public.handle_new_user() from public, anon, authenticated;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Keep email in sync if the user changes it
create or replace function public.handle_user_email_change() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.profiles set email = new.email, updated_at = now() where id = new.id;
  return new;
end $$;

revoke execute on function public.handle_user_email_change() from public, anon, authenticated;

drop trigger if exists on_auth_user_email_changed on auth.users;
create trigger on_auth_user_email_changed
  after update of email on auth.users
  for each row when (old.email is distinct from new.email)
  execute function public.handle_user_email_change();
