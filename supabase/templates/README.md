# Auth email setup

## Current setup: links (not codes)
Sign-up confirmation and password reset use **email links**, sent by Supabase's built-in email service (sender "Supabase Auth").

- Confirm link → `account.html` (signed in). Reset link → `reset.html` (set a new password).
- Links are built from the page's own address (`emailRedirectTo` / `redirectTo` in `js/auth.js`), so the live site sends Vercel links and local testing sends localhost links.
- Supabase → Authentication → URL Configuration must allow them:
  - **Site URL:** `https://bullcrest-trade.vercel.app`
  - **Redirect URLs:** `https://bullcrest-trade.vercel.app/**`, `http://localhost:8000/**`, `http://127.0.0.1:8000/**`
- **When a custom domain is added:** change the Site URL to it and add `https://<domain>/**` to Redirect URLs. No code changes needed.

Built-in email limits: only a few emails per hour, may only deliver to members of the Supabase organization, and **email templates can't be edited on the free plan with the default sender**.

## Switching to codes later
Needs either a custom SMTP provider (Authentication → Emails → SMTP Settings) or the Supabase Pro plan, because templates are locked otherwise.

1. Paste `confirm-signup.html` and `reset-password.html` into Authentication → Emails → Templates (Confirm signup / Reset password), with the subjects in each file's top comment. Both use `{{ .Token }}`.
2. Restore the code screens from commit `81ff7a0` (`register.html`, `forgot.html`, `reset.html`, `login.html`, `js/auth.js`, plus the `.code-input` style).

Email OTP length is set to 6 (Authentication → Sign In / Providers → Email). Never commit SMTP passwords or keys to this repo.
