-- Real trading signals, fed by TradingView alerts.
--
-- Flow: TradingView alert -> Edge Function `tradingview-webhook` (checks the shared
-- secret) -> public.signal_ingest(payload) -> public.signals + public.signal_events.
--
-- Signals are opened AND closed by alerts. Nothing here resolves a signal against
-- public.market_prices, because only the crypto prices there are live; forex,
-- metals, indices and energy are simulated. TradingView sees real prices, so the
-- strategy's own exit alerts (tp1 / tp2 / sl / be / close / cancel) decide outcomes.
--
-- Everyone can read signals. Only signal_ingest (called by the Edge Function with
-- the service-role key) can write them, so the record can't be edited from the
-- browser. Every alert, accepted or rejected, is kept in signal_events.

-- ---------- Tables ----------
create table if not exists public.signals (
  id           bigint generated always as identity primary key,
  source       text not null default 'tradingview' check (source in ('tradingview')),
  external_id  text check (char_length(external_id) <= 100),     -- the strategy's own id for this trade, if sent
  strategy     text check (char_length(strategy) <= 80),
  symbol       text not null references public.market_prices(symbol),
  tv_ticker    text check (char_length(tv_ticker) <= 60),         -- ticker as TradingView sent it, e.g. OANDA:EURUSD
  side         text not null check (side in ('buy','sell')),
  order_type   text not null default 'market' check (order_type in ('market','limit','stop')),
  timeframe    text check (char_length(timeframe) <= 10),
  entry        numeric not null check (entry > 0),
  sl_initial   numeric not null check (sl_initial > 0),           -- risk is measured from this, never from a moved stop
  sl           numeric not null check (sl > 0),                    -- current stop
  tp1          numeric not null check (tp1 > 0),
  tp2          numeric check (tp2 > 0),
  note         text check (char_length(note) <= 200),
  status       text not null check (status in ('pending','active','tp1','tp2','sl','be','closed','cancel')),
  done         boolean generated always as (status in ('tp2','sl','be','closed','cancel')) stored,
  tp1_hit_at   timestamptz,
  exit_price   numeric check (exit_price > 0),
  result_r     numeric,                                            -- (exit - entry) / initial risk, signed by side
  issued_at    timestamptz not null default now(),
  filled_at    timestamptz,
  closed_at    timestamptz,
  updated_at   timestamptz not null default now(),
  unique (source, external_id)
);
create index if not exists signals_issued_idx on public.signals (issued_at desc);
create index if not exists signals_open_idx   on public.signals (symbol, issued_at desc) where not done;

create table if not exists public.signal_events (
  id          bigint generated always as identity primary key,
  signal_id   bigint references public.signals(id) on delete set null,
  event       text,
  ok          boolean not null,
  error       text,
  payload     jsonb not null,            -- the alert body, with the secret removed
  received_at timestamptz not null default now()
);
create index if not exists signal_events_signal_idx on public.signal_events (signal_id, received_at);
create index if not exists signal_events_recent_idx on public.signal_events (received_at desc);

-- ---------- Access ----------
alter table public.signals enable row level security;
alter table public.signal_events enable row level security;

drop policy if exists "read signals" on public.signals;
create policy "read signals" on public.signals for select to anon, authenticated using (true);

drop policy if exists "admins read signal events" on public.signal_events;
create policy "admins read signal events" on public.signal_events
  for select to authenticated using ((select public.is_admin()));

revoke all on public.signals, public.signal_events from anon, authenticated;
grant select on public.signals to anon, authenticated;
grant select on public.signal_events to authenticated;

-- ---------- Ticker mapping ----------
-- TradingView tickers -> our symbols. "OANDA:EURUSD" -> EURUSD, "BINANCE:BTCUSDT" -> BTCUSD,
-- "TVC:GOLD" -> XAUUSD, "CAPITALCOM:US100" -> NAS100. Returns null if we don't list the market.
create or replace function public.signal_symbol(p_ticker text) returns text
language plpgsql stable security definer set search_path = '' as $$
declare s text;
begin
  s := upper(trim(coalesce(p_ticker, '')));
  s := regexp_replace(s, '^[A-Z0-9_]+:', '');          -- exchange prefix
  s := regexp_replace(s, '\.P$|PERP$', '');             -- perpetual futures suffix
  s := replace(replace(s, '/', ''), '-', '');
  s := case
    when s in ('GOLD','XAUUSD','GC1!')                          then 'XAUUSD'
    when s in ('SILVER','XAGUSD','SI1!')                        then 'XAGUSD'
    when s in ('PLATINUM','XPTUSD','PL1!')                      then 'XPTUSD'
    when s in ('SPX','SPX500','SP500','US500','ES1!','SPXUSD')  then 'US500'
    when s in ('NDX','NAS100','US100','NQ1!','NSXUSD','USTEC')  then 'NAS100'
    when s in ('DJI','US30','DJ30','YM1!','DJIUSD','WS30')      then 'US30'
    when s in ('DAX','DE40','GER40','GER30','DEU40','FDAX1!')   then 'GER40'
    when s in ('UKX','UK100','FTSE','FTSE100')                  then 'UK100'
    when s in ('NI225','JP225','JPN225','NIKKEI','NKY')         then 'JPN225'
    when s in ('PX1','CAC40','FR40','FRA40','FCHI')             then 'FRA40'
    when s in ('XJO','AU200','AUS200','ASX200')                 then 'AUS200'
    when s in ('USOIL','WTI','CL1!','WTICOUSD','XTIUSD','USOILSPOT') then 'USOIL'
    when s in ('UKOIL','BRENT','BRN1!','BCOUSD','XBRUSD','UKOILSPOT') then 'UKOIL'
    when s in ('NATGAS','NG1!','NATGASUSD','XNGUSD')            then 'NATGAS'
    when s ~ '^[A-Z]{2,6}(USDT|USDC|BUSD|FDUSD)$'               then regexp_replace(s, '(USDT|USDC|BUSD|FDUSD)$', 'USD')
    else s
  end;
  return (select symbol from public.market_prices where symbol = s);
end $$;
revoke execute on function public.signal_symbol(text) from public, anon, authenticated;

-- ---------- Ingest ----------
-- Payload (JSON). Required on "open": symbol, side, entry, sl, tp1.
--   event     open | fill | update | tp1 | tp2 | sl | be | close | cancel      (default: open)
--   id        the strategy's id for this trade; ties later events to the open one
--   symbol    TradingView ticker, e.g. {{ticker}} or {{exchange}}:{{ticker}}
--   side      buy | sell | long | short
--   order     market | limit | stop     (limit/stop start as "pending" until a "fill")
--   entry, sl, tp1, tp2, price          numbers (price = where it closed, for "close")
--   tf, strategy, note                  free text
-- Without an id, later events go to the newest open signal on that symbol
-- (and strategy, if given).
create or replace function public.signal_ingest(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  ev    text := lower(coalesce(nullif(trim(p->>'event'), ''), 'open'));
  ext   text := nullif(left(trim(p->>'id'), 100), '');
  strat text := nullif(left(trim(p->>'strategy'), 80), '');
  sym   text;
  sd    text;
  dir   int;
  ord   text;
  v_entry numeric; v_sl numeric; v_tp1 numeric; v_tp2 numeric; v_px numeric;
  s     public.signals;
  risk  numeric;
  err   text;
  sid   bigint;
begin
  begin
    if ev not in ('open','fill','update','tp1','tp2','sl','be','close','cancel') then
      raise exception 'Unknown event "%". Use open, fill, update, tp1, tp2, sl, be, close or cancel.', left(ev, 20);
    end if;

    -- numbers: accept 1.2345 or "1.2345"; anything else is an error, not a silent null
    begin
      v_entry := nullif(trim(p->>'entry'), '')::numeric;
      v_sl    := nullif(trim(p->>'sl'), '')::numeric;
      v_tp1   := nullif(trim(p->>'tp1'), '')::numeric;
      v_tp2   := nullif(trim(p->>'tp2'), '')::numeric;
      v_px    := nullif(trim(p->>'price'), '')::numeric;
    exception when others then
      raise exception 'entry, sl, tp1, tp2 and price must be numbers.';
    end;
    if least(v_entry, v_sl, v_tp1, v_tp2, v_px) <= 0 then
      raise exception 'Prices must be greater than zero.';
    end if;

    if p ? 'symbol' then
      sym := public.signal_symbol(p->>'symbol');
      if sym is null then raise exception 'Market "%" is not listed on the site.', left(p->>'symbol', 40); end if;
    end if;

    if ev = 'open' then
      sd := case lower(trim(coalesce(p->>'side', '')))
              when 'buy' then 'buy' when 'long' then 'buy'
              when 'sell' then 'sell' when 'short' then 'sell' end;
      ord := lower(coalesce(nullif(trim(p->>'order'), ''), 'market'));
      if sym is null then raise exception 'symbol is required.'; end if;
      if sd is null then raise exception 'side must be buy or sell.'; end if;
      if ord not in ('market','limit','stop') then raise exception 'order must be market, limit or stop.'; end if;
      if v_entry is null or v_sl is null or v_tp1 is null then
        raise exception 'entry, sl and tp1 are required: every signal ships with a stop and a target.';
      end if;
      dir := case sd when 'buy' then 1 else -1 end;
      if dir * (v_entry - v_sl) <= 0 then raise exception 'The stop must be on the losing side of the entry.'; end if;
      if dir * (v_tp1 - v_entry) <= 0 then raise exception 'tp1 must be on the winning side of the entry.'; end if;
      if v_tp2 is not null and dir * (v_tp2 - v_tp1) <= 0 then raise exception 'tp2 must be beyond tp1.'; end if;
      if ext is not null and exists (select 1 from public.signals where source = 'tradingview' and external_id = ext) then
        raise exception 'A signal with id "%" already exists. Duplicate alert ignored.', ext;
      end if;

      insert into public.signals (external_id, strategy, symbol, tv_ticker, side, order_type, timeframe,
                                  entry, sl_initial, sl, tp1, tp2, note, status, filled_at)
      values (ext, strat, sym, left(p->>'symbol', 60), sd, ord, nullif(left(trim(p->>'tf'), 10), ''),
              v_entry, v_sl, v_sl, v_tp1, v_tp2, nullif(left(trim(p->>'note'), 200), ''),
              case ord when 'market' then 'active' else 'pending' end,
              case ord when 'market' then now() end)
      returning * into s;

    else
      -- find the signal this event belongs to
      if ext is not null then
        select * into s from public.signals where source = 'tradingview' and external_id = ext for update;
      elsif sym is not null then
        select * into s from public.signals
         where symbol = sym and not done and (strat is null or strategy = strat)
         order by issued_at desc limit 1 for update;
      else
        raise exception 'Send the signal''s id, or its symbol, so the % event can be matched.', ev;
      end if;
      if s.id is null then raise exception 'No matching signal for this % event.', ev; end if;
      if s.done then raise exception 'Signal #% is already finished (%).', s.id, s.status; end if;

      dir  := case s.side when 'buy' then 1 else -1 end;
      risk := abs(s.entry - s.sl_initial);

      if ev = 'fill' then
        if s.status <> 'pending' then raise exception 'Signal #% is not pending.', s.id; end if;
        update public.signals set status = 'active', entry = coalesce(v_entry, v_px, entry), filled_at = now(), updated_at = now()
         where id = s.id returning * into s;

      elsif ev = 'update' then
        if v_sl is not null and dir * (s.entry - v_sl) < 0 and s.status = 'pending' then
          raise exception 'The stop must be on the losing side of the entry.';
        end if;
        update public.signals set sl = coalesce(v_sl, sl), tp1 = coalesce(v_tp1, tp1), tp2 = coalesce(v_tp2, tp2),
               note = coalesce(nullif(left(trim(p->>'note'), 200), ''), note), updated_at = now()
         where id = s.id returning * into s;

      elsif ev = 'tp1' then
        if s.status not in ('active','tp1') then raise exception 'Signal #% is not active.', s.id; end if;
        update public.signals set status = 'tp1', tp1_hit_at = coalesce(tp1_hit_at, now()), updated_at = now()
         where id = s.id returning * into s;

      elsif ev = 'cancel' then
        if s.status <> 'pending' then raise exception 'Only a pending signal can be cancelled; use close for an open one.'; end if;
        update public.signals set status = 'cancel', closed_at = now(), updated_at = now()
         where id = s.id returning * into s;

      else  -- tp2 | sl | be | close: the signal ends
        if s.status = 'pending' then raise exception 'Signal #% never filled; send cancel instead.', s.id; end if;
        v_px := coalesce(v_px, case ev when 'tp2' then s.tp2 when 'sl' then s.sl when 'be' then s.entry end);
        if v_px is null then raise exception 'price is required for a % event.', ev; end if;
        update public.signals
           set status = case ev when 'close' then 'closed' else ev end,
               exit_price = v_px,
               result_r = round(dir * (v_px - entry) / nullif(risk, 0), 2),
               tp1_hit_at = case when ev = 'tp2' then coalesce(tp1_hit_at, now()) else tp1_hit_at end,
               closed_at = now(), updated_at = now()
         where id = s.id returning * into s;
      end if;
    end if;
    sid := s.id;
  exception when others then
    err := sqlerrm;
  end;

  insert into public.signal_events (signal_id, event, ok, error, payload)
  values (coalesce(sid, s.id), left(ev, 20), err is null, err, p);

  if err is not null then return jsonb_build_object('ok', false, 'error', err); end if;
  return jsonb_build_object('ok', true, 'signal_id', s.id, 'status', s.status, 'symbol', s.symbol);
end $$;
revoke execute on function public.signal_ingest(jsonb) from public, anon, authenticated;
grant execute on function public.signal_ingest(jsonb) to service_role;

-- Keep the event log from growing forever (rejected alerts after 30 days; accepted ones stay).
select cron.unschedule(jobid) from cron.job where jobname = 'bt-signal-events-cleanup';
select cron.schedule('bt-signal-events-cleanup', '23 4 * * *',
  $$delete from public.signal_events where not ok and received_at < now() - interval '30 days'$$);
