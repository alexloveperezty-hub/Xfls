# TradingView webhook

TradingView alert → this Edge Function → `public.signal_ingest()` → `public.signals`.
Every alert, accepted or rejected, is logged in `public.signal_events` (admins only).

Webhook URL:

```
https://juowrtpbinxdspbfzxio.supabase.co/functions/v1/tradingview-webhook
```

## 1. One-time setup

1. Migration `supabase/migrations/20261207014151_signals.sql` (already applied to the live project on 2026-12-07).
2. Make a secret (any random string, 24+ characters). For example in PowerShell:
   `-join ((48..57)+(65..90)+(97..122) | Get-Random -Count 40 | % {[char]$_})`
3. Store it: Supabase Dashboard → Edge Functions → Secrets → add `TV_WEBHOOK_SECRET`,
   or `supabase secrets set TV_WEBHOOK_SECRET=...`
4. Deployed on 2026-12-07 without JWT checks (TradingView cannot send a Supabase token; the secret replaces it). To redeploy:
   `supabase functions deploy tradingview-webhook --no-verify-jwt`

TradingView webhooks need a paid TradingView plan and 2-factor authentication on the account.

## 2. Test it without TradingView

```bash
curl -X POST https://juowrtpbinxdspbfzxio.supabase.co/functions/v1/tradingview-webhook \
  -H "content-type: application/json" \
  -d '{"secret":"YOUR_SECRET","event":"open","id":"test-1","symbol":"OANDA:EURUSD","side":"buy","entry":1.1000,"sl":1.0950,"tp1":1.1050,"tp2":1.1100,"tf":"60","strategy":"Manual test"}'
```

Expect `{"ok":true,"signal_id":...,"status":"active",...}`. Close it with
`{"secret":"YOUR_SECRET","event":"close","id":"test-1","price":1.1020}`. Test rows are real rows in the
signal record, so delete them in the SQL editor afterwards (`delete from signals where external_id like 'test-%';`).

## 3. The alert message

| Field | Needed for | Notes |
|---|---|---|
| `secret` | every alert | removed before anything is stored |
| `event` | | `open` (default), `fill`, `update`, `tp1`, `tp2`, `sl`, `be`, `close`, `cancel` |
| `id` | recommended | ties exits to their entry. Without it, an exit goes to the newest open signal on that symbol (and `strategy`) |
| `symbol` | `open` | TradingView ticker, e.g. `{{exchange}}:{{ticker}}`. Must be a market the site lists |
| `side` | `open` | `buy`/`sell` (or `long`/`short`) |
| `order` | | `market` (default), `limit`, `stop`. Limit/stop signals stay `pending` until a `fill` |
| `entry`, `sl`, `tp1` | `open` | required: every signal has a stop and a target |
| `tp2` | | optional second target |
| `price` | `close` | exit price. `tp2`/`sl`/`be` default to the target, stop or entry |
| `tf`, `strategy`, `note` | | shown with the signal |

What each event does:

- `tp1`: marks TP1 hit, signal stays open
- `update`: moves `sl` / `tp1` / `tp2` (e.g. stop to breakeven after TP1)
- `tp2`, `sl`, `be`, `close`: finish the signal and record the result in R
- `cancel`: withdraws a pending limit/stop signal that never filled

Result R = (exit − entry) ÷ (entry − original stop), signed by direction. A later stop move never changes the risk it's measured against.

## 4. Sending alerts from a Pine strategy

Set the alert's message to exactly `{{strategy.order.alert_message}}`, so each order sends the JSON the
script builds. Put the secret in the script's settings, not in the code, so the script itself can be shared.

```pine
//@version=6
strategy("Bullcrest EMA cross", overlay = true, process_orders_on_close = true)

secret = input.string("", "Webhook secret")
name   = "EMA 9/21"

fast = ta.ema(close, 9)
slow = ta.ema(close, 21)
atr  = ta.atr(14)
fmt(x) => str.tostring(x, format.mintick)

var string tradeId = ""
var float sl  = na
var float tp1 = na
var float tp2 = na

msg(string ev, string extra) =>
    '{"secret":"' + secret + '","event":"' + ev + '","id":"' + tradeId + '","strategy":"' + name + '"' + extra + '}'

openMsg(string side) =>
    msg("open", ',"symbol":"' + syminfo.prefix + ':' + syminfo.ticker + '","side":"' + side + '","tf":"' + timeframe.period +
     '","entry":' + fmt(close) + ',"sl":' + fmt(sl) + ',"tp1":' + fmt(tp1) + ',"tp2":' + fmt(tp2))

if strategy.position_size == 0 and ta.crossover(fast, slow)
    tradeId := "ema-" + str.tostring(time)
    sl  := close - 1.5 * atr
    tp1 := close + 1.5 * atr
    tp2 := close + 3.0 * atr
    strategy.entry("L", strategy.long, alert_message = openMsg("buy"))

if strategy.position_size == 0 and ta.crossunder(fast, slow)
    tradeId := "ema-" + str.tostring(time)
    sl  := close + 1.5 * atr
    tp1 := close - 1.5 * atr
    tp2 := close - 3.0 * atr
    strategy.entry("S", strategy.short, alert_message = openMsg("sell"))

// Exits: TradingView fills these at real prices and sends the matching alert.
strategy.exit("LX", "L", stop = sl, limit = tp2,
     alert_profit = msg("tp2", ',"price":' + fmt(tp2)), alert_loss = msg("sl", ',"price":' + fmt(sl)))
strategy.exit("SX", "S", stop = sl, limit = tp2,
     alert_profit = msg("tp2", ',"price":' + fmt(tp2)), alert_loss = msg("sl", ',"price":' + fmt(sl)))
```

This example is only there to show how the alerts are wired up. It is not a tested trading strategy:
backtest anything before publishing its signals.

Alert settings: Condition = the strategy, "Order fills only"; Message = `{{strategy.order.alert_message}}`;
Notifications → Webhook URL = the URL above. One alert per chart (symbol + timeframe).

## 5. Checking what arrived

SQL editor:

```sql
select received_at, event, ok, error, payload from signal_events order by received_at desc limit 50;
select id, symbol, side, status, entry, sl, tp1, tp2, exit_price, result_r, issued_at from signals order by issued_at desc;
```

Rejected alerts stay in the log for 30 days; accepted ones are kept.
