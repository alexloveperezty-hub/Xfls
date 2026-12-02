-- Practice funding, controlled by admins.
-- A user's practice balance = sum of their funding rows + P&L of their closed trades.
-- Nobody can fund themselves: funding rows are only written by the admin_* functions
-- below and by the trigger that grants the starting amount to a new practice account.

-- ---------- Admins ----------
create table if not exists public.admins (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  added_by   uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
alter table public.admins enable row level security;     -- no policies: only definer functions touch it
revoke all on public.admins from anon, authenticated;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.admins where user_id = (select auth.uid()))
$$;
revoke execute on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated;

-- ---------- Settings (one row) ----------
create table if not exists public.practice_settings (
  id               boolean primary key default true check (id),
  starting_funding numeric not null default 0 check (starting_funding >= 0 and starting_funding <= 10000000),
  updated_by       uuid references auth.users(id) on delete set null,
  updated_at       timestamptz not null default now()
);
insert into public.practice_settings (id) values (true) on conflict do nothing;
alter table public.practice_settings enable row level security;
drop policy if exists "read practice settings" on public.practice_settings;
create policy "read practice settings" on public.practice_settings for select to authenticated using (true);
revoke all on public.practice_settings from anon, authenticated;
grant select on public.practice_settings to authenticated;

-- ---------- Funding ledger ----------
create table if not exists public.practice_funding (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references auth.users(id) on delete cascade,
  amount     numeric not null check (amount <> 0 and abs(amount) <= 100000000),
  kind       text not null check (kind in ('starting','credit','debit','adjustment')),
  note       text check (char_length(note) <= 200),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists practice_funding_user_idx on public.practice_funding (user_id, created_at desc);
alter table public.practice_funding enable row level security;
drop policy if exists "read own funding" on public.practice_funding;
create policy "read own funding" on public.practice_funding
  for select to authenticated using (user_id = (select auth.uid()) or (select public.is_admin()));
revoke all on public.practice_funding from anon, authenticated;
grant select on public.practice_funding to authenticated;

-- Admins can read anyone's practice trades (read only).
drop policy if exists "admins read practice trades" on public.practice_trades;
create policy "admins read practice trades" on public.practice_trades
  for select to authenticated using ((select public.is_admin()));

-- The fixed starting balance is replaced by the ledger.
alter table public.practice_accounts drop column if exists starting_balance;
-- Deleting and re-creating the account row would re-trigger the starting amount.
revoke delete on public.practice_accounts, public.practice_trades from authenticated;

-- Starting amount for a new practice account
create or replace function public.grant_starting_funding() returns trigger
language plpgsql security definer set search_path = '' as $$
declare amt numeric;
begin
  select starting_funding into amt from public.practice_settings where id;
  if coalesce(amt, 0) > 0 then
    insert into public.practice_funding (user_id, amount, kind, note) values (new.user_id, amt, 'starting', 'Starting balance');
  end if;
  return new;
end $$;
revoke execute on function public.grant_starting_funding() from public, anon, authenticated;
drop trigger if exists on_practice_account_created on public.practice_accounts;
create trigger on_practice_account_created after insert on public.practice_accounts
  for each row execute function public.grant_starting_funding();

-- Totals for the signed-in user, now including funding.
drop function if exists public.practice_stats();
create function public.practice_stats()
returns table (closed_count int, wins int, net numeric, funded numeric)
language sql stable security invoker set search_path = '' as $$
  select count(*)::int, count(*) filter (where pnl > 0)::int, coalesce(sum(pnl), 0),
         (select coalesce(sum(amount), 0) from public.practice_funding where user_id = (select auth.uid()))
  from public.practice_trades
  where user_id = (select auth.uid()) and status = 'closed'
$$;
revoke execute on function public.practice_stats() from public, anon;
grant execute on function public.practice_stats() to authenticated;

-- ---------- Admin functions ----------
create or replace function public.assert_admin() returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.admins where user_id = (select auth.uid())) then
    raise exception 'Admins only' using errcode = '42501';
  end if;
end $$;
revoke execute on function public.assert_admin() from public, anon, authenticated;

create or replace function public.admin_list_accounts()
returns table (user_id uuid, email text, display_name text, signed_up timestamptz, opened boolean, is_admin boolean,
               funded numeric, net numeric, open_count int, open_margin numeric, last_activity timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.assert_admin();
  return query
  select p.id, p.email, p.display_name, p.created_at, (a.user_id is not null), (ad.user_id is not null),
         coalesce(f.total, 0), coalesce(t.net, 0), coalesce(t.open_count, 0), coalesce(t.open_margin, 0),
         greatest(t.last_trade, f.last_funding)
  from public.profiles p
  left join public.practice_accounts a on a.user_id = p.id
  left join public.admins ad on ad.user_id = p.id
  left join lateral (select sum(amount) total, max(created_at) last_funding from public.practice_funding where practice_funding.user_id = p.id) f on true
  left join lateral (
    select sum(pnl) filter (where status = 'closed') net,
           count(*) filter (where status = 'open')::int open_count,
           sum(margin) filter (where status = 'open') open_margin,
           max(coalesce(closed_at, opened_at)) last_trade
    from public.practice_trades where practice_trades.user_id = p.id) t on true
  order by p.created_at desc;
end $$;

create or replace function public.admin_funding_history(p_user uuid default null, p_limit int default 100)
returns table (id bigint, user_id uuid, email text, amount numeric, kind text, note text, created_at timestamptz, created_by_email text)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.assert_admin();
  return query
  select f.id, f.user_id, p.email, f.amount, f.kind, f.note, f.created_at, c.email
  from public.practice_funding f
  left join public.profiles p on p.id = f.user_id
  left join public.profiles c on c.id = f.created_by
  where p_user is null or f.user_id = p_user
  order by f.created_at desc
  limit least(greatest(coalesce(p_limit, 100), 1), 500);
end $$;

-- Credit (positive) or debit (negative) one account.
create or replace function public.admin_fund(p_user uuid, p_amount numeric, p_note text default null)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.assert_admin();
  if p_amount is null or p_amount = 0 or abs(p_amount) > 100000000 then raise exception 'Enter a non-zero amount up to 100,000,000'; end if;
  if not exists (select 1 from public.profiles where id = p_user) then raise exception 'User not found'; end if;
  insert into public.practice_accounts (user_id) values (p_user) on conflict do nothing;
  insert into public.practice_funding (user_id, amount, kind, note, created_by)
  values (p_user, round(p_amount, 2), case when p_amount > 0 then 'credit' else 'debit' end, nullif(left(trim(p_note), 200), ''), (select auth.uid()));
end $$;

-- Set an account's balance (funding + closed P&L) to an exact figure.
create or replace function public.admin_set_balance(p_user uuid, p_balance numeric, p_note text default null)
returns numeric
language plpgsql security definer set search_path = '' as $$
declare cur numeric; diff numeric;
begin
  perform public.assert_admin();
  if p_balance is null or p_balance < 0 or p_balance > 100000000 then raise exception 'Balance must be between 0 and 100,000,000'; end if;
  if not exists (select 1 from public.profiles where id = p_user) then raise exception 'User not found'; end if;
  insert into public.practice_accounts (user_id) values (p_user) on conflict do nothing;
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

-- Credit every registered user the same amount.
create or replace function public.admin_fund_all(p_amount numeric, p_note text default null)
returns int
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  perform public.assert_admin();
  if p_amount is null or p_amount <= 0 or p_amount > 100000000 then raise exception 'Enter a positive amount up to 100,000,000'; end if;
  insert into public.practice_accounts (user_id) select id from public.profiles on conflict do nothing;
  insert into public.practice_funding (user_id, amount, kind, note, created_by)
  select id, round(p_amount, 2), 'credit', nullif(left(trim(p_note), 200), ''), (select auth.uid()) from public.profiles;
  get diagnostics n = row_count;
  return n;
end $$;

create or replace function public.admin_set_starting_funding(p_amount numeric)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.assert_admin();
  if p_amount is null or p_amount < 0 or p_amount > 10000000 then raise exception 'Enter an amount from 0 to 10,000,000'; end if;
  update public.practice_settings set starting_funding = round(p_amount, 2), updated_by = (select auth.uid()), updated_at = now() where id;
end $$;

-- Add or remove an admin by email. An admin can't remove themselves.
create or replace function public.admin_set_admin(p_email text, p_on boolean)
returns void
language plpgsql security definer set search_path = '' as $$
declare uid uuid;
begin
  perform public.assert_admin();
  select id into uid from public.profiles where lower(email) = lower(trim(p_email));
  if uid is null then raise exception 'No account with that email'; end if;
  if p_on then
    insert into public.admins (user_id, added_by) values (uid, (select auth.uid())) on conflict do nothing;
  else
    if uid = (select auth.uid()) then raise exception 'You can''t remove yourself'; end if;
    delete from public.admins where user_id = uid;
  end if;
end $$;

revoke execute on function public.admin_list_accounts(), public.admin_funding_history(uuid, int),
  public.admin_fund(uuid, numeric, text), public.admin_set_balance(uuid, numeric, text),
  public.admin_fund_all(numeric, text), public.admin_set_starting_funding(numeric),
  public.admin_set_admin(text, boolean) from public, anon;
grant execute on function public.admin_list_accounts(), public.admin_funding_history(uuid, int),
  public.admin_fund(uuid, numeric, text), public.admin_set_balance(uuid, numeric, text),
  public.admin_fund_all(numeric, text), public.admin_set_starting_funding(numeric),
  public.admin_set_admin(text, boolean) to authenticated;
