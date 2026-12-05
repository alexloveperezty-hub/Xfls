# Bullcrest Trade: Test and Demo Notices

Every place the site tells visitors it is a test project or that money is simulated. Line numbers as of 5 Dec 2026. These notices are what make clear that balances are virtual and no payments are taken, so keep them while payments are placeholders and balances are simulated.

## 1. Main banner (yellow strip fixed to the bottom of every page)

**`js/test-banner.js`** builds and injects the strip. Two wordings:

| Line | Variant | Text |
|---|---|---|
| 8 | Default | **TEST SITE** — This is a test project. All signals, prices, results and testimonials are made up. Not financial advice; no real services are offered. |
| 11 | `demo` | **DEMO TRADING** — Practice account with virtual money for training only. No real funds or trades. Withdrawals are simulated: nothing is ever sent to any wallet, and nothing can be deposited. Test project; not financial advice. |

Styling: **`styles.css` lines 459–463** (`.test-strip`).

A page picks the demo wording with `<html data-banner="demo">`: **`admin.html` line 2** and **`trade.html` line 2**.

Every page loads the script and has a `<noscript>` fallback copy of the default banner:

| Page | `<script src="js/test-banner.js">` | `<noscript>` fallback |
|---|---|---|
| `index.html` | line 8 | line 404 |
| `markets.html` | line 8 | line 101 |
| `account.html` | line 9 | line 120 |
| `admin.html` | line 9 | line 244 |
| `forgot.html` | line 9 | line 57 |
| `login.html` | line 9 | line 70 |
| `privacy.html` | line 9 | line 54 |
| `register.html` | line 9 | line 81 |
| `reset.html` | line 9 | line 65 |
| `risk.html` | line 9 | line 54 |
| `subscribe.html` | line 9 | line 79 |
| `terms.html` | line 9 | line 58 |
| `trade.html` | line 9 | line 200 |

## 2. Other notices in page content

| File | Lines | What it says |
|---|---|---|
| `index.html` | 398 | ⚠ This is a test site. The signals shown are randomly generated… |
| `index.html` | 245 | Figures on this demo site are simulated. |
| `markets.html` | 95 | ⚠ This is a test site. The signals shown are randomly generated… |
| `js/subscribe.js` | 77 | Payment window: "This is a demo. No payment is processed, these addresses are placeholders… Do not send any funds." (styled by `.pay-demo`, `styles.css` line 623) |
| `trade.html` | 129 | Withdraw tab: "DEMO ONLY. Withdrawals here are simulated for training…" (styled by `.wd-demo`, `styles.css` line 766) |
| `trade.html` | 132, 135 | "Demo withdrawal complete" and "Demo reminder: nothing was actually transferred." |
| `trade.html` | 142, 161 | "Withdraw demo funds" heading and button |
| `js/trade.js` | 128, 532 | "Demo withdrawal of $… recorded / complete." |
| `js/trade.js` | 442–443 | Withdrawal history: "Sent (demo)", "Your demo withdrawals will show here." |
| `js/trade.js` | 519 | Confirm box: "This is simulated: your practice balance goes down, nothing is sent." |
| `js/trade.js` | 527 | "You've withdrawn your demo funds… in test tokens…" |
| `js/admin.js` | 19, 194, 266 | "(demo)" labels on withdrawals in the admin dashboard |

## 3. Legal pages

| File | Lines | What it says |
|---|---|---|
| `terms.html` | 7, 43–51 | Meta description; sections "A test project", "Demo trading", "Demo withdrawals" (not a real business, no payments processed, don't send money to any address shown) |
| `privacy.html` | 7, 44, 50 | "test project" wording; data may be deleted without notice |
| `risk.html` | 48 | Everything on Bullcrest Trade is simulated for a test project. |
