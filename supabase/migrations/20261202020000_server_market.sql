-- Server-side market and trade execution for practice trading.
--
-- Before this, the browser chose prices and wrote trade P&L itself, so anyone
-- could give themselves money from the console. Now:
--   * prices live in public.market_prices and are moved every 2 s by pg_cron
--     (real crypto/forex fetched with pg_net, everything else simulated);
--   * trades can only be opened/closed through practice_open / practice_close,
--     which price them from that table and check free margin;
--   * stop loss, take profit and stop out run on the server every tick,
--     whether or not the user has the page open;
--   * the browser can no longer insert or update practice_trades.

create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron with schema pg_catalog;

-- ---------- Market tables ----------
create table if not exists public.market_categories (
  cat      text primary key,
  spread   numeric not null,   -- full spread as a fraction of price
  leverage numeric not null,
  vol      numeric not null    -- per-tick volatility for simulated movement
);
insert into public.market_categories (cat, spread, leverage, vol) values
  ('forex',   0.00008, 30, 0.00006),
  ('metals',  0.0002,  20, 0.00012),
  ('indices', 0.0002,  20, 0.0001),
  ('energy',  0.0004,  10, 0.00018),
  ('crypto',  0.0008,   2, 0.00025)
on conflict (cat) do update set spread = excluded.spread, leverage = excluded.leverage, vol = excluded.vol;

create table if not exists public.market_prices (
  symbol     text primary key,
  name       text not null,
  cat        text not null references public.market_categories(cat),
  dp         int not null,
  binance    text,
  gecko      text,
  seed       numeric not null check (seed > 0),     -- anchor: last real price, or the simulated centre
  price      numeric not null check (price > 0),    -- mid price
  open_24h   numeric not null,
  live       boolean not null default false,
  live_at    timestamptz,
  updated_at timestamptz not null default now()
);
insert into public.market_prices (symbol, name, cat, dp, binance, gecko, seed, price, open_24h) values
  ('EURUSD', 'EUR/USD', 'forex', 5, null, null, 1.085, 1.085, 1.085),
  ('GBPUSD', 'GBP/USD', 'forex', 5, null, null, 1.27, 1.27, 1.27),
  ('USDJPY', 'USD/JPY', 'forex', 3, null, null, 151.2, 151.2, 151.2),
  ('USDCHF', 'USD/CHF', 'forex', 5, null, null, 0.885, 0.885, 0.885),
  ('AUDUSD', 'AUD/USD', 'forex', 5, null, null, 0.655, 0.655, 0.655),
  ('USDCAD', 'USD/CAD', 'forex', 5, null, null, 1.365, 1.365, 1.365),
  ('NZDUSD', 'NZD/USD', 'forex', 5, null, null, 0.598, 0.598, 0.598),
  ('EURGBP', 'EUR/GBP', 'forex', 5, null, null, 0.854, 0.854, 0.854),
  ('EURJPY', 'EUR/JPY', 'forex', 3, null, null, 164.1, 164.1, 164.1),
  ('GBPJPY', 'GBP/JPY', 'forex', 3, null, null, 192.0, 192.0, 192.0),
  ('AUDJPY', 'AUD/JPY', 'forex', 3, null, null, 99.0, 99.0, 99.0),
  ('EURCHF', 'EUR/CHF', 'forex', 5, null, null, 0.958, 0.958, 0.958),
  ('EURAUD', 'EUR/AUD', 'forex', 5, null, null, 1.656, 1.656, 1.656),
  ('GBPCHF', 'GBP/CHF', 'forex', 5, null, null, 1.124, 1.124, 1.124),
  ('CADJPY', 'CAD/JPY', 'forex', 3, null, null, 110.8, 110.8, 110.8),
  ('AUDNZD', 'AUD/NZD', 'forex', 5, null, null, 1.095, 1.095, 1.095),
  ('USDSGD', 'USD/SGD', 'forex', 5, null, null, 1.345, 1.345, 1.345),
  ('USDZAR', 'USD/ZAR', 'forex', 4, null, null, 18.4, 18.4, 18.4),
  ('USDMXN', 'USD/MXN', 'forex', 4, null, null, 17.9, 17.9, 17.9),
  ('USDTRY', 'USD/TRY', 'forex', 4, null, null, 34.2, 34.2, 34.2),
  ('EURNZD', 'EUR/NZD', 'forex', 5, null, null, 1.814, 1.814, 1.814),
  ('GBPAUD', 'GBP/AUD', 'forex', 5, null, null, 1.939, 1.939, 1.939),
  ('BTCUSD', 'BTC/USD', 'crypto', 1, 'BTCUSDT', 'bitcoin', 68000, 68000, 68000),
  ('ETHUSD', 'ETH/USD', 'crypto', 2, 'ETHUSDT', 'ethereum', 3400, 3400, 3400),
  ('SOLUSD', 'SOL/USD', 'crypto', 2, 'SOLUSDT', 'solana', 160, 160, 160),
  ('XRPUSD', 'XRP/USD', 'crypto', 4, 'XRPUSDT', 'ripple', 0.6, 0.6, 0.6),
  ('BNBUSD', 'BNB/USD', 'crypto', 2, 'BNBUSDT', 'binancecoin', 580, 580, 580),
  ('ADAUSD', 'ADA/USD', 'crypto', 4, 'ADAUSDT', 'cardano', 0.45, 0.45, 0.45),
  ('DOGEUSD', 'DOGE/USD', 'crypto', 5, 'DOGEUSDT', 'dogecoin', 0.15, 0.15, 0.15),
  ('AVAXUSD', 'AVAX/USD', 'crypto', 3, 'AVAXUSDT', 'avalanche-2', 35, 35, 35),
  ('LINKUSD', 'LINK/USD', 'crypto', 3, 'LINKUSDT', 'chainlink', 15, 15, 15),
  ('LTCUSD', 'LTC/USD', 'crypto', 2, 'LTCUSDT', 'litecoin', 80, 80, 80),
  ('DOTUSD', 'DOT/USD', 'crypto', 3, 'DOTUSDT', 'polkadot', 6.5, 6.5, 6.5),
  ('TRXUSD', 'TRX/USD', 'crypto', 5, 'TRXUSDT', 'tron', 0.13, 0.13, 0.13),
  ('XAUUSD', 'Gold', 'metals', 2, null, null, 2650, 2650, 2650),
  ('XAGUSD', 'Silver', 'metals', 3, null, null, 31, 31, 31),
  ('XPTUSD', 'Platinum', 'metals', 2, null, null, 960, 960, 960),
  ('US30', 'Dow 30', 'indices', 1, null, null, 43000, 43000, 43000),
  ('US500', 'S&P 500', 'indices', 1, null, null, 5900, 5900, 5900),
  ('NAS100', 'Nasdaq 100', 'indices', 1, null, null, 20800, 20800, 20800),
  ('GER40', 'DAX 40', 'indices', 1, null, null, 19500, 19500, 19500),
  ('UK100', 'FTSE 100', 'indices', 1, null, null, 8200, 8200, 8200),
  ('JPN225', 'Nikkei 225', 'indices', 0, null, null, 38800, 38800, 38800),
  ('FRA40', 'CAC 40', 'indices', 1, null, null, 7300, 7300, 7300),
  ('AUS200', 'ASX 200', 'indices', 1, null, null, 8300, 8300, 8300),
  ('USOIL', 'WTI Crude', 'energy', 2, null, null, 70, 70, 70),
  ('UKOIL', 'Brent Crude', 'energy', 2, null, null, 74, 74, 74),
  ('NATGAS', 'Natural Gas', 'energy', 3, null, null, 3.1, 3.1, 3.1)
on conflict (symbol) do update set name = excluded.name, cat = excluded.cat, dp = excluded.dp, binance = excluded.binance, gecko = excluded.gecko;

create table if not exists public.market_fetches (
  request_id bigint primary key,
  source     text not null,
  created_at timestamptz not null default now()
);
create table if not exists public.market_state (
  id           boolean primary key default true check (id),
  last_binance timestamptz,
  last_gecko   timestamptz,
  last_forex   timestamptz,
  open_day     date
);
insert into public.market_state (id) values (true) on conflict do nothing;

alter table public.market_categories enable row level security;
alter table public.market_prices     enable row level security;
alter table public.market_fetches    enable row level security;
alter table public.market_state      enable row level security;
drop policy if exists "read categories" on public.market_categories;
create policy "read categories" on public.market_categories for select to anon, authenticated using (true);
drop policy if exists "read prices" on public.market_prices;
create policy "read prices" on public.market_prices for select to anon, authenticated using (true);
revoke all on public.market_categories, public.market_prices, public.market_fetches, public.market_state from anon, authenticated;
grant select on public.market_categories, public.market_prices to anon, authenticated;

-- ---------- Pricing helpers ----------
-- Price a position closes at: buys sell at the bid, sells buy back at the ask.
create or replace function public.market_close_px(p_symbol text, p_side text) returns numeric
language sql stable security definer set search_path = '' as $$
  select case when p_side = 'buy' then m.price * (1 - c.spread / 2) else m.price * (1 + c.spread / 2) end
  from public.market_prices m join public.market_categories c on c.cat = m.cat
  where m.symbol = p_symbol
$$;

create or replace function public.practice_pnl(p_margin numeric, p_leverage numeric, p_entry numeric, p_side text, p_px numeric)
returns numeric language sql immutable set search_path = '' as $$
  select round(p_margin * p_leverage * ((p_px - p_entry) / p_entry) * (case when p_side = 'buy' then 1 else -1 end), 2)
$$;

-- Live quotes for the trade page.
create or replace function public.market_quotes()
returns table (symbol text, price numeric, bid numeric, ask numeric, open_24h numeric, live boolean, updated_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select m.symbol, m.price, m.price * (1 - c.spread / 2), m.price * (1 + c.spread / 2), m.open_24h, m.live, m.updated_at
  from public.market_prices m join public.market_categories c on c.cat = m.cat
$$;

-- ---------- The tick (pg_cron, every 2 s) ----------
create or replace function public.market_tick() returns void
language plpgsql security definer set search_path = '' as $$
declare
  st public.market_state;
  r record;
  body jsonb;
begin
  if not pg_try_advisory_xact_lock(hashtext('bt_market_tick')) then return; end if;
  select * into st from public.market_state where id;

  -- 1. Read finished price requests
  for r in
    select f.request_id, f.source, h.status_code, h.content
    from public.market_fetches f join net._http_response h on h.id = f.request_id
  loop
    begin
      if r.status_code = 200 and r.content is not null then
        body := r.content::jsonb;
        if r.source = 'binance' then
          update public.market_prices m
             set seed = (e ->> 'lastPrice')::numeric, price = (e ->> 'lastPrice')::numeric,
                 open_24h = (e ->> 'openPrice')::numeric, live_at = now()
            from jsonb_array_elements(body) e
           where m.binance = e ->> 'symbol' and (e ->> 'lastPrice')::numeric > 0;
        elsif r.source = 'gecko' then
          -- fallback only: skip coins Binance updated recently
          update public.market_prices m
             set seed = (g.v ->> 'usd')::numeric, price = (g.v ->> 'usd')::numeric,
                 open_24h = (g.v ->> 'usd')::numeric / (1 + coalesce((g.v ->> 'usd_24h_change')::numeric, 0) / 100),
                 live_at = now()
            from jsonb_each(body) g(id, v)
           where m.gecko = g.id and (g.v ->> 'usd')::numeric > 0
             and (m.live_at is null or m.live_at < now() - interval '30 seconds');
        elsif r.source = 'forex' then
          -- Frankfurter: units of X per 1 USD. Price of A/B = rate(B) / rate(A).
          update public.market_prices m
             set seed = x.px,
                 price = case when abs(m.price - x.px) / x.px > 0.01 then x.px else m.price end
            from (
              select p.symbol,
                     (case when right(p.symbol, 3) = 'USD' then 1 else (body -> 'rates' ->> right(p.symbol, 3))::numeric end)
                   / (case when left(p.symbol, 3)  = 'USD' then 1 else (body -> 'rates' ->> left(p.symbol, 3))::numeric end) px
              from public.market_prices p where p.cat = 'forex'
            ) x
           where m.symbol = x.symbol and x.px > 0;
        end if;
      end if;
    exception when others then
      null;   -- a bad response must never stop the tick
    end;
    delete from public.market_fetches where request_id = r.request_id;
  end loop;
  delete from public.market_fetches where created_at < now() - interval '2 minutes';

  -- 2. Ask for fresh prices
  if st.last_binance is null or st.last_binance < now() - interval '8 seconds' then
    insert into public.market_fetches (request_id, source)
    select net.http_get(
             url := 'https://api.binance.com/api/v3/ticker/24hr',
             params := jsonb_build_object('symbols',
               (select '[' || string_agg('"' || binance || '"', ',') || ']' from public.market_prices where binance is not null))), 'binance';
    st.last_binance := now();
  end if;
  if st.last_gecko is null or st.last_gecko < now() - interval '60 seconds' then
    insert into public.market_fetches (request_id, source)
    select net.http_get(
             url := 'https://api.coingecko.com/api/v3/simple/price',
             params := jsonb_build_object('vs_currencies', 'usd', 'include_24hr_change', 'true',
               'ids', (select string_agg(gecko, ',') from public.market_prices where gecko is not null))), 'gecko';
    st.last_gecko := now();
  end if;
  if st.last_forex is null or st.last_forex < now() - interval '30 minutes' then
    insert into public.market_fetches (request_id, source)
    select net.http_get(url := 'https://api.frankfurter.dev/v1/latest', params := '{"base":"USD"}'::jsonb), 'forex';
    st.last_forex := now();
  end if;

  -- 3. Move prices. Live: small jitter around the last real price.
  --    Simulated: random walk pulled back towards the seed.
  update public.market_prices m
     set live = coalesce(m.live_at > now() - interval '2 minutes', false),
         price = case
           when m.live_at > now() - interval '2 minutes' then m.seed * (1 + (random() - 0.5) * c.vol * 0.6)
           else greatest(m.price * (1 + (random() - 0.5) * 2 * c.vol * 1.4 + (m.seed - m.price) / m.seed * 0.02), m.seed * 0.2)
         end,
         updated_at = now()
    from public.market_categories c
   where c.cat = m.cat;

  if st.open_day is distinct from current_date then
    update public.market_prices set open_24h = price where not live;
    st.open_day := current_date;
  end if;

  update public.market_state
     set last_binance = st.last_binance, last_gecko = st.last_gecko, last_forex = st.last_forex, open_day = st.open_day
   where id;

  -- 4. Stop loss / take profit
  with q as (
    select t.id, public.market_close_px(t.symbol, t.side) px, t.side, t.sl, t.tp
    from public.practice_trades t
    where t.status = 'open' and (t.sl is not null or t.tp is not null)
  ), hit as (
    select id, px,
      case when sl is not null and ((side = 'buy' and px <= sl) or (side = 'sell' and px >= sl)) then 'sl'
           when tp is not null and ((side = 'buy' and px >= tp) or (side = 'sell' and px <= tp)) then 'tp' end reason
    from q where px is not null
  )
  update public.practice_trades t
     set status = 'closed', exit_price = h.px, pnl = public.practice_pnl(t.margin, t.leverage, t.entry, t.side, h.px),
         close_reason = h.reason, closed_at = now()
    from hit h
   where t.id = h.id and h.reason is not null and t.status = 'open';

  -- 5. Stop out: close everything when equity falls to half the margin in use
  with o as (
    select t.user_id, t.margin,
           public.practice_pnl(t.margin, t.leverage, t.entry, t.side, public.market_close_px(t.symbol, t.side)) open_pnl
    from public.practice_trades t where t.status = 'open'
  ), u as (
    select o.user_id, sum(o.margin) used, sum(coalesce(o.open_pnl, 0)) open_pnl from o group by o.user_id
  ), stopped as (
    select u.user_id from u
    where u.open_pnl
        + coalesce((select sum(f.amount) from public.practice_funding f where f.user_id = u.user_id), 0)
        + coalesce((select sum(c.pnl) from public.practice_trades c where c.user_id = u.user_id and c.status = 'closed'), 0)
        <= u.used * 0.5
  )
  update public.practice_trades t
     set status = 'closed', exit_price = public.market_close_px(t.symbol, t.side),
         pnl = public.practice_pnl(t.margin, t.leverage, t.entry, t.side, public.market_close_px(t.symbol, t.side)),
         close_reason = 'stop_out', closed_at = now()
    from stopped
   where t.user_id = stopped.user_id and t.status = 'open';
end $$;
revoke execute on function public.market_tick() from public, anon, authenticated;
revoke execute on function public.market_close_px(text, text) from public, anon, authenticated;
grant execute on function public.market_quotes() to anon, authenticated;

-- ---------- Trading (the only way to open or close a trade) ----------
create or replace function public.practice_open(p_symbol text, p_side text, p_margin numeric,
                                                p_sl numeric default null, p_tp numeric default null, p_source text default 'manual')
returns public.practice_trades
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
  q record;
  px numeric;
  bal numeric;
  used numeric;
  open_pnl numeric;
  free numeric;
  t public.practice_trades;
begin
  if uid is null then raise exception 'Sign in first.'; end if;
  if p_side is null or p_side not in ('buy', 'sell') then raise exception 'Choose buy or sell.'; end if;
  if p_margin is null or p_margin < 1 or p_margin > 1000000 then raise exception 'Enter a margin between $1 and $1,000,000.'; end if;
  if coalesce(p_source, '') <> 'manual' and coalesce(p_source, '') !~ '^[a-z]{2,20}$' then raise exception 'Invalid trade source.'; end if;

  select m.price, m.updated_at, c.spread, c.leverage into q
  from public.market_prices m join public.market_categories c on c.cat = m.cat
  where m.symbol = p_symbol;
  if not found then raise exception 'Unknown market.'; end if;
  if q.updated_at < now() - interval '30 seconds' then raise exception 'Prices are paused right now. Try again in a moment.'; end if;

  px := case when p_side = 'buy' then q.price * (1 + q.spread / 2) else q.price * (1 - q.spread / 2) end;
  if p_sl is not null and (p_sl <= 0 or (p_side = 'buy' and p_sl >= px) or (p_side = 'sell' and p_sl <= px)) then
    raise exception 'Stop loss must be % the current price.', case when p_side = 'buy' then 'below' else 'above' end;
  end if;
  if p_tp is not null and (p_tp <= 0 or (p_side = 'buy' and p_tp <= px) or (p_side = 'sell' and p_tp >= px)) then
    raise exception 'Take profit must be % the current price.', case when p_side = 'buy' then 'above' else 'below' end;
  end if;

  -- One trade at a time per user, so two quick orders can't both use the same free margin.
  insert into public.practice_accounts (user_id) values (uid) on conflict do nothing;
  perform 1 from public.practice_accounts where user_id = uid for update;

  bal := coalesce((select sum(amount) from public.practice_funding where user_id = uid), 0)
       + coalesce((select sum(pnl) from public.practice_trades where user_id = uid and status = 'closed'), 0);
  select coalesce(sum(margin), 0),
         coalesce(sum(public.practice_pnl(margin, leverage, entry, side, public.market_close_px(symbol, side))), 0)
    into used, open_pnl
  from public.practice_trades where user_id = uid and status = 'open';
  free := bal + open_pnl - used;
  if p_margin > free then
    raise exception 'Not enough free margin. Available: $%.', to_char(greatest(free, 0), 'FM999,999,999,990.00');
  end if;

  insert into public.practice_trades (user_id, symbol, side, margin, leverage, entry, sl, tp, source)
  values (uid, p_symbol, p_side, round(p_margin, 2), q.leverage, px, p_sl, p_tp, coalesce(p_source, 'manual'))
  returning * into t;
  return t;
end $$;

-- Returns the closed trade, or null if it was already closed (e.g. by SL/TP).
create or replace function public.practice_close(p_id bigint, p_reason text default 'manual')
returns public.practice_trades
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
  t public.practice_trades;
  px numeric;
begin
  if uid is null then raise exception 'Sign in first.'; end if;
  select * into t from public.practice_trades where id = p_id and user_id = uid and status = 'open' for update;
  if not found then return null; end if;
  if (select updated_at from public.market_prices where symbol = t.symbol) < now() - interval '30 seconds' then
    raise exception 'Prices are paused right now. Try again in a moment.';
  end if;
  px := public.market_close_px(t.symbol, t.side);
  if px is null then raise exception 'Unknown market.'; end if;
  update public.practice_trades
     set status = 'closed', exit_price = px, pnl = public.practice_pnl(margin, leverage, entry, side, px),
         close_reason = case when p_reason = 'stop_copy' then 'stop_copy' else 'manual' end, closed_at = now()
   where id = t.id
   returning * into t;
  return t;
end $$;

revoke execute on function public.practice_open(text, text, numeric, numeric, numeric, text), public.practice_close(bigint, text) from public, anon;
grant execute on function public.practice_open(text, text, numeric, numeric, numeric, text), public.practice_close(bigint, text) to authenticated;

-- The browser can read its trades but no longer write them.
revoke insert, update, delete on public.practice_trades from authenticated;

-- ---------- Schedule ----------
do $$
begin
  perform cron.unschedule(jobid) from cron.job where jobname in ('bt-market-tick', 'bt-cron-cleanup');
end $$;
select cron.schedule('bt-market-tick', '2 seconds', 'select public.market_tick()');
-- A job every 2 s writes ~43k log rows a day; keep one day.
select cron.schedule('bt-cron-cleanup', '17 3 * * *', $$delete from cron.job_run_details where end_time < now() - interval '1 day'$$);
