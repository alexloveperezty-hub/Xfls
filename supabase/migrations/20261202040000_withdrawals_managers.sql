-- Demo withdrawals, account managers, and funding fixes.
-- DEMO BUILD: withdrawals are simulated. Nothing is sent to any wallet; the
-- balance is reduced by a 'withdrawal' row in the practice_funding ledger.

-- ======================================================================
-- Fixes
-- ======================================================================

-- Amounts that round to $0.00 get a clear message instead of a constraint error.
create or replace function public.admin_fund(p_user uuid, p_amount numeric, p_note text default null)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.assert_admin();
  if p_amount is null or round(p_amount, 2) = 0 then raise exception 'Enter an amount of at least $0.01.'; end if;
  if abs(p_amount) > 100000000 then raise exception 'Enter an amount up to 100,000,000.'; end if;
  if not exists (select 1 from public.profiles where id = p_user) then raise exception 'User not found'; end if;
  insert into public.practice_accounts (user_id) values (p_user) on conflict do nothing;
  insert into public.practice_funding (user_id, amount, kind, note, created_by)
  values (p_user, round(p_amount, 2), case when p_amount > 0 then 'credit' else 'debit' end, nullif(left(trim(p_note), 200), ''), (select auth.uid()));
end $$;

create or replace function public.admin_fund_all(p_amount numeric, p_note text default null)
returns int
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  perform public.assert_admin();
  if p_amount is null or round(p_amount, 2) <= 0 then raise exception 'Enter an amount of at least $0.01.'; end if;
  if p_amount > 100000000 then raise exception 'Enter an amount up to 100,000,000.'; end if;
  insert into public.practice_accounts (user_id) select id from public.profiles on conflict do nothing;
  insert into public.practice_funding (user_id, amount, kind, note, created_by)
  select id, round(p_amount, 2), 'credit', nullif(left(trim(p_note), 200), ''), (select auth.uid()) from public.profiles;
  get diagnostics n = row_count;
  return n;
end $$;

-- Set balance now takes the same account lock as practice_open, so a trade
-- closing at the same instant can't make the result off by that trade's P&L.
create or replace function public.admin_set_balance(p_user uuid, p_balance numeric, p_note text default null)
returns numeric
language plpgsql security definer set search_path = '' as $$
declare cur numeric; diff numeric;
begin
  perform public.assert_admin();
  if p_balance is null or p_balance < 0 or p_balance > 100000000 then raise exception 'Balance must be between 0 and 100,000,000'; end if;
  if not exists (select 1 from public.profiles where id = p_user) then raise exception 'User not found'; end if;
  insert into public.practice_accounts (user_id) values (p_user) on conflict do nothing;
  perform 1 from public.practice_accounts where user_id = p_user for update;
  select coalesce((select sum(amount) from public.practice_funding where user_id = p_user), 0)
       + coalesce((select sum(pnl) from public.practice_trades where user_id = p_user and status = 'closed'), 0)
    into cur;
  diff := round(p_balance - cur, 2);
  if diff <> 0 then
    insert into public.practice_funding (user_id, amount, kind, note, created_by)
    values (p_user, diff, 'adjustment', coalesce(nullif(left(trim(p_note), 200), ''), 'Balance set to ' || p_balance), (select auth.uid()));
  end if;
  return diff;
end $$;

-- ======================================================================
-- Account managers (each user has one admin as their manager)
-- ======================================================================

alter table public.admins
  add column if not exists display_name text check (char_length(display_name) <= 80),
  add column if not exists contact      text check (char_length(contact) <= 120);

-- Removing an admin unassigns their users automatically.
alter table public.profiles
  add column if not exists account_manager_id uuid references public.admins(user_id) on delete set null;
create index if not exists profiles_manager_idx on public.profiles (account_manager_id);
-- Users still can't change it: profiles column grants only allow display_name and preferences.

-- New sign-ups go to the admin with the fewest users.
create or replace function public.assign_account_manager() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.account_manager_id is null then
    select a.user_id into new.account_manager_id
    from public.admins a
    left join public.profiles p on p.account_manager_id = a.user_id
    where a.user_id <> new.id
    group by a.user_id, a.created_at
    order by count(p.id), a.created_at
    limit 1;
  end if;
  return new;
end $$;
revoke execute on function public.assign_account_manager() from public, anon, authenticated;
drop trigger if exists profiles_assign_manager on public.profiles;
create trigger profiles_assign_manager before insert on public.profiles
  for each row execute function public.assign_account_manager();

-- A new admin picks up everyone who has no manager yet (e.g. the very first admin).
create or replace function public.admin_takes_unassigned() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.profiles set account_manager_id = new.user_id
   where account_manager_id is null and id <> new.user_id
     and id not in (select user_id from public.admins);
  return new;
end $$;
revoke execute on function public.admin_takes_unassigned() from public, anon, authenticated;
drop trigger if exists admins_take_unassigned on public.admins;
create trigger admins_take_unassigned after insert on public.admins
  for each row execute function public.admin_takes_unassigned();

-- What a user sees: their manager's name and how to reach them.
create or replace function public.my_account_manager()
returns table (name text, contact text)
language sql stable security definer set search_path = '' as $$
  select coalesce(nullif(a.display_name, ''), nullif(mp.display_name, ''), split_part(mp.email, '@', 1)),
         coalesce(nullif(a.contact, ''), mp.email)
  from public.profiles me
  join public.admins a on a.user_id = me.account_manager_id
  join public.profiles mp on mp.id = a.user_id
  where me.id = (select auth.uid())
$$;
revoke execute on function public.my_account_manager() from public, anon;
grant execute on function public.my_account_manager() to authenticated;

create or replace function public.admin_list_admins()
returns table (user_id uuid, email text, name text, display_name text, contact text, managed int)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.assert_admin();
  return query
  select a.user_id, p.email,
         coalesce(nullif(a.display_name, ''), nullif(p.display_name, ''), split_part(p.email, '@', 1)),
         a.display_name, a.contact,
         (select count(*)::int from public.profiles x where x.account_manager_id = a.user_id)
  from public.admins a join public.profiles p on p.id = a.user_id
  order by a.created_at;
end $$;

-- Each admin edits their own manager profile.
create or replace function public.admin_set_manager_profile(p_name text, p_contact text)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.assert_admin();
  update public.admins
     set display_name = nullif(left(trim(p_name), 80), ''), contact = nullif(left(trim(p_contact), 120), '')
   where user_id = (select auth.uid());
end $$;

create or replace function public.admin_assign_manager(p_user uuid, p_manager uuid)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.assert_admin();
  if not exists (select 1 from public.profiles where id = p_user) then raise exception 'User not found'; end if;
  if p_manager is not null and not exists (select 1 from public.admins where user_id = p_manager) then
    raise exception 'That person is not an admin.';
  end if;
  update public.profiles set account_manager_id = p_manager, updated_at = now() where id = p_user;
end $$;

-- ======================================================================
-- Demo withdrawals
-- ======================================================================

-- Test networks only: this is a demo, nothing is ever sent.
create table if not exists public.withdrawal_networks (
  id      text primary key,
  name    text not null,
  token   text not null,
  pattern text not null,   -- address format (regex), checked on the server and in the browser
  example text not null,
  sort    int not null default 0
);
insert into public.withdrawal_networks (id, name, token, pattern, example, sort) values
  ('eth-sepolia',  'Ethereum Sepolia (testnet)',     'SepoliaETH', '^0x[0-9a-fA-F]{40}$',                                           '0x1a2B3c4D5e6F7a8B9c0D1e2F3a4B5c6D7e8F9a0B', 1),
  ('polygon-amoy', 'Polygon Amoy (testnet)',         'POL',        '^0x[0-9a-fA-F]{40}$',                                           '0x9F8e7D6c5B4a3F2e1D0c9B8a7F6e5D4c3B2a1F0e', 2),
  ('bsc-testnet',  'BNB Smart Chain Testnet',        'tBNB',       '^0x[0-9a-fA-F]{40}$',                                           '0x0A1b2C3d4E5f6A7b8C9d0E1f2A3b4C5d6E7f8A9b', 3),
  ('btc-testnet',  'Bitcoin Testnet',                'tBTC',       '^(tb1[02-9ac-hj-np-z]{8,87}|[mn2][1-9A-HJ-NP-Za-km-z]{25,34})$', 'tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx', 4),
  ('sol-devnet',   'Solana Devnet',                  'SOL (devnet)','^[1-9A-HJ-NP-Za-km-z]{32,44}$',                                'DRpbCBMxVnDK7maPM5tGv6MvB3v1sRMC86PZ8okm21hy', 5),
  ('tron-nile',    'TRON Nile (testnet)',            'TRX (Nile)', '^T[1-9A-HJ-NP-Za-km-z]{33}$',                                   'TJRabPrwbZy45sbavfcjinPJC18kjpRTv8', 6)
on conflict (id) do update set name = excluded.name, token = excluded.token, pattern = excluded.pattern, example = excluded.example, sort = excluded.sort;
alter table public.withdrawal_networks enable row level security;
drop policy if exists "read networks" on public.withdrawal_networks;
create policy "read networks" on public.withdrawal_networks for select to authenticated using (true);
revoke all on public.withdrawal_networks from anon, authenticated;
grant select on public.withdrawal_networks to authenticated;

-- A withdrawal is a new kind of ledger row.
alter table public.practice_funding drop constraint if exists practice_funding_kind_check;
alter table public.practice_funding add constraint practice_funding_kind_check
  check (kind in ('starting','credit','debit','adjustment','withdrawal'));

create table if not exists public.practice_withdrawals (
  id          bigint generated always as identity primary key,
  user_id     uuid not null references auth.users(id) on delete cascade,
  amount      numeric not null check (amount >= 10 and amount <= 1000000),
  network     text not null references public.withdrawal_networks(id),
  address     text not null check (char_length(address) between 20 and 100),
  reference   text not null,
  funding_id  bigint not null references public.practice_funding(id),
  created_at  timestamptz not null default now()
);
create index if not exists practice_withdrawals_user_idx on public.practice_withdrawals (user_id, created_at desc);
alter table public.practice_withdrawals enable row level security;
drop policy if exists "read own withdrawals" on public.practice_withdrawals;
create policy "read own withdrawals" on public.practice_withdrawals
  for select to authenticated using (user_id = (select auth.uid()) or (select public.is_admin()));
revoke all on public.practice_withdrawals from anon, authenticated;
grant select on public.practice_withdrawals to authenticated;

-- What a user can take out: closed balance or equity (whichever is lower,
-- so open profit doesn't count but open losses do), minus margin in use.
create or replace function public.practice_withdrawable_for(p_user uuid) returns numeric
language sql stable security definer set search_path = '' as $$
  with b as (
    select coalesce((select sum(amount) from public.practice_funding where user_id = p_user), 0)
         + coalesce((select sum(pnl) from public.practice_trades where user_id = p_user and status = 'closed'), 0) as balance
  ), o as (
    select coalesce(sum(margin), 0) as used,
           coalesce(sum(public.practice_pnl(margin, leverage, entry, side, public.market_close_px(symbol, side))), 0) as open_pnl
    from public.practice_trades where user_id = p_user and status = 'open'
  )
  select greatest(0, round(least(b.balance, b.balance + o.open_pnl) - o.used, 2)) from b, o
$$;
revoke execute on function public.practice_withdrawable_for(uuid) from public, anon, authenticated;

create or replace function public.practice_withdrawable() returns numeric
language sql stable security definer set search_path = '' as $$
  select public.practice_withdrawable_for((select auth.uid()))
$$;
revoke execute on function public.practice_withdrawable() from public, anon;
grant execute on function public.practice_withdrawable() to authenticated;

-- The withdrawal itself: deducted straight away, nothing is actually sent.
create or replace function public.practice_withdraw(p_amount numeric, p_network text, p_address text)
returns public.practice_withdrawals
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
  net public.withdrawal_networks;
  addr text := trim(coalesce(p_address, ''));
  amt numeric := round(coalesce(p_amount, 0), 2);
  avail numeric;
  fid bigint;
  w public.practice_withdrawals;
begin
  if uid is null then raise exception 'Sign in first.'; end if;
  if amt < 10 then raise exception 'The minimum withdrawal is $10.'; end if;
  if amt > 1000000 then raise exception 'The maximum withdrawal is $1,000,000.'; end if;
  select * into net from public.withdrawal_networks where id = p_network;
  if not found then raise exception 'Choose a network.'; end if;
  if addr !~ net.pattern then raise exception 'That doesn''t look like a valid address for %.', net.name; end if;

  insert into public.practice_accounts (user_id) values (uid) on conflict do nothing;
  perform 1 from public.practice_accounts where user_id = uid for update;   -- same lock as practice_open
  if exists (select 1 from public.practice_accounts where user_id = uid and frozen) then
    raise exception 'Your account is paused, so withdrawals are unavailable. Please contact your account manager.';
  end if;

  avail := public.practice_withdrawable_for(uid);
  if amt > avail then
    raise exception 'You can withdraw up to $%. Money in open trades can''t be withdrawn until they close.', to_char(avail, 'FM999,999,999,990.00');
  end if;

  insert into public.practice_funding (user_id, amount, kind, note, created_by)
  values (uid, -amt, 'withdrawal', 'Demo withdrawal to ' || net.name, uid)
  returning id into fid;

  insert into public.practice_withdrawals (user_id, amount, network, address, reference, funding_id)
  values (uid, amt, net.id, addr, 'DEMO-' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 10)), fid)
  returning * into w;
  return w;
end $$;
revoke execute on function public.practice_withdraw(numeric, text, text) from public, anon;
grant execute on function public.practice_withdraw(numeric, text, text) to authenticated;

-- ======================================================================
-- Admin account list: add manager and withdrawals
-- ======================================================================
drop function if exists public.admin_list_accounts();
create function public.admin_list_accounts()
returns table (user_id uuid, email text, display_name text, signed_up timestamptz, opened boolean, is_admin boolean,
               funded numeric, withdrawn numeric, net numeric, open_count int, open_margin numeric, last_activity timestamptz,
               plan text, plan_status text, billing_period text, trial_ends_at timestamptz, current_period_end timestamptz,
               frozen boolean, frozen_reason text, manager_id uuid, manager_name text)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.assert_admin();
  return query
  select p.id, p.email, p.display_name, p.created_at, (a.user_id is not null), (ad.user_id is not null),
         coalesce(f.funded, 0), coalesce(f.withdrawn, 0), coalesce(t.net, 0), coalesce(t.open_count, 0), coalesce(t.open_margin, 0),
         greatest(t.last_trade, f.last_funding),
         p.plan, p.plan_status, p.billing_period, p.trial_ends_at, p.current_period_end,
         coalesce(a.frozen, false), a.frozen_reason,
         p.account_manager_id,
         coalesce(nullif(m.display_name, ''), nullif(mp.display_name, ''), split_part(mp.email, '@', 1))
  from public.profiles p
  left join public.practice_accounts a on a.user_id = p.id
  left join public.admins ad on ad.user_id = p.id
  left join public.admins m on m.user_id = p.account_manager_id
  left join public.profiles mp on mp.id = m.user_id
  left join lateral (
    select sum(amount) filter (where kind <> 'withdrawal') funded,
           -sum(amount) filter (where kind = 'withdrawal') withdrawn,
           max(created_at) last_funding
    from public.practice_funding where practice_funding.user_id = p.id) f on true
  left join lateral (
    select sum(pnl) filter (where status = 'closed') net,
           count(*) filter (where status = 'open')::int open_count,
           sum(margin) filter (where status = 'open') open_margin,
           max(coalesce(closed_at, opened_at)) last_trade
    from public.practice_trades where practice_trades.user_id = p.id) t on true
  order by p.created_at desc;
end $$;

revoke execute on function public.admin_list_accounts(), public.admin_list_admins(),
  public.admin_set_manager_profile(text, text), public.admin_assign_manager(uuid, uuid) from public, anon;
grant execute on function public.admin_list_accounts(), public.admin_list_admins(),
  public.admin_set_manager_profile(text, text), public.admin_assign_manager(uuid, uuid) to authenticated;
