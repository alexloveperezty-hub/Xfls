-- Practice top-up: users add virtual money to their own practice wallet, instantly.
-- No payment, no crypto, no admin approval. It is a separate ledger kind ('topup')
-- so admins can tell self top-ups apart from their own credits.
-- Account plans (Bronze ... VIP) are unrelated: they're set by admins via admin_set_plan.

alter table public.practice_funding drop constraint if exists practice_funding_kind_check;
alter table public.practice_funding add constraint practice_funding_kind_check
  check (kind in ('starting','credit','debit','adjustment','withdrawal','topup'));

create or replace function public.practice_topup(p_amount numeric)
returns numeric          -- the new balance (funding + closed-trade P&L)
language plpgsql security definer set search_path = '' as $$
declare uid uuid := (select auth.uid()); amt numeric; today int;
begin
  if uid is null then raise exception 'Please sign in first.'; end if;
  amt := round(coalesce(p_amount, 0), 2);
  if amt < 100 then raise exception 'The minimum top-up is $100.'; end if;
  if amt > 100000 then raise exception 'The most you can add at once is $100,000.'; end if;

  insert into public.practice_accounts (user_id) values (uid) on conflict do nothing;
  if exists (select 1 from public.practice_accounts where user_id = uid and frozen) then
    raise exception 'Your account is paused, so top-ups are unavailable.';
  end if;

  -- Keep it sane: at most 10 top-ups per rolling 24 hours.
  select count(*) into today from public.practice_funding
   where user_id = uid and kind = 'topup' and created_at > now() - interval '24 hours';
  if today >= 10 then raise exception 'You''ve reached today''s top-up limit. Try again tomorrow.'; end if;

  insert into public.practice_funding (user_id, amount, kind, note, created_by)
  values (uid, amt, 'topup', 'Practice top-up', uid);

  return (select coalesce(sum(amount), 0) from public.practice_funding where user_id = uid)
       + (select coalesce(sum(pnl), 0) from public.practice_trades where user_id = uid and status = 'closed');
end $$;
revoke execute on function public.practice_topup(numeric) from public, anon;
grant execute on function public.practice_topup(numeric) to authenticated;
