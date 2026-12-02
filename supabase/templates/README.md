# Auth email setup

The site verifies emails with **codes, not links**. These settings live in the Supabase dashboard, not in migrations, so re-apply them by hand if the project is recreated.

## Email templates
Authentication → Emails → Templates. Paste each file's HTML (without the top comment) and set the subject from that comment.

| Template | File | Used by |
|---|---|---|
| Confirm signup | `confirm-signup.html` | `register.html` (code screen), `login.html` sends unverified users there |
| Reset password | `reset-password.html` | `forgot.html` (code + new password) |

Both must contain `{{ .Token }}`. If a template still uses `{{ .ConfirmationURL }}`, users get a link and the code screen won't work.

## Code settings
Authentication → Sign In / Providers → Email: **Email OTP Length** (site accepts 6–10 digits) and **Email OTP Expiration** (templates say 1 hour = 3600 s).

## Sending
Emails go through **Supabase's built-in email service** (sender shows as "Supabase Auth"). It is meant for testing: only a few emails per hour per project, and it may only deliver to members of the Supabase organization. Fine for the demo; real users need a custom SMTP provider (Authentication → Emails → SMTP Settings), which also lets you set the sender name. Never commit SMTP passwords or keys to this repo.
