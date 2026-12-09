-- market_quotes() is only used by the signed-in trade and admin pages; visitors don't need it.
revoke execute on function public.market_quotes() from public, anon;
grant execute on function public.market_quotes() to authenticated;
