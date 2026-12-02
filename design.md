# Bullcrest Trade: Accounts, Login & Subscriptions Design

Status: proposal · Last updated: 1 Dec 2026

This document covers everything needed to take Bullcrest Trade from a static demo to a site where people register, log in, start a trial, pay for a plan and only see the signals their plan includes.

**Stack:** Supabase (auth, Postgres database, Edge Functions) + Stripe (Checkout, Billing, Customer Portal). The site stays plain HTML/CSS/JS with no framework and no server of our own.

---

## 0. Current build (1 Dec 2026)

What exists today, and where it differs from the proposal below.

| Area | Status | Files |
|---|---|---|
| Test banner | Injected on every page; `data-banner="demo"` on `<html>` switches to the demo-trading wording. `<noscript>` fallback in each page. | `js/test-banner.js` |
| Supabase | Project `bullcrest` (eu-central-1). Migrations applied. | `js/config.js`, `js/supabase-client.js`, `supabase/migrations/` |
| Auth | Register, login (keep me signed in), forgot password, account page, nav state. Email verification and password reset use **6-digit email codes, not links** (`verifyOtp` types `signup` / `recovery`); `reset.html` only points old links to `forgot.html`. Templates and email setup (built-in Supabase email, no custom SMTP) in `supabase/templates/`. Email + password only; no Google, MFA or CAPTCHA yet. | `js/auth.js`, `js/account.js`, `js/shell.js`, `supabase/templates/` |
| Plans | **Account plans (one-time funding, no expiry):** Bronze $1,000 · Silver $5,000 · Gold $10,000 · Premium $50,000 · VIP Trading Ultimate $150,000. Keys `bronze/silver/gold/premium/vip` in `BT_CONFIG.PLANS` and `profiles.plan` (plus `none`, `trial`). Homepage shows 3 cards + 2 wide cards; "Fund plan" → `subscribe.html?plan=…&period=once`. Replaces the subscription plans described in §3 below. | `js/config.js`, `js/plans.js`, `js/subscribe.js`, `20261202101611_fund_plans.sql` |
| Payment | **Demo only.** `startPayment()` opens a crypto modal with placeholder addresses and a demo notice. Nothing is processed and plans never change from the browser (column privileges, §5.3). Real payments still need the server-side flow in §4.4 / §6. | `js/subscribe.js` |
| Demo trading | Virtual practice account funded by admins (balance = `practice_funding` ledger + closed P&L). **Server-authoritative:** prices live in `market_prices`, moved every 2 s by pg_cron (`market_tick`, real crypto/forex via pg_net, rest simulated); trades only via `practice_open` / `practice_close`; SL/TP and stop out run in the tick; browser has read-only access to `practice_trades`. Leverage, six fictional copy traders with no edge, history. No reset. One tab per user runs the engine (Web Locks). Balance totals come from `practice_stats()`. | `trade.html`, `js/trade.js`, `js/market-engine.js`, `supabase/migrations/20261202001915_server_market.sql` |
| Admin | `admin.html`: starting amount for new practice accounts, credit/debit/set balance per user, credit everyone, funding history, live open P&L with close one / close all (`close_reason = 'admin'`), freeze/unfreeze trading (blocks new trades via trigger), set plan by hand (trial end date for trials), add/remove admins. All writes go through `admin_*` security-definer functions that check `public.admins`. First admin is added by SQL. | `admin.html`, `js/admin.js`, `supabase/migrations/20261202001808_practice_funding.sql`, `20261202001945_admin_controls.sql` |
| Demo withdrawals | Withdraw tab on `trade.html`: pick a test network, enter a test wallet address (format-checked), amount is deducted at once via `practice_withdraw()` as a `withdrawal` ledger row. **Nothing is sent.** Withdrawable = min(balance, equity) − margin in use. Blocked when frozen. | `trade.html`, `js/trade.js`, `20261202005236_withdrawals_managers.sql`, `withdraw.md` |
| Account managers | Every user has one admin as account manager (`profiles.account_manager_id`), auto-assigned to the admin with the fewest users; admins reassign and edit their own name/contact. Shown on account page, Withdraw tab, banners. | `admin.html`, `js/admin.js`, `account.html`, `js/account.js` |
| Legal | Plain test-project Terms, Privacy and Risk pages. | `terms.html`, `privacy.html`, `risk.html` |
| Signals gating (§5.4–5.7) | Not built. Homepage feed is still the random generator in `app.js`. | |

Known limits of demo trading: nothing runs while the page is closed (SL/TP and copy traders), simulated markets restart from their seed on reload, no commissions/swaps/slippage, and the browser is trusted with virtual results.

---

## 1. Goals and non-goals

**Goals**
- Email + password sign-up with email verification; optional Google sign-in.
- Password reset, and optional two-factor authentication (authenticator app).
- 7-day free trial with no card, then paid plans: Starter, Pro, Elite, VIP Desk (monthly / quarterly / yearly) and Lifetime (one-time).
- Signals gated **on the server** by plan, so nobody can read paid content from dev tools.
- Users can upgrade, downgrade, cancel and update their card themselves.

**Non-goals (for now)**
- Crypto payments, affiliate/referral system, mobile apps, broker integrations.
- Telegram and push delivery: designed for here (§10) but built after core accounts.

---

## 2. Architecture

```
Browser (static pages)
  │  supabase-js (anon key, public)        Stripe.js not needed (hosted Checkout)
  ▼
Supabase
  ├─ Auth ............ users, sessions, email verification, reset, MFA, Google OAuth
  ├─ Postgres ........ profiles, signals, stripe_events  (Row Level Security on all)
  │    └─ RPC get_feed() ... returns only the signals the caller's plan allows
  └─ Edge Functions
       ├─ create-checkout-session  (user JWT)  → Stripe Checkout URL
       ├─ create-portal-session    (user JWT)  → Stripe Customer Portal URL
       └─ stripe-webhook           (Stripe signature) → updates profiles.plan
Stripe
  ├─ Products / Prices (one product per plan, one price per billing period)
  ├─ Checkout (hosted payment page)
  ├─ Customer Portal (manage / cancel)
  └─ Webhooks → stripe-webhook
```

**Key rules**
- The browser only ever holds the **anon key**. The service-role key and the Stripe secret key live only in Edge Function secrets.
- **Only the Stripe webhook can change a user's plan.** Users can't update plan columns at all (enforced with column privileges, §5.3).
- Access is computed from data at read time (`plan`, `plan_status`, `trial_ends_at`, `current_period_end`), so an expired trial loses access automatically with no cron job.

---

## 3. Plans and entitlements

Taken from the current pricing section and compare table in `index.html`.

| Plan | Markets | Signals/day | History | Alerts | Extras |
|---|---|---|---|---|---|
| Trial (7 days) | Forex majors | 3 | 7 days | Email | — |
| Starter | Forex majors + minors | 6 | 30 days | Email, push | — |
| Pro | Forex, metals, indices | Unlimited | Full | Email, push, Telegram | Trade-management updates |
| Elite | All (incl. crypto, energy) | Unlimited | Full | All, priority | Weekly outlook, API & webhooks |
| VIP Desk | All | Unlimited | Full | All, priority | Private channel, monthly 1:1, custom watchlist |
| Lifetime | Same as Elite, permanently | Unlimited | Full | All, priority | Founding-member badge |

**Plan rank** (used in access checks): `none 0 · trial 1 · starter 2 · pro 3 · elite 4 · lifetime 4 · vip 5`

**Market access by category**

| Category | Minimum plan |
|---|---|
| forex (majors) | trial |
| forex (minors/exotics) | starter |
| metals, indices | pro |
| crypto, energy | elite |

### Stripe prices

Prices match what the site's billing toggle shows today (quarterly −10%, yearly −20%, rounded per month).

| Plan | Monthly | Quarterly (billed) | Yearly (billed) |
|---|---|---|---|
| Starter | $29 | $78 | $276 |
| Pro | $79 | $213 | $756 |
| Elite | $149 | $402 | $1,428 |
| VIP Desk | $299 | $807 | $2,868 |
| Lifetime | $1,999 one-time | — | — |

Each price gets a **lookup key** like `pro_m`, `pro_q`, `pro_y`, `lifetime`. The front end sends only the lookup key, and the server resolves it to a Stripe price, so prices can't be tampered with from the browser.

---

## 4. User flows

### 4.1 Register
1. User clicks **Register** (nav) or a plan button. Plan buttons link to `register.html?plan=pro&period=y`.
2. Form: email, password (min 10 chars), checkbox *"I accept the Terms and have read the Risk Disclosure"* (required), Cloudflare Turnstile CAPTCHA.
3. `supabase.auth.signUp({ email, password, options: { emailRedirectTo: <site>/account.html, data: { intended_plan, intended_period } } })`
4. Screen: *"Check your inbox to confirm your email."* with a resend button (60 s cooldown).
5. Database trigger creates the `profiles` row with `plan = 'trial'`, `trial_ends_at = now() + 7 days`.
6. User clicks the email link → lands on `account.html`, signed in.
7. If they arrived with an intended paid plan, `account.html` shows a banner *"Continue to checkout for Pro (yearly)"* that starts §4.4.

### 4.2 Log in
1. `login.html`: email + password, or **Continue with Google**.
2. `signInWithPassword()`. If the user has MFA enabled, prompt for the 6-digit code (`mfa.challenge` + `mfa.verify`).
3. Redirect to `?next=` if present (same-origin paths only), otherwise `account.html`.
4. Errors are shown inline and kept generic: *"Email or password is incorrect."* This avoids revealing which emails are registered.

### 4.3 Forgot / reset password
1. `forgot.html`: email → `resetPasswordForEmail(email, { redirectTo: <site>/reset.html })`. Always show *"If an account exists, we've sent a link."*
2. `reset.html`: on the `PASSWORD_RECOVERY` auth event, show the new-password form → `updateUser({ password })` → redirect to `account.html`.

### 4.4 Subscribe / upgrade
1. Signed-in user clicks **Choose Pro** (or the banner from §4.1).
2. Front end calls Edge Function `create-checkout-session` with `{ lookup_key: "pro_y" }` and the user's JWT.
3. Function: gets or creates the Stripe customer (saves `stripe_customer_id` on the profile), creates a Checkout Session (`mode: subscription`, or `payment` for Lifetime), and sets `client_reference_id = user.id`.
4. Browser redirects to Stripe Checkout → pays → returns to `account.html?checkout=success`.
5. Stripe sends `checkout.session.completed` and `customer.subscription.*` to `stripe-webhook`, which sets `plan`, `plan_status`, `current_period_end`.
6. `account.html` polls the profile for up to ~10 s after `checkout=success`, showing *"Activating your plan…"*, because the webhook may land a moment after the redirect.

**Signed-out user clicks a plan button** → sent to `register.html?plan=…&period=…` → §4.1, then checkout.

### 4.5 Manage / cancel
- Account page **Manage subscription** → `create-portal-session` → Stripe Customer Portal.
- In the portal: switch plan/period (prorated), update card, cancel (at period end), download invoices.
- Changes come back through the webhook. Cancelled users keep access until `current_period_end`.

### 4.6 Trial ends
- No action needed. `trial_ends_at` passes, so access checks treat the user as `none`.
- Account page shows *"Your trial has ended. Choose a plan to keep receiving signals."*
- Optional later: a reminder email 1 day before the trial ends (scheduled Edge Function).

### 4.7 Delete account
- Account page → **Delete account** → confirm by typing email → Edge Function cancels any active Stripe subscription, then deletes the auth user (profile cascades).

---

## 5. Database

All tables live in `public` with Row Level Security enabled. SQL below is the migration to apply.

### 5.1 `profiles`

```sql
create table public.profiles (
  id                  uuid primary key references auth.users(id) on delete cascade,
  email               text not null,
  display_name        text,
  plan                text not null default 'trial'
                        check (plan in ('none','trial','starter','pro','elite','vip','lifetime')),
  plan_status         text not null default 'trialing'
                        check (plan_status in ('trialing','active','past_due','canceled','none')),
  billing_period      text check (billing_period in ('m','q','y','once')),
  trial_ends_at       timestamptz,
  current_period_end  timestamptz,
  stripe_customer_id  text unique,
  stripe_subscription_id text unique,
  -- user-editable preferences
  alert_email         boolean not null default true,
  alert_push          boolean not null default false,
  markets             text[] not null default '{forex}',
  telegram_chat_id    text,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

alter table public.profiles enable row level security;

create policy "read own profile" on public.profiles
  for select to authenticated using (id = auth.uid());

create policy "update own profile" on public.profiles
  for update to authenticated using (id = auth.uid()) with check (id = auth.uid());
```

### 5.2 Create a profile on sign-up

```sql
create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, email, plan, plan_status, trial_ends_at)
  values (new.id, new.email, 'trial', 'trialing', now() + interval '7 days');
  return new;
end $$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();
```

### 5.3 Stop users from editing their own plan

RLS controls rows, not columns. Column privileges stop a signed-in user from running `update profiles set plan = 'vip'`:

```sql
revoke update on public.profiles from authenticated;
grant update (display_name, alert_email, alert_push, markets) on public.profiles to authenticated;
```

`telegram_chat_id` is set only by the Telegram linking function (§10), never directly by the user.

### 5.4 `signals`

```sql
create table public.signals (
  id            bigint generated always as identity primary key,
  symbol        text not null,           -- EURUSD
  name          text not null,           -- EUR/USD
  category      text not null check (category in ('forex','crypto','metals','indices','energy')),
  forex_tier    text check (forex_tier in ('major','minor','exotic')),
  action        text not null,           -- BUY, SELL LIMIT, …
  entry         numeric not null,
  sl            numeric not null,
  tp1           numeric not null,
  tp2           numeric,
  timeframe     text not null,
  setup         text,
  status        text not null default 'active'
                  check (status in ('active','tp1','tp2','sl','be','cancel')),
  result_r      numeric,                 -- filled when closed
  published_at  timestamptz not null default now(),
  closed_at     timestamptz
);

alter table public.signals enable row level security;
-- No select policy for anon/authenticated: all reads go through get_feed() / get_public_feed().
create index on public.signals (published_at desc);
```

Signals are written by analysts through the Supabase dashboard, or later through an admin page that uses a separate `admin` role. The public site never inserts them.

### 5.5 Access helpers

```sql
create function public.effective_plan(p public.profiles) returns text
language sql stable as $$
  select case
    when p.plan = 'lifetime' then 'lifetime'
    when p.plan = 'trial' and p.trial_ends_at > now() then 'trial'
    when p.plan in ('starter','pro','elite','vip')
         and p.plan_status in ('active','past_due','canceled')
         and p.current_period_end > now() then p.plan
    else 'none'
  end
$$;

create function public.plan_rank(plan text) returns int
language sql immutable as $$
  select case plan when 'trial' then 1 when 'starter' then 2 when 'pro' then 3
                   when 'elite' then 4 when 'lifetime' then 4 when 'vip' then 5 else 0 end
$$;
```

`past_due` keeps access until the period ends, which gives Stripe's automatic retries a chance to recover the payment.

### 5.6 `get_feed()`: the only way members read signals

```sql
create function public.get_feed(p_limit int default 50)
returns setof public.signals
language plpgsql stable security definer set search_path = '' as $$
declare
  prof public.profiles;
  plan text;
  r int;
begin
  select * into prof from public.profiles where id = auth.uid();
  if not found then return; end if;
  plan := public.effective_plan(prof);
  r := public.plan_rank(plan);
  if r = 0 then return; end if;

  return query
  with allowed as (
    select s.* from public.signals s
    where
      (s.category = 'forex' and (s.forex_tier = 'major' or r >= 2))
      or (s.category in ('metals','indices') and r >= 3)
      or (s.category in ('crypto','energy') and r >= 4)
  ),
  windowed as (
    select a.* from allowed a
    where a.published_at > now() - case r when 1 then interval '7 days'
                                          when 2 then interval '30 days'
                                          else interval '100 years' end
  ),
  daily as (   -- daily caps: trial 3, starter 6
    select w.*, row_number() over (partition by date_trunc('day', w.published_at)
                                   order by w.published_at) as n
    from windowed w
  )
  select id, symbol, name, category, forex_tier, action, entry, sl, tp1, tp2,
         timeframe, setup, status, result_r, published_at, closed_at
  from daily
  where r >= 3 or n <= case r when 1 then 3 else 6 end
  order by published_at desc
  limit least(p_limit, 200);
end $$;

revoke all on function public.get_feed(int) from public, anon;
grant execute on function public.get_feed(int) to authenticated;
```

### 5.7 `get_public_feed()`: marketing feed for visitors

The homepage feed and track record keep working for signed-out visitors, but only show **closed** signals, delayed by at least 24 hours. Live entries are never public.

```sql
create function public.get_public_feed()
returns table (name text, category text, action text, timeframe text,
               status text, result_r numeric, published_at timestamptz, closed_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select name, category, action, timeframe, status, result_r, published_at, closed_at
  from public.signals
  where status <> 'active' and closed_at < now() - interval '24 hours'
  order by closed_at desc limit 40
$$;
grant execute on function public.get_public_feed() to anon, authenticated;
```

The track-record block (§7) should be computed from real closed signals using this data, replacing the simulated numbers.

### 5.8 `stripe_events` (webhook idempotency)

```sql
create table public.stripe_events (
  id          text primary key,      -- Stripe event id (evt_…)
  type        text not null,
  received_at timestamptz not null default now()
);
alter table public.stripe_events enable row level security;  -- no policies: service role only
```

---

## 6. Edge Functions

All written in TypeScript (Deno), deployed with `supabase functions deploy`.

**Secrets** (`supabase secrets set …`): `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `SITE_URL`. `SUPABASE_SERVICE_ROLE_KEY` is provided automatically.

### 6.1 `create-checkout-session`
- **Auth:** requires the user's JWT (default `verify_jwt = true`).
- **Input:** `{ lookup_key }`. Reject anything not in the allowed list.
- **Steps:**
  1. Load the profile with the service role.
  2. If there's no `stripe_customer_id`, create a Stripe customer with `metadata.user_id`, then save it.
  3. If the user already has an active subscription and asks for another subscription plan, return a Customer Portal URL instead. This prevents double subscriptions.
  4. Create the Checkout Session:
     - `mode`: `subscription`, or `payment` for `lifetime`
     - `customer`, `client_reference_id = user.id`, `line_items: [{ price, quantity: 1 }]`
     - `success_url = SITE_URL/account.html?checkout=success`, `cancel_url = SITE_URL/index.html#plans`
     - `allow_promotion_codes: true`
- **Output:** `{ url }`.

### 6.2 `create-portal-session`
- **Auth:** user JWT.
- Creates a Billing Portal session for the user's `stripe_customer_id` with `return_url = SITE_URL/account.html`.
- **Output:** `{ url }`.

### 6.3 `stripe-webhook`
- **Auth:** `verify_jwt = false`. Instead, verify the `Stripe-Signature` header with `constructEventAsync`. Reject on failure.
- **Idempotency:** insert `event.id` into `stripe_events`; if it already exists, return 200 and stop.
- **Events handled:**

| Event | Action |
|---|---|
| `checkout.session.completed` (mode `payment`) | Lifetime purchase: `plan = 'lifetime'`, `plan_status = 'active'`, `billing_period = 'once'` |
| `checkout.session.completed` (mode `subscription`) | Link `stripe_subscription_id` to the user via `client_reference_id` |
| `customer.subscription.created` / `.updated` | Map price lookup key → `plan` + `billing_period`; set `plan_status` from Stripe status; set `current_period_end` |
| `customer.subscription.deleted` | `plan = 'none'`, `plan_status = 'canceled'` (access already ended at period end) |
| `invoice.payment_failed` | `plan_status = 'past_due'` (keeps access until period end; Stripe retries and emails the customer) |
| `invoice.paid` | `plan_status = 'active'`, refresh `current_period_end` |

- Always return 200 quickly once the event is recorded. Return 500 only on real failures, so Stripe retries.
- Never upgrade a Lifetime user downward from a subscription event.

---

## 7. Front-end changes

### 7.1 New files

```
js/supabase.js     createClient(SUPABASE_URL, SUPABASE_ANON_KEY), shared by all pages
js/auth.js         register / login / forgot / reset form handlers, nav state
js/account.js      account page: profile, plan, preferences, checkout & portal buttons, MFA
register.html
login.html
forgot.html
reset.html
account.html       member dashboard: plan card, full live feed (get_feed), settings
terms.html, privacy.html, risk.html   (footer links currently point to "#")
```

`supabase-js` loads from a CDN with a pinned version, e.g. `https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.min.js`.

### 7.2 Changes to existing files
- **Nav (both pages):** when signed in, replace *Login / Register* with *Account* plus a small plan badge (`PRO`). Listen to `onAuthStateChange` to switch.
- **Plan buttons:** signed out → `register.html?plan=…&period=…`; signed in → call `create-checkout-session` with the lookup key matching the selected billing period.
- **Trial button:** signed out → `register.html`; signed in with an active trial → `account.html`.
- **Homepage live feed:** signed out → `get_public_feed()` (closed, delayed); signed in → `get_feed()`.
- **Track record:** compute from real closed signals instead of the seeded simulation.
- **Remove** the random signal generator and demo popups once real signals exist. Keep the test-site banner until launch.

### 7.3 Form design (match the current site)
- Square inputs, 1px `--line-2` border, focus border `--accent`, IBM Plex Sans, labels above fields.
- Auth pages: a single centred card (max-width ~420px) on the navy band, with the Bullcrest logo on top.
- Inline errors under fields in `--down`; a success state uses `--up`. No toast popups for form errors.
- Primary button full-width, sentence case. Disable it and show *"Creating account…"* while the request is in flight.
- Password field with a show/hide toggle and a plain rule line: *"At least 10 characters."*
- Account page layout: plan card (plan, status, renews/ends on, Manage button) · alert preferences · security (password, 2FA) · danger zone (delete account).

---

## 8. Supabase project configuration

| Setting | Value |
|---|---|
| Site URL | Production URL (e.g. `https://bullcrest.example`) |
| Redirect URLs | Production URL + `http://localhost:8000/**` for local testing |
| Email confirmations | **On** |
| Minimum password length | 10 |
| Leaked password protection | On (Pro plan feature) |
| CAPTCHA | Cloudflare Turnstile on sign-up, login and reset |
| MFA | TOTP enabled |
| Google provider | Optional. Needs a Google Cloud OAuth client and the callback URL from Supabase |
| SMTP | **Custom SMTP (Resend or Postmark)**: the built-in sender is heavily rate-limited and not meant for production |
| Email templates | Rebrand confirm/reset/magic-link emails: Bullcrest logo, plain text-first, no hype |
| JWT expiry | Default (1 h) with refresh tokens; session persistence in localStorage via supabase-js |

**Local development:** the pages must be served over `http://localhost`, not opened as `file://`, for auth redirects to work: `python -m http.server 8000`.

---

## 9. Stripe configuration
1. Create products **Starter, Pro, Elite, VIP Desk, Lifetime** with the prices and lookup keys from §3.
2. Customer Portal: allow plan switching between the subscription products (all periods), cancellation **at period end**, card updates and invoice history.
3. Webhook endpoint → `https://<project-ref>.supabase.co/functions/v1/stripe-webhook`, subscribed to the six events in §6.3.
4. Enable Stripe Tax if selling to the EU/UK (VAT), and turn on automatic receipt emails.
5. Do everything in **test mode** first; repeat in live mode at launch.

---

## 10. Later: alert delivery
- **Email alerts:** a database webhook on `signals` insert/update → Edge Function → Resend, sent to users whose `effective_plan` covers the signal's category and whose `alert_email` is on.
- **Telegram:** the account page shows a *Connect Telegram* button with a one-time code; the user sends it to the Bullcrest bot; the bot's webhook function stores `telegram_chat_id`. Only Pro and above.
- **Push:** Web Push with VAPID keys and a service worker. Store subscriptions in a `push_subscriptions` table.
- **API & webhooks (Elite):** per-user API keys stored hashed, and an Edge Function that serves `get_feed()` as JSON.

---

## 11. Security checklist
- [ ] RLS enabled on every table; run Supabase **Security Advisor** with zero warnings.
- [ ] No select policy on `signals`; all reads go through `get_feed()` / `get_public_feed()`.
- [ ] Column privileges stop users from changing `plan`, `plan_status`, Stripe IDs or `telegram_chat_id`.
- [ ] Service-role key and Stripe secret only in Edge Function secrets, never in the repo or the browser.
- [ ] Webhook signature verified; events deduplicated via `stripe_events`.
- [ ] Prices resolved server-side from an allow-list of lookup keys.
- [ ] `?next=` redirects restricted to same-origin paths.
- [ ] Generic auth error messages (no account enumeration).
- [ ] CAPTCHA on sign-up/login/reset; Supabase rate limits left on.
- [ ] Security definer functions use `set search_path = ''`.
- [ ] `.env` / keys excluded from git. The site gets **its own repo** (currently it sits inside a repo that covers the whole user folder).

---

## 12. Testing plan

| Area | Test |
|---|---|
| Sign-up | New email → confirmation email → link signs in → profile row has `trial`, trial ends in 7 days |
| Sign-up | Same email again → generic message; no duplicate profile |
| Login | Wrong password → generic error; correct → account page; `?next=` honoured; external `?next=` ignored |
| Reset | Request → email → new password works, old one doesn't |
| MFA | Enrol TOTP → logout → login requires code |
| Gating | Trial user: only forex majors, max 3/day, 7-day history. Starter: minors appear, 6/day. Pro: metals/indices, no cap. Elite: crypto/energy |
| Gating | Calling `supabase.from('signals').select()` from the console returns nothing |
| Gating | `update profiles set plan='vip'` from the console is rejected |
| Checkout | Card `4242 4242 4242 4242` → plan active within seconds; account page updates |
| Checkout | Card `4000 0000 0000 0341` (fails after attach) → `past_due` handling |
| Portal | Upgrade Pro → Elite (proration), downgrade, cancel → access until period end, then `none` |
| Lifetime | One-time payment → `lifetime`; later subscription events don't downgrade it |
| Webhooks | Replay the same event (`stripe events resend`) → processed once |
| Trial expiry | Set `trial_ends_at` in the past → feed empty, upgrade prompt shown |

Use the Stripe CLI locally: `stripe listen --forward-to https://<project-ref>.supabase.co/functions/v1/stripe-webhook`.

---

## 13. Build phases

| Phase | Scope | Done when |
|---|---|---|
| **0. Setup** | Own git repo for the site; Supabase project; local server; `js/supabase.js` | Pages load from `localhost:8000` with the client initialised |
| **1. Auth** | Register, login, forgot, reset, account shell, nav state, profile trigger, custom SMTP, Turnstile | All auth tests in §12 pass |
| **2. Gated signals** | `signals` table, `get_feed`, `get_public_feed`, account feed, homepage switch, real track record | Gating tests pass; console access blocked |
| **3. Payments** | Stripe products, three Edge Functions, plan buttons, portal, Lifetime | Checkout / portal / webhook tests pass in test mode |
| **4. Hardening** | MFA, Google sign-in, delete account, legal pages, email templates, Security Advisor clean | Security checklist complete |
| **5. Launch** | Hosting (Netlify / Vercel / Cloudflare Pages), domain + HTTPS, Stripe live mode, remove demo generator and test banner | Real payment end-to-end on production |
| **6. Delivery** | Email alerts, Telegram, push, API | Per §10 |

---

## 14. Open decisions
1. **Supabase project:** reuse an existing one or create a new `bullcrest` project?
2. **Google sign-in** at launch, or email-only first?
3. **Trial:** keep "no card required", or require a card (cuts trial abuse but lowers sign-ups)?
4. **Hosting provider and domain name.**
5. **Refund policy**, especially for Lifetime.
6. **Regulation:** in some countries selling trading signals counts as regulated financial advice. Get advice for the target markets before taking real payments.
7. **Trademark:** check "Bullcrest" on the trademark register for financial services before launch.
