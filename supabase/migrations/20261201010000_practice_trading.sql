-- Bullcrest Trade: practice (demo) trading with virtual money.
-- Nothing here is tied to payments or plans. Every user's practice account
-- starts at a fixed virtual balance and can be reset at any time.

create table if not exists public.practice_accounts (
  user_id          uuid primary key references auth.users(id) on delete cascade,
  starting_balance numeric not null default 10000 check (starting_balance = 10000),
  resets           int not null default 0,
  reset_at         timestamptz not null default now(),
  created_at       timestamptz not null default now()
);

create table if not exists public.practice_trades (
  id          bigint generated always as identity primary key,
  user_id     uuid not null references auth.users(id) on delete cascade default auth.uid(),
  symbol      text not null,
  side        text not null check (side in ('buy','sell')),
  margin      numeric not null check (margin > 0 and margin <= 1000000),
  leverage    numeric not null check (leverage between 1 and 100),
  entry       numeric not null check (entry > 0),
  sl          numeric,
  tp          numeric,
  source      text not null default 'manual',   -- 'manual' or a copy-trader id
  status      text not null default 'open' check (status in ('open','closed')),
  exit_price  numeric,
  pnl         numeric,
  close_reason text,                             -- 'manual','sl','tp','stop_out','stop_copy','reset'
  opened_at   timestamptz not null default now(),
  closed_at   timestamptz
);
create index if not exists practice_trades_user_idx on public.practice_trades (user_id, status, opened_at desc);

create table if not exists public.practice_follows (
  user_id     uuid not null references auth.users(id) on delete cascade default auth.uid(),
  trader_id   text not null,
  allocation  numeric not null check (allocation > 0 and allocation <= 1000000),
  created_at  timestamptz not null default now(),
  primary key (user_id, trader_id)
);

alter table public.practice_accounts enable row level security;
alter table public.practice_trades   enable row level security;
alter table public.practice_follows  enable row level security;

-- Own rows only. It's virtual money, so the browser is allowed to manage it.
drop policy if exists "own practice account" on public.practice_accounts;
create policy "own practice account" on public.practice_accounts
  for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

drop policy if exists "own practice trades" on public.practice_trades;
create policy "own practice trades" on public.practice_trades
  for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

drop policy if exists "own practice follows" on public.practice_follows;
create policy "own practice follows" on public.practice_follows
  for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

revoke all on public.practice_accounts, public.practice_trades, public.practice_follows from anon;
grant select, insert, update, delete on public.practice_accounts, public.practice_trades, public.practice_follows to authenticated;

-- Reset: wipe trades and follows, bump the counter. Runs as the caller (RLS applies).
create or replace function public.reset_practice_account() returns void
language plpgsql security invoker set search_path = '' as $$
begin
  delete from public.practice_trades  where user_id = (select auth.uid());
  delete from public.practice_follows where user_id = (select auth.uid());
  insert into public.practice_accounts (user_id) values ((select auth.uid()))
  on conflict (user_id) do update set resets = public.practice_accounts.resets + 1, reset_at = now();
end $$;
revoke execute on function public.reset_practice_account() from public, anon;
grant execute on function public.reset_practice_account() to authenticated;

-- Totals over ALL closed trades (the page only loads recent history).
create or replace function public.practice_stats()
returns table (closed_count int, wins int, net numeric)
language sql stable security invoker set search_path = '' as $$
  select count(*)::int, count(*) filter (where pnl > 0)::int, coalesce(sum(pnl), 0)
  from public.practice_trades
  where user_id = (select auth.uid()) and status = 'closed'
$$;
revoke execute on function public.practice_stats() from public, anon;
grant execute on function public.practice_stats() to authenticated;

-- Engine lease: one device/tab per user runs the demo-trading engine.
-- The holder renews every few seconds; anyone may take over after 20 s of silence.
alter table public.practice_accounts
  add column if not exists engine_id   text,
  add column if not exists engine_seen timestamptz;

create or replace function public.claim_practice_engine(p_engine text)
returns boolean
language plpgsql security invoker set search_path = '' as $$
declare ok boolean;
begin
  if p_engine is null or length(p_engine) > 64 then return false; end if;
  update public.practice_accounts
     set engine_id = p_engine, engine_seen = now()
   where user_id = (select auth.uid())
     and (engine_id is null or engine_id = p_engine or engine_seen is null or engine_seen < now() - interval '20 seconds')
  returning true into ok;
  return coalesce(ok, false);
end $$;

create or replace function public.release_practice_engine(p_engine text)
returns void
language sql security invoker set search_path = '' as $$
  update public.practice_accounts set engine_id = null, engine_seen = null
   where user_id = (select auth.uid()) and engine_id = p_engine
$$;

revoke execute on function public.claim_practice_engine(text), public.release_practice_engine(text) from public, anon;
grant execute on function public.claim_practice_engine(text), public.release_practice_engine(text) to authenticated;
