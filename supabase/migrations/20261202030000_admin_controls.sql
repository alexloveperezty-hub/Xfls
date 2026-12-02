-- Admin controls: close a user's trades, freeze trading, set plans by hand.

-- ---------- Freeze ----------
alter table public.practice_accounts
  add column if not exists frozen        boolean not null default false,
  add column if not exists frozen_reason text check (char_length(frozen_reason) <= 200),
  add column if not exists frozen_at     timestamptz,
  add column if not exists frozen_by     uuid references auth.users(id) on delete set null;

-- Users may create their row and renew the engine lease, nothing else
-- (otherwise they could unfreeze themselves from the console).
revoke insert, update on public.practice_accounts from authenticated;
grant insert (user_id) on public.practice_accounts to authenticated;
grant update (engine_id, engine_seen) on public.practice_accounts to authenticated;

-- A frozen account can't open trades. practice_open is the only insert path, so
-- this trigger covers manual trades and copy trading alike.
create or replace function public.practice_trades_frozen_check() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.practice_accounts where user_id = new.user_id and frozen) then
    raise exception 'Trading is paused on your account by an admin.';
  end if;
  return new;
end $$;
revoke execute on function public.practice_trades_frozen_check() from public, anon, authenticated;
drop trigger if exists practice_trades_frozen on public.practice_trades;
create trigger practice_trades_frozen before insert on public.practice_trades
  for each row execute function public.practice_trades_frozen_check();

create or replace function public.admin_set_frozen(p_user uuid, p_frozen boolean, p_reason text default null)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.assert_admin();
  if not exists (select 1 from public.profiles where id = p_user) then raise exception 'User not found'; end if;
  insert into public.practice_accounts (user_id) values (p_user) on conflict do nothing;
  update public.practice_accounts
     set frozen = coalesce(p_frozen, false),
         frozen_reason = case when p_frozen then nullif(left(trim(p_reason), 200), '') end,
         frozen_at = case when p_frozen then now() end,
         frozen_by = case when p_frozen then (select auth.uid()) end
   where user_id = p_user;
end $$;

-- ---------- Close trades ----------
create or replace function public.admin_close_trade(p_id bigint)
returns public.practice_trades
language plpgsql security definer set search_path = '' as $$
declare t public.practice_trades; px numeric;
begin
  perform public.assert_admin();
  select * into t from public.practice_trades where id = p_id and status = 'open' for update;
  if not found then return null; end if;
  if (select updated_at from public.market_prices where symbol = t.symbol) < now() - interval '30 seconds' then
    raise exception 'Prices are paused right now. Try again in a moment.';
  end if;
  px := public.market_close_px(t.symbol, t.side);
  if px is null then raise exception 'Unknown market.'; end if;
  update public.practice_trades
     set status = 'closed', exit_price = px, pnl = public.practice_pnl(margin, leverage, entry, side, px),
         close_reason = 'admin', closed_at = now()
   where id = t.id
   returning * into t;
  return t;
end $$;

create or replace function public.admin_close_all(p_user uuid)
returns int
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  perform public.assert_admin();
  if exists (select 1 from public.practice_trades t join public.market_prices m on m.symbol = t.symbol
             where t.user_id = p_user and t.status = 'open' and m.updated_at < now() - interval '30 seconds') then
    raise exception 'Prices are paused right now. Try again in a moment.';
  end if;
  update public.practice_trades
     set status = 'closed', exit_price = public.market_close_px(symbol, side),
         pnl = public.practice_pnl(margin, leverage, entry, side, public.market_close_px(symbol, side)),
         close_reason = 'admin', closed_at = now()
   where user_id = p_user and status = 'open';
  get diagnostics n = row_count;
  return n;
end $$;

-- ---------- Plans ----------
-- p_until: trial end for 'trial', paid-until date for monthly/quarterly/yearly plans.
create or replace function public.admin_set_plan(p_user uuid, p_plan text, p_period text default null, p_until timestamptz default null)
returns void
language plpgsql security definer set search_path = '' as $$
declare per text;
begin
  perform public.assert_admin();
  if not exists (select 1 from public.profiles where id = p_user) then raise exception 'User not found'; end if;
  if p_plan is null or p_plan not in ('none','trial','starter','pro','elite','vip','lifetime') then raise exception 'Unknown plan'; end if;
  if p_until is not null and p_until <= now() then raise exception 'The end date must be in the future'; end if;

  if p_plan = 'none' then
    update public.profiles set plan = 'none', plan_status = 'none', billing_period = null, current_period_end = null,
           trial_ends_at = least(coalesce(trial_ends_at, now()), now()), updated_at = now() where id = p_user;
  elsif p_plan = 'trial' then
    update public.profiles set plan = 'trial', plan_status = 'trialing', billing_period = null, current_period_end = null,
           trial_ends_at = coalesce(p_until, now() + interval '7 days'), updated_at = now() where id = p_user;
  elsif p_plan = 'lifetime' then
    update public.profiles set plan = 'lifetime', plan_status = 'active', billing_period = 'once', current_period_end = null,
           updated_at = now() where id = p_user;
  else
    per := coalesce(p_period, 'm');
    if per not in ('m','q','y') then raise exception 'Period must be monthly, quarterly or yearly'; end if;
    update public.profiles set plan = p_plan, plan_status = 'active', billing_period = per,
           current_period_end = coalesce(p_until, now() + case per when 'm' then interval '1 month' when 'q' then interval '3 months' else interval '1 year' end),
           updated_at = now() where id = p_user;
  end if;
end $$;

-- ---------- Account list, now with plan and freeze ----------
drop function if exists public.admin_list_accounts();
create function public.admin_list_accounts()
returns table (user_id uuid, email text, display_name text, signed_up timestamptz, opened boolean, is_admin boolean,
               funded numeric, net numeric, open_count int, open_margin numeric, last_activity timestamptz,
               plan text, plan_status text, billing_period text, trial_ends_at timestamptz, current_period_end timestamptz,
               frozen boolean, frozen_reason text)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.assert_admin();
  return query
  select p.id, p.email, p.display_name, p.created_at, (a.user_id is not null), (ad.user_id is not null),
         coalesce(f.total, 0), coalesce(t.net, 0), coalesce(t.open_count, 0), coalesce(t.open_margin, 0),
         greatest(t.last_trade, f.last_funding),
         p.plan, p.plan_status, p.billing_period, p.trial_ends_at, p.current_period_end,
         coalesce(a.frozen, false), a.frozen_reason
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

revoke execute on function public.admin_list_accounts(), public.admin_set_frozen(uuid, boolean, text),
  public.admin_close_trade(bigint), public.admin_close_all(uuid),
  public.admin_set_plan(uuid, text, text, timestamptz) from public, anon;
grant execute on function public.admin_list_accounts(), public.admin_set_frozen(uuid, boolean, text),
  public.admin_close_trade(bigint), public.admin_close_all(uuid),
  public.admin_set_plan(uuid, text, text, timestamptz) to authenticated;
