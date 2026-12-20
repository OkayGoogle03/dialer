# Account setup

Some features are built but stay **off** until an outside account is added. Nothing here needs a code change: set the values in the host
environment (Vercel: project `dialer-web` → Settings → Environment Variables, "Production"), then redeploy.

Never put secrets in Git, `config/app.config.json`, chat or screenshots.

Replace `https://dialer-web-eta.vercel.app` below if the site moves to its own domain.

## Before anything: once

1. Create the newest tables and columns **before** publishing the code that uses them (run from the project folder, against the database the site uses):
   `node --env-file-if-exists=.env database/dbctl.mjs migrate --db dev_dialer`, then
   `node --env-file-if-exists=.env database/dbctl.mjs setup-roles --db dev_dialer`
2. Set `APP_PUBLIC_URL` = `https://dialer-web-eta.vercel.app` (no slash at the end). Without it, the sign-in features below stay off.

## 1. Password reset by e-mail

Needs: a mail account that can send over SMTP.

| Variable | Example | Notes |
|---|---|---|
| `SMTP_URL` | `smtp://user:password@smtp.example.com:587` or `smtps://user:password@smtp.example.com:465` | Secret. Write `@` in a user name as `%40`; encode other symbols in the password the same way. |
| `MAIL_FROM` | `Dialer <no-reply@yourdomain.com>` | An address the mail account is allowed to send from. |

Choosing an account:

- A mail service (Amazon SES, Brevo, Mailgun, Postmark, Resend and others) with your own domain is the reliable choice. Follow its steps to
  add **SPF and DKIM** records, or the messages land in spam.
- A Gmail or Google Workspace mailbox works for small use with an "app password" (the account needs two-step verification):
  `smtps://you%40gmail.com:apppassword@smtp.gmail.com:465`. Google limits how many messages it sends per day.

What people see: "Forgot password?" offers **E-mail me a link**. The link works once, for 30 minutes; at most three an hour per person.
People with two-step login are still asked for their code when they sign in.

## 2. Sign in with Google

Needs: a Google account (free).

1. In [Google Cloud Console](https://console.cloud.google.com/) pick or create a project.
2. **Google Auth Platform → Branding**: app name, support e-mail. **Audience**: "Internal" if everyone is in your Workspace, otherwise "External", then publish the app.
3. **Clients → Create client → Web application**. Authorised redirect URI, exactly:
   `https://dialer-web-eta.vercel.app/api/v1/auth/sso/google/callback`
4. Set `OAUTH_GOOGLE_CLIENT_ID` and `OAUTH_GOOGLE_CLIENT_SECRET` (secret).

Who can use it: a person who is **already a user** here, with the same e-mail address, and whose address is a Gmail address or on a Google
Workspace domain. No account is ever created by signing in.

## 3. Sign in with Microsoft

Needs: a Microsoft Entra ID (Azure AD) directory, which comes with Microsoft 365.

1. [Entra admin centre](https://entra.microsoft.com/) → **App registrations → New registration**.
2. Supported account types: **this organizational directory only**.
3. Redirect URI (platform "Web"): `https://dialer-web-eta.vercel.app/api/v1/auth/sso/microsoft/callback`
4. **Certificates & secrets → New client secret**. Note when it expires: sign-in stops on that date until a new one is set.
5. **Token configuration → Add optional claim → ID → email**.
6. Set all four:

| Variable | Value |
|---|---|
| `OAUTH_MICROSOFT_CLIENT_ID` | Application (client) ID |
| `OAUTH_MICROSOFT_CLIENT_SECRET` | the secret's **value** (secret) |
| `OAUTH_MICROSOFT_TENANT_ID` | Directory (tenant) ID |
| `OAUTH_MICROSOFT_COMPANIES` | the company IDs in this app that may use it, comma separated |

The last one matters: the directory's administrator decides which e-mail address each person has, so Microsoft sign-in is allowed only
into the companies you name. It serves one directory per installation.

Not offered in the Windows desktop app (either provider): sign in there with the password.

## 4. Reports by e-mail on a schedule

Needs: the mail account of section 1 (`SMTP_URL`, `MAIL_FROM`), and something to start the sending.

1. Set `CRON_SECRET` to a long random text (at least 16 characters; secret). Without it the start address does not exist.
2. Have a scheduler call `https://dialer-web-eta.vercel.app/api/v1/jobs/run` with the header `Authorization: Bearer <CRON_SECRET>`
   once a day at **01:30 UTC** (07:00 in India). Either:
   - **Vercel Cron**: add `"crons": [{ "path": "/api/v1/jobs/run", "schedule": "30 1 * * *" }]` to `vercel.json`. Vercel sends the
     header itself when `CRON_SECRET` is set. This is a change to the live project, so it is not made yet. Free plans run it only
     roughly at that hour.
   - any other scheduler that can send a request with a header.
3. A server that stays running (not Vercel) needs neither: it checks every five minutes by itself.

In the app: **Reports → open a report → E-mail this report on a schedule**. Only people of the company who may export reports can be chosen.

## 5. Messages to customers after a call outcome

**Campaigns → Call Outcomes → Automatic rules** can e-mail or text the customer. A customer who withdrew consent gets nothing, and
what happened is written on the lead.

- E-mail: the mail account of section 1.
- SMS: **Integrations → Add connection → SMS**, with the provider's password or key and a sending address (endpoint). The app sends
  `POST <endpoint>` with `Authorization: Bearer <key>` and the JSON `{"to": "+91...", "message": "...", "sender": "<user name>"}`.
  Most providers expect their own format, so check theirs: a different one needs a small change here. In India a provider also needs a
  registered sender ID and approved message templates (DLT), and charges per message.

## Other keys the app can use

| Variable | What it switches on |
|---|---|
| `DEEPGRAM_API_KEY` | live call transcripts (see [transcription.md](transcription.md)); needs a call server too |
| `WEBRTC_TURN_*` | relaying browser call audio (see [deployment.md](deployment.md)); needs a call server too |

## Works without any account

The knowledge base, extra lead fields and the Supervisor Console's last outcomes need only step 1 of "Before anything".

## Rules that apply to every way of signing in

- The company's allowed network addresses (Security settings) still apply.
- Two-step login still asks for the code.
- Suspended companies and switched-off users cannot sign in.
- To switch a feature off again, remove its variables and redeploy.

## After setting up: check

1. Open the sign-in page: the buttons you set up appear.
2. Sign in once with each, using a test user.
3. Ask for a password link for a test user and set a new password with it.

Sign-in, password links, scheduled reports and customer messages have been tested against stand-in providers, a stand-in mail server
and a stand-in SMS service only, **not against real Google, Microsoft, a real mail service or a real SMS provider**.

## Not built yet, even with an account

E-mail channel and tickets, WhatsApp, social networks, alerts or one-time codes by SMS, CRM connectors, Active Directory. See
[teckinfo-not-built.md](teckinfo-not-built.md).
