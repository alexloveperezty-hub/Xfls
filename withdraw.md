# Mock withdrawals: design notes

> **Status (2 Dec 2026): built, in a simpler instant form.** What shipped is in
> `supabase/migrations/20261202005236_withdrawals_managers.sql`, the **Withdraw**
> tab in `trade.html` / `js/trade.js`, and the admin modal's History tab. It
> differs from the design below like this:
>
> | This document | What was built |
> |---|---|
> | Request → admin approves → paid (§3–4) | **Instant.** `practice_withdraw()` writes the `withdrawal` ledger row immediately; no approval step, no `pending` state. |
> | `method` label only, no address (§5) | User picks a **test network** from `withdrawal_networks` (Sepolia, Amoy, BSC Testnet, Bitcoin Testnet, Solana Devnet, TRON Nile) and enters a **test wallet address**, checked against that network's format. Nothing is sent. |
> | "Contact an admin" | Each user has an **account manager** (an admin, `profiles.account_manager_id`), shown on the account page, the Withdraw tab and in banners. |
> | Withdrawable formula (§2) | Same: `min(balance, equity) − margin in use` (`practice_withdrawable_for`). No pending term, because nothing is pending. |
>
> The approval-flow design below is still a valid next step if you want admins
> to review withdrawals before they go through.

A study document for adding a **simulated** withdrawal screen to the practice
trading account. Nothing here moves real money. It is written against the code
as it stands on 2 Dec 2026, so every table and function it mentions exists
today unless it is marked **new**.

---

## 1. What it builds on

Withdrawals don't need a new money system. They plug into the one funding
already uses.

| Existing piece | Where | What withdrawals use it for |
|---|---|---|
| `practice_funding` ledger | `20261202001808_practice_funding.sql` | A paid-out withdrawal is just one more ledger row with a negative amount. |
| Balance rule: funding + closed P&L | `practice_stats()`, `js/trade.js` `totals()` | The balance falls automatically once the withdrawal row exists. Nothing else changes. |
| Free-margin check | `practice_open()` in `20261202001915_server_market.sql` | Must also subtract money that's waiting to be withdrawn, so it can't be traded with. |
| Row lock on `practice_accounts` | `practice_open()` (`for update`) | The same lock stops a withdrawal and a trade spending the same dollars at once. |
| `assert_admin()` and the admin page | funding migration, `js/admin.js` | Admins approve or reject requests. |
| Freeze flag | `practice_accounts.frozen` (`20261202001945_admin_controls.sql`) | Frozen accounts can't request withdrawals. |
| Server prices | `market_close_px()` | Values open positions when working out how much can be withdrawn. |

Rule of thumb: **the ledger is the only thing that changes a balance.**
Withdrawals add rows to it. They never edit rows or keep a balance of their own.

---

## 2. Where money sits

```
                 ┌───────────────── balance (funding + closed P&L) ─────────────────┐
                 │                                                                   │
  equity = balance + open P&L
                 │ margin in use │ pending withdrawals │      withdrawable           │
                 └───────────────┴─────────────────────┴─────────────────────────────┘
```

- **Pending withdrawals** are set aside: they can't be traded with or requested twice.
- **Withdrawable** is what the form allows:

```
withdrawable = min(balance, equity) − margin in use − pending withdrawals
```

`min(balance, equity)` stops someone withdrawing profit from trades that are
still open. Open profit doesn't count until the trade closes, but open losses
do reduce the amount right away.

---

## 3. Two ways to set money aside

| | **A. Reserve (recommended)** | B. Hold in the ledger |
|---|---|---|
| On request | Insert a `pending` request. Nothing goes in the ledger. | Insert a request **and** a −amount ledger row. |
| On approval | Insert one −amount ledger row (`kind = 'withdrawal'`). | Nothing more. |
| On reject or cancel | Nothing. | Insert a +amount refund row. |
| Balance while pending | Unchanged; withdrawable goes down. | Goes down straight away. |
| Ledger noise | One row per paid-out withdrawal. | Two extra rows for every rejected request. |
| Must change | `practice_open` and the client must subtract pending. | Nothing, because the balance already dropped. |

**Use A.** The ledger then only contains money that actually moved, and the
user's balance doesn't swing back and forth when requests are rejected. The
cost is one extra subtraction in `practice_open`.

---

## 4. States

```
            request                approve
  (none) ───────────▶ pending ───────────────▶ paid      (ledger row written)
                        │  │
             cancel     │  │  reject
           (by user)    ▼  ▼
                  cancelled  rejected                    (no ledger row)
```

- Only `pending` can change.
- `paid`, `rejected` and `cancelled` are final.
- A user can cancel their own pending request. Only an admin can approve or reject one.
- Optional later: auto-approve under a threshold (for example, at most $500 and the account is older than 7 days).

---

## 5. Schema (new)

```sql
-- Withdrawals are a new kind of ledger row
alter table public.practice_funding drop constraint practice_funding_kind_check;
alter table public.practice_funding add constraint practice_funding_kind_check
  check (kind in ('starting','credit','debit','adjustment','withdrawal'));

create table public.practice_withdrawals (
  id           bigint generated always as identity primary key,
  user_id      uuid not null references auth.users(id) on delete cascade,
  amount       numeric not null check (amount >= 10 and amount <= 1000000),
  method       text not null check (method in ('bank','card','crypto')),   -- a label only
  status       text not null default 'pending'
                 check (status in ('pending','paid','rejected','cancelled')),
  user_note    text check (char_length(user_note) <= 200),
  admin_note   text check (char_length(admin_note) <= 200),
  funding_id   bigint references public.practice_funding(id),  -- set when paid
  decided_by   uuid references auth.users(id) on delete set null,
  created_at   timestamptz not null default now(),
  decided_at   timestamptz
);
create index on public.practice_withdrawals (user_id, created_at desc);
create index on public.practice_withdrawals (status) where status = 'pending';

-- Same pattern as funding: read your own, admins read everything, nobody writes directly
alter table public.practice_withdrawals enable row level security;
create policy "read own withdrawals" on public.practice_withdrawals
  for select to authenticated using (user_id = (select auth.uid()) or (select public.is_admin()));
revoke all on public.practice_withdrawals from anon, authenticated;
grant select on public.practice_withdrawals to authenticated;
```

**No real payout details.** `method` is a label, and there is deliberately no
column for an account number, card number or wallet address. A mock screen must
never collect real financial details. See §9.

---

## 6. Server functions (new)

All `security definer`, `set search_path = ''`, like the existing ones.

### 6.1 Shared helper

```sql
-- How much this user could withdraw right now.
create function public.practice_withdrawable(p_user uuid) returns numeric
language sql stable security definer set search_path = '' as $$
  with b as (
    select coalesce((select sum(amount) from public.practice_funding where user_id = p_user), 0)
         + coalesce((select sum(pnl) from public.practice_trades where user_id = p_user and status = 'closed'), 0) as balance
  ), o as (
    select coalesce(sum(margin), 0) as used,
           coalesce(sum(public.practice_pnl(margin, leverage, entry, side, public.market_close_px(symbol, side))), 0) as open_pnl
    from public.practice_trades where user_id = p_user and status = 'open'
  ), p as (
    select coalesce(sum(amount), 0) as pending
    from public.practice_withdrawals where user_id = p_user and status = 'pending'
  )
  select greatest(0, least(b.balance, b.balance + o.open_pnl) - o.used - p.pending) from b, o, p
$$;
```

### 6.2 User: request

```
practice_request_withdrawal(p_amount numeric, p_method text, p_note text) → practice_withdrawals
  1. Signed in? Not frozen? Amount and method valid?
  2. Lock the account row: select … from practice_accounts where user_id = uid for update
     (the same lock practice_open takes, so a trade and a withdrawal can't race)
  3. Only one pending request at a time (optional rule, keeps the UI simple)
  4. if p_amount > practice_withdrawable(uid) → raise 'You can withdraw up to $X.'
  5. insert the pending request; return it
```

### 6.3 User: cancel

```
practice_cancel_withdrawal(p_id bigint) → practice_withdrawals
  update … set status = 'cancelled', decided_at = now()
   where id = p_id and user_id = uid and status = 'pending' returning *
  (returns null if it was already decided)
```

### 6.4 Admin: decide

```
admin_decide_withdrawal(p_id bigint, p_approve boolean, p_note text) → practice_withdrawals
  1. assert_admin()
  2. select the request for update; it must still be 'pending'
  3. lock that user's practice_accounts row
  4. if approving:
       re-check: amount <= practice_withdrawable(user) + amount   -- its own reserve is included
         (losses since the request could make it unaffordable → raise, admin rejects instead)
       insert into practice_funding (user_id, amount, kind, note, created_by)
         values (user, -amount, 'withdrawal', 'Withdrawal #' || id, auth.uid())
         returning id → funding_id
       status = 'paid'
     else:
       status = 'rejected'
  5. set admin_note, decided_by, decided_at; return the row
```

### 6.5 Admin: list

```
admin_list_withdrawals(p_status text default 'pending') → table(… + email)
  same shape as admin_funding_history: join profiles for the email
```

### 6.6 Changes to existing code

| Where | Change |
|---|---|
| `practice_open()` | `free := bal + open_pnl - used - pending;` where `pending` is the sum of the user's pending withdrawals. Without this, a user could request $5,000 and then trade with the same $5,000. |
| Stop out in `market_tick()` | **No change.** Stop out protects against losses on open trades, and pending money is still part of the balance. If losses push withdrawable below a pending request, approval fails at step 4 and the admin rejects it. |
| `admin_list_accounts()` | Optionally add a `pending_withdrawals` column so admins can see it in the table. |

---

## 7. Screens

### 7.1 User: `withdraw.html` (or a "Withdraw" tab on `trade.html`)

```
┌ Withdraw ─────────────────────────────────────────────┐
│ Balance $9,587.45   In trades $1,500.00   Pending $0  │
│ Available to withdraw                      $8,087.45  │
│                                                       │
│ Amount  [ 1000          ]   Method ( ) Bank (•) Crypto│
│ Note    [ optional      ]                             │
│ [ Request withdrawal ]                                │
│ Simulated. No money is sent anywhere.                 │
├ Your requests ────────────────────────────────────────┤
│ 2 Dec  $1,000.00  Crypto  Pending    [Cancel]         │
│ 28 Nov $500.00    Bank    Paid                        │
│ 20 Nov $2,000.00  Bank    Rejected: "Open review"     │
└───────────────────────────────────────────────────────┘
```

- **Available to withdraw** comes from a `practice_withdrawable()` RPC (grant it for `auth.uid()` only, or add a no-argument wrapper). Don't compute it in the browser; the server number is the one that counts.
- Poll every 5 s, like the trade page, so "Pending" turns into "Paid" without a reload.
- Reuse `.acct-card`, `.tr-summary`, `.tr-table` and `.form-msg`.

### 7.2 Admin: a "Withdrawals" card on `admin.html` plus a tab in the user modal

- **Queue card:** a list of pending requests (user, amount, method, requested time, user's withdrawable now) with Approve and Reject buttons and an optional note. Rejecting asks for a reason.
- **User modal → History tab:** add a "Withdrawals" table under Funding.
- **Summary strip:** add a "Pending withdrawals" total.

### 7.3 Trade page

- `totals()` in `js/trade.js` should subtract pending from `free`, matching the server.
- `load()` already announces funding changes. A paid withdrawal shows up as a funding drop, so the existing message ("$X was taken from your account by an admin") would be wrong. Look at the newest ledger row's `kind` and say "Withdrawal of $X paid" instead.

---

## 8. Step by step: one withdrawal, start to finish

1. The user opens the Withdraw screen. The page calls `practice_withdrawable()` and gets $8,087.45.
2. The user requests $1,000 by crypto. The browser calls `practice_request_withdrawal(1000, 'crypto', null)`.
3. The server locks the account row, checks the account isn't frozen, checks that $1,000 is at most $8,087.45, and inserts the row `{status: pending}`.
4. The user's free margin drops by $1,000 straight away, both on the page and in `practice_open`. The balance doesn't change.
5. The admin sees the request in the queue and clicks Approve. The browser calls `admin_decide_withdrawal(id, true, null)`.
6. The server locks the request and the account, checks again that it's still affordable, inserts the funding row `−1000 'withdrawal'`, and marks the request `paid` with `funding_id` set.
7. The balance is now $8,587.45 (funding went down by $1,000). Pending is back to $0.
8. Within 5 seconds the user's page shows the request as **Paid** and the message "Withdrawal of $1,000.00 paid".

**If the admin rejects it** at step 5, the request becomes `rejected` with the reason, no ledger row is written, the $1,000 becomes free again, and the balance never changed.

**If the user cancels** before step 5, the request becomes `cancelled`, with the same effect as a rejection.

---

## 9. Keeping it clearly fake

This matters more than the code.

- **Never collect real payout details:** no account numbers, IBANs, card numbers, wallet addresses or anything that looks like them. `method` is a radio button with three labels and nothing to type. A form that asks for real details on a site that pays nothing out is a phishing pattern, even when it isn't meant as one.
- **The banner must change.** The demo banner in `js/test-banner.js` (`VARIANTS.demo`) currently says *"nothing can be deposited or withdrawn."* With mock withdrawals that's no longer true. Change it to something like *"Withdrawals are simulated: no money is ever sent."*
- Put a note under the button: "Simulated. No money is sent anywhere."
- Don't send emails that look like payment receipts. If you add notifications, word them as practice-account events.
- Update `terms.html` and `privacy.html` to say withdrawals are simulated and no payment details are stored.

---

## 10. Tests to write (same style as the local Postgres runs)

| Case | Expect |
|---|---|
| Request more than withdrawable | Refused: "You can withdraw up to $X." |
| Request while frozen | Refused |
| Request, then open a trade with the same money | `practice_open` refuses: not enough free margin |
| Two requests at the same moment | The second is refused (lock, plus the one-pending rule) |
| Approve | One `withdrawal` ledger row, balance down, status `paid`, `funding_id` set |
| Approve twice | The second call finds the request isn't `pending` and does nothing |
| Reject | No ledger row; free margin back |
| User cancels after approval | Returns null; stays `paid` |
| Non-admin calls `admin_decide_withdrawal` | "Admins only" |
| User tries to insert or update `practice_withdrawals` directly | Permission denied |
| Open trade in profit | Withdrawable ignores the open profit |
| Open trade in loss | Withdrawable drops by the open loss |
| Losses after the request make it unaffordable | Approval refused; admin rejects |

---

## 11. Build order

1. Migration: kind constraint, table, RLS, the `practice_withdrawable` helper, and the 4 functions.
2. Change `practice_open` to subtract pending, then re-run the trading tests.
3. Local Postgres tests from §10.
4. User screen and the `totals()` change in `trade.js`.
5. Admin queue card and the modal history table.
6. Banner, Terms and Privacy wording (§9).
7. Apply to Supabase and run the security check.
