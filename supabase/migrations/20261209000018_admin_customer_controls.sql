-- More admin control over customers:
--   1. Account control: edit name / email, block sign-in, delete the account
--      (password-reset links are sent from the admin's browser; only the log entry is here).
--   2. A user's copy trading: see what they copy, change the amount, stop it.
--   4. Admin activity log: who changed what, when.
--   5. Private customer notes, visible to admins only.
--
-- As before, the browser only calls admin_* functions; each one starts with assert_admin().

-- ======================================================================
-- 4. Activity log
-- ======================================================================
create table if not exists public.admin_log (
  id           bigint generated always as identity primary key,
  at           timestamptz not null default now(),
  admin_id     uuid,                -- no FKs: entries must survive the admin or user being deleted
  admin_email  text,
  target_user  uuid,
  target_email text,
  action       text not null,
  details      jsonb not null default '{}'::jsonb
);
create index if not exists admin_log_at_idx     on public.admin_log (at desc);
create index if not exists admin_log_target_idx on public.admin_log (target_user, at desc);
alter table public.admin_log enable row level security;          -- no policies: only definer functions touch it
revoke all on public.admin_log from anon, authenticated;

-- Writes one entry, but only when the person making the change is an admin. Changes made by
-- users themselves, by sign-up triggers or by the server's price engine are not logged.
create or replace function public.admin_log_write(p_action text, p_target uuid, p_details jsonb default '{}'::jsonb)
returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid());
begin
  if me is null or not exists (select 1 from public.admins where user_id = me) then return; end if;
  insert into public.admin_log (admin_id, admin_email, target_user, target_email, action, details)
  values (me, (select email from auth.users where id = me), p_target,
          (select email from auth.users where id = p_target), p_action, coalesce(p_details, '{}'::jsonb));
end $$;
revoke execute on function public.admin_log_write(text, uuid, jsonb) from public, anon, authenticated;

-- ---------- Triggers on what the existing admin functions change ----------
create or replace function public.log_funding() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public.admin_log_write('funding', new.user_id,
    jsonb_build_object('kind', new.kind, 'amount', new.amount, 'note', new.note));
  return null;
end $$;
drop trigger if exists admin_log_funding on public.practice_funding;
create trigger admin_log_funding after insert on public.practice_funding
  for each row when (new.kind in ('credit', 'debit', 'adjustment')) execute function public.log_funding();

create or replace function public.log_profile() returns trigger
language plpgsql security definer set search_path = '' as $$
declare d jsonb := '{}'::jsonb;
begin
  if new.id = (select auth.uid()) then return null; end if;            -- an admin editing their own account page
  if (old.plan, old.plan_status, old.trial_ends_at, old.current_period_end) is distinct from
     (new.plan, new.plan_status, new.trial_ends_at, new.current_period_end) then
    perform public.admin_log_write('plan_changed', new.id, jsonb_build_object(
      'from', old.plan, 'to', new.plan, 'trial_ends_at', new.trial_ends_at));
  end if;
  if old.account_manager_id is distinct from new.account_manager_id then
    perform public.admin_log_write('manager_changed', new.id, jsonb_build_object(
      'from', (select email from auth.users where id = old.account_manager_id),
      'to',   (select email from auth.users where id = new.account_manager_id)));
  end if;
  if old.display_name is distinct from new.display_name then d := d || jsonb_build_object('name_from', old.display_name, 'name_to', new.display_name); end if;
  if old.email is distinct from new.email then d := d || jsonb_build_object('email_from', old.email, 'email_to', new.email); end if;
  if d <> '{}'::jsonb then perform public.admin_log_write('profile_changed', new.id, d); end if;
  return null;
end $$;
drop trigger if exists admin_log_profile on public.profiles;
create trigger admin_log_profile after update on public.profiles
  for each row execute function public.log_profile();

create or replace function public.log_freeze() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public.admin_log_write(case when new.frozen then 'trading_frozen' else 'trading_unfrozen' end, new.user_id,
    jsonb_build_object('reason', new.frozen_reason));
  return null;
end $$;
drop trigger if exists admin_log_freeze on public.practice_accounts;
create trigger admin_log_freeze after update of frozen on public.practice_accounts
  for each row when (old.frozen is distinct from new.frozen) execute function public.log_freeze();

create or replace function public.log_admin_close() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public.admin_log_write('trade_closed', new.user_id, jsonb_build_object(
    'symbol', new.symbol, 'side', new.side, 'margin', new.margin, 'pnl', new.pnl, 'source', new.source));
  return null;
end $$;
drop trigger if exists admin_log_close on public.practice_trades;
create trigger admin_log_close after update on public.practice_trades
  for each row when (old.status = 'open' and new.status = 'closed' and new.close_reason = 'admin')
  execute function public.log_admin_close();

create or replace function public.log_admins() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then perform public.admin_log_write('admin_added', new.user_id, '{}'::jsonb);
  elsif tg_op = 'DELETE' then perform public.admin_log_write('admin_removed', old.user_id, '{}'::jsonb);
  elsif old.is_manager is distinct from new.is_manager then
    perform public.admin_log_write(case when new.is_manager then 'made_manager' else 'made_general_admin' end, new.user_id, '{}'::jsonb);
  end if;
  return null;
end $$;
drop trigger if exists admin_log_admins on public.admins;
create trigger admin_log_admins after insert or delete or update of is_manager on public.admins
  for each row execute function public.log_admins();

create or replace function public.log_copy_traders() returns trigger
language plpgsql security definer set search_path = '' as $$
declare d jsonb;
begin
  if tg_op = 'INSERT' then
    perform public.admin_log_write('copy_trader_created', null, jsonb_build_object('id', new.id, 'name', new.name, 'pattern', new.pattern));
  elsif tg_op = 'DELETE' then
    perform public.admin_log_write('copy_trader_deleted', null, jsonb_build_object('id', old.id, 'name', old.name));
  else
    d := jsonb_build_object('id', new.id, 'name', new.name);
    if old.name is distinct from new.name then d := d || jsonb_build_object('name_from', old.name); end if;
    if old.pattern is distinct from new.pattern then d := d || jsonb_build_object('pattern_from', old.pattern, 'pattern_to', new.pattern); end if;
    if old.active is distinct from new.active then d := d || jsonb_build_object('active', new.active); end if;
    if old.description is distinct from new.description then d := d || jsonb_build_object('description', true); end if;
    if old.avatar is distinct from new.avatar then d := d || jsonb_build_object('picture', true); end if;
    if (d - 'id' - 'name') <> '{}'::jsonb then perform public.admin_log_write('copy_trader_edited', null, d); end if;
  end if;
  return null;
end $$;
drop trigger if exists admin_log_copy_traders on public.copy_traders;
create trigger admin_log_copy_traders after insert or update or delete on public.copy_traders
  for each row execute function public.log_copy_traders();

create or replace function public.log_settings() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public.admin_log_write('starting_amount', null, jsonb_build_object('from', old.starting_funding, 'to', new.starting_funding));
  return null;
end $$;
drop trigger if exists admin_log_settings on public.practice_settings;
create trigger admin_log_settings after update on public.practice_settings
  for each row when (old.starting_funding is distinct from new.starting_funding) execute function public.log_settings();

-- ---------- Reading the log ----------
create or replace function public.admin_activity(p_user uuid default null, p_limit int default 100)
returns table (id bigint, at timestamptz, admin_email text, admin_name text, target_user uuid, target_email text,
               target_name text, action text, details jsonb)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.assert_admin();
  return query
  select l.id, l.at, l.admin_email,
         coalesce(nullif(a.display_name, ''), nullif(ap.display_name, ''), split_part(l.admin_email, '@', 1)),
         l.target_user, coalesce(tp.email, l.target_email), tp.display_name, l.action, l.details
  from public.admin_log l
  left join public.admins a on a.user_id = l.admin_id
  left join public.profiles ap on ap.id = l.admin_id
  left join public.profiles tp on tp.id = l.target_user
  where p_user is null or l.target_user = p_user
  order by l.at desc, l.id desc
  limit least(greatest(coalesce(p_limit, 100), 1), 500);
end $$;

-- An entry for something done outside the database (a password-reset email sent from the browser).
create or replace function public.admin_log_event(p_user uuid, p_action text)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.assert_admin();
  if p_action not in ('reset_link_sent') then raise exception 'Unknown action.'; end if;
  perform public.admin_log_write(p_action, p_user, '{}'::jsonb);
end $$;

-- ======================================================================
-- 1. Account control
-- ======================================================================
-- Why an account was blocked (the block itself is auth.users.banned_until).
create table if not exists public.account_blocks (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  reason     text check (char_length(reason) <= 200),
  blocked_by uuid references auth.users(id) on delete set null,
  blocked_at timestamptz not null default now()
);
alter table public.account_blocks enable row level security;     -- no policies: only definer functions touch it
revoke all on public.account_blocks from anon, authenticated;

-- Admins can't use these on admins (remove admin access first) or on themselves.
create or replace function public.assert_customer(p_user uuid) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_user = (select auth.uid()) then raise exception 'You can''t do that to your own account.'; end if;
  if exists (select 1 from public.admins where user_id = p_user) then
    raise exception 'That user is an admin. Remove their admin access first.';
  end if;
  if not exists (select 1 from auth.users where id = p_user) then raise exception 'User not found.'; end if;
end $$;
revoke execute on function public.assert_customer(uuid) from public, anon, authenticated;

-- Name and sign-in email. Email changes take effect straight away (no confirmation email);
-- the user signs in with the new address and the same password.
create or replace function public.admin_set_profile(p_user uuid, p_name text, p_email text)
returns void
language plpgsql security definer set search_path = '' as $$
declare e text := lower(trim(coalesce(p_email, ''))); n text := trim(coalesce(p_name, ''));
begin
  perform public.assert_admin();
  if not exists (select 1 from public.profiles where id = p_user) then raise exception 'User not found.'; end if;
  if char_length(n) > 80 then raise exception 'Name is too long (80 characters max).'; end if;
  if e !~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' or char_length(e) > 254 then raise exception 'Enter a valid email address.'; end if;

  update public.profiles set display_name = nullif(n, ''), updated_at = now()
   where id = p_user and display_name is distinct from nullif(n, '');

  if e is distinct from (select lower(email) from auth.users where id = p_user) then
    if p_user <> (select auth.uid()) and exists (select 1 from public.admins where user_id = p_user) then
      raise exception 'That user is an admin. Admins change their own email.';
    end if;
    if exists (select 1 from auth.users where lower(email) = e and id <> p_user) then
      raise exception 'Another account already uses that email.';
    end if;
    update auth.users
       set email = e, email_change = '', email_change_token_new = '', email_change_token_current = '',
           email_change_confirm_status = 0, updated_at = now()
     where id = p_user;
    update auth.identities
       set identity_data = identity_data || jsonb_build_object('email', e), updated_at = now()
     where user_id = p_user and provider = 'email';
    -- profiles.email follows via the on_auth_user_email_changed trigger (and that change is logged)
  end if;
end $$;

-- Block / unblock sign-in. Blocking also signs the user out everywhere: their saved
-- sessions are deleted, and the site signs them out on their next page load or within a minute.
create or replace function public.admin_set_blocked(p_user uuid, p_blocked boolean, p_reason text default null)
returns void
language plpgsql security definer set search_path = '' as $$
declare r text := nullif(left(trim(coalesce(p_reason, '')), 200), '');
begin
  perform public.assert_admin();
  perform public.assert_customer(p_user);
  if p_blocked then
    update auth.users set banned_until = now() + interval '100 years', updated_at = now() where id = p_user;
    delete from auth.sessions where user_id = p_user;          -- also removes their refresh tokens
    insert into public.account_blocks (user_id, reason, blocked_by) values (p_user, r, (select auth.uid()))
    on conflict (user_id) do update set reason = excluded.reason, blocked_by = excluded.blocked_by, blocked_at = now();
    perform public.admin_log_write('signin_blocked', p_user, jsonb_build_object('reason', r));
  else
    update auth.users set banned_until = null, updated_at = now() where id = p_user;
    delete from public.account_blocks where user_id = p_user;
    perform public.admin_log_write('signin_unblocked', p_user, '{}'::jsonb);
  end if;
end $$;

-- Is the signed-in user blocked? The site checks this on every page and signs them out.
create or replace function public.my_block_status()
returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'blocked', coalesce((select banned_until > now() from auth.users where id = (select auth.uid())), false),
    'reason',  (select reason from public.account_blocks where user_id = (select auth.uid())))
$$;

-- Permanently deletes the account and everything in it (profile, trades, funding, follows,
-- withdrawals, notes). The admin must type the user's email to confirm.
create or replace function public.admin_delete_user(p_user uuid, p_confirm_email text)
returns void
language plpgsql security definer set search_path = '' as $$
declare e text; d jsonb;
begin
  perform public.assert_admin();
  perform public.assert_customer(p_user);
  select email into e from auth.users where id = p_user;
  if lower(trim(coalesce(p_confirm_email, ''))) <> lower(e) then raise exception 'The email you typed doesn''t match this account.'; end if;
  select jsonb_build_object('email', e, 'name', p.display_name, 'plan', p.plan, 'signed_up', p.created_at)
    into d from public.profiles p where p.id = p_user;
  perform public.admin_log_write('account_deleted', p_user, coalesce(d, jsonb_build_object('email', e)));
  delete from auth.users where id = p_user;                   -- everything else cascades
end $$;

-- ======================================================================
-- 2. A user's copy trading
-- ======================================================================
create or replace function public.admin_user_follows(p_user uuid)
returns table (trader_id text, name text, active boolean, allocation numeric, since timestamptz, open_trades int, open_margin numeric, closed_pnl numeric)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.assert_admin();
  return query
  select f.trader_id, coalesce(c.name, f.trader_id), coalesce(c.active, false), f.allocation, f.created_at,
         (select count(*)::int from public.practice_trades t where t.user_id = p_user and t.source = f.trader_id and t.status = 'open'),
         (select coalesce(sum(t.margin), 0) from public.practice_trades t where t.user_id = p_user and t.source = f.trader_id and t.status = 'open'),
         (select coalesce(sum(t.pnl), 0) from public.practice_trades t where t.user_id = p_user and t.source = f.trader_id and t.status = 'closed')
  from public.practice_follows f
  left join public.copy_traders c on c.id = f.trader_id
  where f.user_id = p_user
  order by f.created_at;
end $$;

create or replace function public.admin_set_follow(p_user uuid, p_trader text, p_allocation numeric)
returns void
language plpgsql security definer set search_path = '' as $$
declare old_a numeric;
begin
  perform public.assert_admin();
  if not (p_allocation >= 100 and p_allocation <= 1000000) then raise exception 'Enter an amount between $100 and $1,000,000.'; end if;
  select allocation into old_a from public.practice_follows where user_id = p_user and trader_id = p_trader for update;
  if not found then raise exception 'This user isn''t copying that trader any more.'; end if;
  update public.practice_follows set allocation = round(p_allocation, 2) where user_id = p_user and trader_id = p_trader;
  perform public.admin_log_write('copy_amount_changed', p_user, jsonb_build_object('trader', p_trader, 'from', old_a, 'to', round(p_allocation, 2)));
end $$;

-- Stops the user copying a trader. With p_close, that trader's open copied trades are closed
-- at the current server price (shown to the user as "Closed by admin").
create or replace function public.admin_stop_follow(p_user uuid, p_trader text, p_close boolean default true)
returns int
language plpgsql security definer set search_path = '' as $$
declare t record; n int := 0; a numeric;
begin
  perform public.assert_admin();
  delete from public.practice_follows where user_id = p_user and trader_id = p_trader returning allocation into a;
  if not found then raise exception 'This user isn''t copying that trader any more.'; end if;
  if coalesce(p_close, false) then
    for t in select id from public.practice_trades where user_id = p_user and source = p_trader and status = 'open' loop
      perform public.admin_close_trade(t.id);
      n := n + 1;
    end loop;
  end if;
  perform public.admin_log_write('copy_stopped', p_user, jsonb_build_object('trader', p_trader, 'allocation', a, 'closed_trades', n));
  return n;
end $$;

-- ======================================================================
-- 5. Customer notes (admins only; users never see them)
-- ======================================================================
create table if not exists public.customer_notes (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references auth.users(id) on delete cascade,
  author_id  uuid references auth.users(id) on delete set null,
  body       text not null check (char_length(trim(body)) between 1 and 2000),
  created_at timestamptz not null default now()
);
create index if not exists customer_notes_user_idx on public.customer_notes (user_id, created_at desc);
alter table public.customer_notes enable row level security;     -- no policies: only definer functions touch it
revoke all on public.customer_notes from anon, authenticated;

create or replace function public.admin_list_notes(p_user uuid)
returns table (id bigint, body text, created_at timestamptz, author_id uuid, author_name text)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.assert_admin();
  return query
  select n.id, n.body, n.created_at, n.author_id,
         coalesce(nullif(a.display_name, ''), nullif(p.display_name, ''), split_part(p.email, '@', 1), 'Deleted admin')
  from public.customer_notes n
  left join public.admins a on a.user_id = n.author_id
  left join public.profiles p on p.id = n.author_id
  where n.user_id = p_user
  order by n.created_at desc;
end $$;

create or replace function public.admin_add_note(p_user uuid, p_body text)
returns bigint
language plpgsql security definer set search_path = '' as $$
declare nid bigint; b text := trim(coalesce(p_body, ''));
begin
  perform public.assert_admin();
  if b = '' then raise exception 'Write something first.'; end if;
  if char_length(b) > 2000 then raise exception 'Notes are limited to 2,000 characters.'; end if;
  if not exists (select 1 from public.profiles where id = p_user) then raise exception 'User not found.'; end if;
  insert into public.customer_notes (user_id, author_id, body) values (p_user, (select auth.uid()), b) returning id into nid;
  perform public.admin_log_write('note_added', p_user, jsonb_build_object('note', left(b, 120)));
  return nid;
end $$;

create or replace function public.admin_delete_note(p_id bigint)
returns void
language plpgsql security definer set search_path = '' as $$
declare n public.customer_notes;
begin
  perform public.assert_admin();
  delete from public.customer_notes where id = p_id returning * into n;
  if not found then raise exception 'That note was already deleted.'; end if;
  perform public.admin_log_write('note_deleted', n.user_id, jsonb_build_object('note', left(n.body, 120)));
end $$;

-- ======================================================================
-- Account list: add sign-in status, block and note count
-- ======================================================================
drop function if exists public.admin_list_accounts();
create function public.admin_list_accounts()
returns table (user_id uuid, email text, display_name text, signed_up timestamptz, opened boolean, is_admin boolean,
               funded numeric, withdrawn numeric, net numeric, open_count int, open_margin numeric, last_activity timestamptz,
               plan text, plan_status text, billing_period text, trial_ends_at timestamptz, current_period_end timestamptz,
               frozen boolean, frozen_reason text, manager_id uuid, manager_name text,
               blocked boolean, block_reason text, email_confirmed boolean, last_sign_in timestamptz, notes int, copying int)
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
         coalesce(nullif(m.display_name, ''), nullif(mp.display_name, ''), split_part(mp.email, '@', 1)),
         coalesce(u.banned_until > now(), false), b.reason, (u.email_confirmed_at is not null), u.last_sign_in_at,
         (select count(*)::int from public.customer_notes n where n.user_id = p.id),
         (select count(*)::int from public.practice_follows pf where pf.user_id = p.id)
  from public.profiles p
  left join auth.users u on u.id = p.id
  left join public.account_blocks b on b.user_id = p.id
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

-- ---------- Grants ----------
revoke execute on function
  public.admin_list_accounts(), public.admin_activity(uuid, int), public.admin_log_event(uuid, text),
  public.admin_set_profile(uuid, text, text), public.admin_set_blocked(uuid, boolean, text), public.admin_delete_user(uuid, text),
  public.admin_user_follows(uuid), public.admin_set_follow(uuid, text, numeric), public.admin_stop_follow(uuid, text, boolean),
  public.admin_list_notes(uuid), public.admin_add_note(uuid, text), public.admin_delete_note(bigint),
  public.my_block_status()
from public, anon;
grant execute on function
  public.admin_list_accounts(), public.admin_activity(uuid, int), public.admin_log_event(uuid, text),
  public.admin_set_profile(uuid, text, text), public.admin_set_blocked(uuid, boolean, text), public.admin_delete_user(uuid, text),
  public.admin_user_follows(uuid), public.admin_set_follow(uuid, text, numeric), public.admin_stop_follow(uuid, text, boolean),
  public.admin_list_notes(uuid), public.admin_add_note(uuid, text), public.admin_delete_note(bigint),
  public.my_block_status()
to authenticated;
-- Trigger functions are never called directly
revoke execute on function public.log_funding(), public.log_profile(), public.log_freeze(), public.log_admin_close(),
  public.log_admins(), public.log_copy_traders(), public.log_settings() from public, anon, authenticated;
