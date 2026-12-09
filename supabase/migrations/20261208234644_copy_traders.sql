-- Copy traders, managed by admins.
--
-- Before this, the six copy traders were hardcoded in js/trade.js. Now each one is a
-- row here: a name, a description, an optional picture and a PATTERN. The pattern is
-- a key into js/copy-patterns.js, which holds the trading behaviour (markets, how often
-- it trades, hold time, size, risk). Admins only pick name / picture / description /
-- pattern; the trades themselves are simulated in the copier's browser, as before.
--
-- Everyone signed in can read the list. Only the admin_* functions below write it.

create table if not exists public.copy_traders (
  id          text primary key check (id ~ '^[a-z]{2,20}$'),   -- also used as practice_trades.source
  name        text not null check (char_length(trim(name)) between 2 and 40),
  description text not null default '' check (char_length(description) <= 200),
  avatar      text check (avatar is null or (avatar ~ '^data:image/(png|jpeg|webp);base64,' and char_length(avatar) <= 150000)),
  pattern     text not null check (pattern ~ '^[a-z_]{2,30}$'),
  active      boolean not null default true,                    -- false = paused: not listed, places no new trades
  sort        int not null default 0,
  created_by  uuid references auth.users(id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

alter table public.copy_traders enable row level security;
drop policy if exists "read copy traders" on public.copy_traders;
create policy "read copy traders" on public.copy_traders for select to authenticated using (true);
revoke all on public.copy_traders from anon, authenticated;
grant select on public.copy_traders to authenticated;

-- The six original traders keep their ids, so existing follows and trade history still match.
insert into public.copy_traders (id, name, description, pattern, sort) values
  ('atlas',     'Atlas FX',         'Intraday trades on forex majors',          'forex_intraday',    1),
  ('northwind', 'Northwind Swing',  'Longer holds on gold, silver and indices', 'metals_swing',      2),
  ('kestrel',   'Kestrel Crypto',   'Momentum trades on major coins',           'crypto_momentum',   3),
  ('meridian',  'Meridian Macro',   'Diversified, few trades, small size',      'macro_diversified', 4),
  ('tidewater', 'Tidewater Energy', 'Crude oil and natural gas',                'energy_swing',      5),
  ('orchid',    'Orchid Scalper',   'Quick in-and-out on forex and indices',    'fast_scalper',      6)
on conflict (id) do nothing;

-- ---------- Admin: list (with how many users copy each one) ----------
create or replace function public.admin_list_copy_traders()
returns table (id text, name text, description text, avatar text, pattern text, active boolean, sort int,
               created_at timestamptz, copiers int, open_trades int)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.assert_admin();
  return query
  select c.id, c.name, c.description, c.avatar, c.pattern, c.active, c.sort, c.created_at,
         (select count(*)::int from public.practice_follows f where f.trader_id = c.id),
         (select count(*)::int from public.practice_trades t where t.source = c.id and t.status = 'open')
  from public.copy_traders c
  order by c.sort, c.created_at;
end $$;

-- ---------- Admin: create or edit ----------
-- p_id null = create. The id is made from the name (letters only) and kept forever,
-- so renaming a trader later doesn't break anyone's history.
create or replace function public.admin_save_copy_trader(p_id text, p_name text, p_description text,
                                                         p_avatar text, p_pattern text, p_active boolean default true)
returns text
language plpgsql security definer set search_path = '' as $$
declare base text; new_id text; n int := 0;
begin
  perform public.assert_admin();
  if char_length(trim(coalesce(p_name, ''))) < 2 then raise exception 'Give the trader a name (at least 2 characters).'; end if;

  if p_id is null then
    base := left(regexp_replace(lower(p_name), '[^a-z]', '', 'g'), 16);
    if char_length(base) < 2 then base := 'trader'; end if;
    new_id := base;
    while exists (select 1 from public.copy_traders where id = new_id) loop
      n := n + 1;   -- atlas -> atlasb -> atlasc ... (ids are letters only)
      new_id := base || chr(97 + (n % 26)) || case when n >= 26 then chr(97 + (n / 26) % 26) else '' end;
    end loop;
    insert into public.copy_traders (id, name, description, avatar, pattern, active, sort, created_by)
    values (new_id, trim(p_name), trim(coalesce(p_description, '')), nullif(p_avatar, ''), p_pattern, coalesce(p_active, true),
            coalesce((select max(sort) from public.copy_traders), 0) + 1, (select auth.uid()));
    return new_id;
  end if;

  update public.copy_traders
     set name = trim(p_name), description = trim(coalesce(p_description, '')), avatar = nullif(p_avatar, ''),
         pattern = p_pattern, active = coalesce(p_active, active), updated_at = now()
   where id = p_id;
  if not found then raise exception 'Copy trader not found.'; end if;
  return p_id;
end $$;

-- ---------- Admin: delete ----------
-- Removes the trader and everyone's follow of it. Copied trades that are still open stay
-- open (their stop loss / take profit still run on the server); users can close them.
create or replace function public.admin_delete_copy_trader(p_id text)
returns int
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  perform public.assert_admin();
  delete from public.practice_follows where trader_id = p_id;
  get diagnostics n = row_count;
  delete from public.copy_traders where id = p_id;
  if not found then raise exception 'Copy trader not found.'; end if;
  return n;
end $$;

revoke execute on function public.admin_list_copy_traders(), public.admin_save_copy_trader(text, text, text, text, text, boolean),
  public.admin_delete_copy_trader(text) from public, anon;
grant execute on function public.admin_list_copy_traders(), public.admin_save_copy_trader(text, text, text, text, text, boolean),
  public.admin_delete_copy_trader(text) to authenticated;
