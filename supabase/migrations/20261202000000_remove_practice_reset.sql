-- Demo trading has no reset. Remove the RPC, its bookkeeping columns, and the
-- direct DELETE grants that would let a browser wipe its own history.
drop function if exists public.reset_practice_account();

alter table public.practice_accounts
  drop column if exists resets,
  drop column if exists reset_at;

revoke delete on public.practice_accounts, public.practice_trades from authenticated;
