# Auth email setup

## Current setup: links (not codes)
Sign-up confirmation and password reset use **email links**, sent through **Brevo** SMTP from the bullcrest.us.com domain (custom SMTP switched on 9 Dec 2026).

- Confirm link → `account.html` (signed in). Reset link → `reset.html` (set a new password).
- Links are built from the page's own address (`emailRedirectTo` / `redirectTo` in `js/auth.js`), so the live site sends bullcrest.us.com links and local testing sends localhost links.
- Supabase → Authentication → URL Configuration:
  - **Site URL:** `https://bullcrest.us.com`
  - **Redirect URLs:** `https://bullcrest.us.com/**`, `https://bullcrest-trade.vercel.app/**`, `http://localhost:8000/**`, `http://127.0.0.1:8000/**`

Built-in email limits: only a few emails per hour, may only deliver to members of the Supabase organization, and **email templates can't be edited on the free plan with the default sender**.

## Brevo (custom SMTP): on
Domain bullcrest.us.com is authenticated in Brevo (brevo-code TXT, DKIM CNAMEs
brevo1/brevo2._domainkey, DMARC) via Namecheap DNS. The sign-up / reset screens
(`.mail-note`) say the email comes from Bullcrest Trade.
Setup steps, for reference:

1. Brevo → Senders, Domains & Dedicated IPs: add and verify the sender (a domain with SPF/DKIM DNS records is best; a single verified address works to start).
2. Brevo → SMTP & API → SMTP: copy the **SMTP login** and generate an **SMTP key**.
3. Supabase → Authentication → Emails → SMTP Settings → enable custom SMTP:
   host `smtp-relay.brevo.com`, port `587`, username = SMTP login, password = SMTP key,
   sender email = the verified address, sender name `Bullcrest Trade`.
4. Paste the templates (subjects are in each file's top comment):
   - `confirm-signup.html` → "Confirm signup"
   - `reset-password.html` → "Reset password"
5. Authentication → Rate Limits: raise "emails per hour" (the built-in default is very low).

Never commit the SMTP key to this repo.

## Switching to codes later
Needs either a custom SMTP provider (Authentication → Emails → SMTP Settings) or the Supabase Pro plan, because templates are locked otherwise.

1. Paste `confirm-signup-code.html` and `reset-password-code.html` into Authentication → Emails → Templates (Confirm signup / Reset password), with the subjects in each file's top comment. Both use `{{ .Token }}`.
2. Restore the code screens from commit `81ff7a0` (`register.html`, `forgot.html`, `reset.html`, `login.html`, `js/auth.js`, plus the `.code-input` style).

Email OTP length is set to 6 (Authentication → Sign In / Providers → Email). Never commit SMTP passwords or keys to this repo.
