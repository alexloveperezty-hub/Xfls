# Bullcrest Trade: Notices, Placeholders and Unfinished Work

Updated 5 Dec 2026. Internal file: `.vercelignore` keeps it off the public site.

Part 1 lists the test-site notices that were removed and how to put them back. Part 2 lists the one notice still on the site. Part 3 lists everything that is still placeholder, simulated or made up and needs to be properly done before the site is a real service (and before real wallet addresses go in).

---

## 1. Removed notices (how to restore)

All of these were taken out on 5 Dec 2026. The exact original text is in commit `460727a`, so `git show 460727a:<file>` shows any of it.

| What | Where it was | To restore |
|---|---|---|
| Yellow "TEST SITE" strip on every page | `<script src="js/test-banner.js"></script>` in the `<head>` of all 13 pages, plus a `<noscript><div class="test-strip">` fallback near the end of `<body>` | Put the script tag and noscript back on each page. `js/test-banner.js` is still in the repo, unchanged. |
| "DEMO TRADING" strip wording | `<html lang="en" data-banner="demo">` on `admin.html` and `trade.html` | Add `data-banner="demo"` back to the `<html>` tag. |
| Strip styles | `.test-notice` and `.test-strip` rules in `styles.css` (after `.footer-bottom`) | Copy from `git show 460727a:styles.css`. |
| "⚠ This is a test site…" line | Footer of `index.html` and `markets.html` (`<p class="test-notice">`) | Re-add the paragraph. |
| "Figures on this demo site are simulated." | End of the track-record note (`.rec-note`) in `index.html` | Re-add the sentence. |
| "DEMO ONLY…" box | Top of the Withdraw tab in `trade.html` (`<p class="form-msg wd-demo">`) | Re-add. Its `.wd-demo` style is still in `styles.css`. |
| "Demo reminder: nothing was actually transferred…" | Withdrawal-complete panel in `trade.html` | Re-add. |
| "A test project" section | `terms.html`, first section, plus "because this is a test environment" in Accounts and "test project" in the meta description | Re-add. |
| "test project" wording | `privacy.html` meta description and the "stored data may be deleted without notice" sentence | Re-add. |
| "simulated for a test project" | `risk.html`, start of the simulation paragraph | Re-add. |

---

## 2. Notices still on the site

| File | What it says |
|---|---|
| `js/subscribe.js` (payment window, `.pay-demo`) | "Payments are not active yet. Payment processing is not connected, and transfers will not activate or change your plan. Do not send funds until payment processing is enabled." |
| `terms.html`, "Plans and payments" | "Plan pages and the payment screen are demonstrations. No payment is processed and no plan is sold. Do not send money to any address shown on this site." |
| `terms.html`, "Demo trading" / "Demo withdrawals" | Explains that practice money is virtual and that nothing is ever sent. |

---

## 3. Still placeholder, simulated or made up (needs to be properly done)

### 3a. Payments
| File | Item | What's needed |
|---|---|---|
| `js/subscribe.js` | `PAYMENT_WALLETS`: all five addresses are `XXXXXX-PLACEHOLDER-…` | Real receiving addresses, but only once payment processing exists and everything in 3b–3d is real. |
| `js/subscribe.js` | Nothing checks for incoming payments, and the plan is never changed after paying | A payment processor or on-chain payment check that activates the plan. |
| `subscribe.html`, plan cards | Prices and plan features are display only | Confirm prices and that every listed feature actually exists. |

### 3b. Made-up content on the public pages
| File | Item | Why it's not real |
|---|---|---|
| `app.js` (header says "randomized signal engine (test site)") | Live signal feed (`makeSignal`), hero chart, toasts like "TP2 hit" / "Move SL to breakeven" | Signals are generated with `Math.random()` in the browser. No model or analyst produces them. |
| `app.js`, `renderRecord` ("Track record (simulated; stable per calendar day)") | "The last 30 days" track record: closed signals, hit rate, net R, chart | Generated numbers, not real results. |
| `app.js`, `ANALYSTS` | "Desk A", "Quant Model v4", "London Desk", etc. | Invented sources. |
| `js/market-engine.js` | Prices fall back to "simulated movement" when the live feed isn't reachable | Should show that the price is stale or unavailable instead of inventing prices. |
| `index.html`, About | "Our models scan price action across 48 instruments around the clock, and an analyst reviews every setup" | No models or analysts exist. |
| `index.html`, Why us | "Human-reviewed", "Real-time delivery… email, push and Telegram", "Full transparency… ready to export", "Real support: chat and email… 24/7 concierge on VIP Desk" | None of these features exist yet. |
| `index.html`, How it works / FAQ | Signals "arrive by push… on Telegram", "Start free trial" | No email/push/Telegram delivery yet. Check that the trial really works. |
| `index.html`, CTA | "Helping traders all over the world" | Unbacked claim. |
| `index.html` line ~359, `index.html` ~393, `markets.html` ~90 | "Contact us" / "Contact" links go to `href="#"` | No real contact channel. |

### 3c. Practice (demo) trading: `trade.html`, `js/trade.js`
| Item | Status |
|---|---|
| Whole page | Virtual money only. Balances come from admin funding (`practice_funding`), not deposits. |
| Copy traders (`TRADERS`: Atlas FX, Northwind Swing, Kestrel Crypto, Meridian Macro, Tidewater Energy, Orchid Scalper) | Fictional. Their trades are random 50/50 coin flips, and their stats (90-day return, trade count, copiers) are pseudo-random numbers from the name. The cards say "simulated history". |
| Withdraw tab | Simulated. `practice_withdraw` only lowers the balance and records a row. Nothing is sent. |
| `js/trade.js` ~527 | Done message says "…in test tokens has been sent to your … test wallet". **This isn't true** (nothing is sent), so it should be reworded even for practice use. |
| Labels: "Demo trading", "Withdraw demo funds", "Sent (demo)", "Test wallet", "Blockchain (test network)", "Simulated. Your balance goes down; no tokens are sent." | Describe the practice feature accurately. Keep them while it stays a practice account. |
| `trade.html` / `account.html`, "account manager" notes | An admin handles funding of practice accounts. The Terms say managers never ask for payments, keys or seed phrases. Keep that. |
| `supabase/` tables `practice_*` | All practice data. No real ledger. |

### 3d. Admin: `admin.html`, `js/admin.js`
| Item | Status |
|---|---|
| "Withdrawal (demo)", "withdrawn … (demo)", "No demo withdrawals." "Demo withdrawals" table, "Test wallet" column | Practice-account labels. Accurate as long as withdrawals are simulated. |
| Funding controls | Add virtual money only. |

### 3e. Legal pages
| File | Item |
|---|---|
| `terms.html` | Last updated 1 Dec 2026. Still describes plans/payments as demonstrations, and demo trading/withdrawals. Rewrite it properly (company name, contact, refunds, jurisdiction) before selling anything. |
| `privacy.html` | Mentions practice trades and test wallet addresses. Add a data controller, contact address and retention policy. |
| `risk.html` | General risk text plus the demo-trading paragraph. |

### 3f. Leftover files
| File | Note |
|---|---|
| `js/test-banner.js` | No page loads it any more. Kept for restoring (see Part 1). |
| `.wd-demo` in `styles.css` | No longer used after the DEMO ONLY box was removed. Kept for restoring. |
