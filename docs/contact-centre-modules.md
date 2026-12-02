# Contact-centre modules: what exists, how it fits, what is left

Everything here is part of the Dialer app (NestJS API, React web app, TiDB, the existing call servers). Nothing was added that replaces them.

## Side bar
Modules with their screens (`apps/web/src/components/navModel.tsx`): Dashboard · Calling (Agent Console, Softphone, Call History, Call Lists) · CRM (Leads, Callbacks, Do Not Call, Consent) · Campaigns (Campaigns, Call Outcomes) · Reports (11) · Telephony (Call Servers, SIP Accounts, Dial Prefixes) · Administration (Users, Teams, Roles, Integrations, Branding) · Download App. A person sees only the screens their role allows. The bar is icons until the mouse is over it; it scrolls by itself and does not move with the page.

## What each phase delivered
| Phase | Delivered | Migration |
|---|---|---|
| 2 | Leads, campaigns, call outcomes (see `leads-campaigns.md`) | 0015 |
| 3 | Do Not Call list, consent ledger, callbacks, and a Do Not Call / consent check on every outbound call | 0016 |
| 4 | Agent states and the Agent Console (next lead, call controls with hold, outcome, script, history); live agents on the dashboard | 0017 |
| 5 | Queue figures per campaign, caller lookup on incoming calls, missed-call list with call back, progressive auto-call after save | none |
| 6 | 11 reports with filters, search, paging, CSV, Excel and print-to-PDF | 0018 |
| 7 | Integrations: signed webhooks, saved settings for SMS / email / CRM / storage, real connection tests, delivery log | 0019 |

## Rules worth knowing
- **Do Not Call is enforced on the server** at the one place a call is recorded (`SoftphoneService.placeInTx`), so the softphone, call lists and the console are all covered. An internal extension (fewer than 6 digits) is never checked. A refused call is written to the Do Not Call history.
- **A lead is never given to two agents**: the next-lead claim is a single conditional update, and the test runs two agents at once.
- **Agent state follows the call server's events** (ringing, answered, ended). An agent cannot choose or leave a call state. Only agents who logged in to the console are moved.
- **Calling hours and report days are India time** (UTC+5:30) until tenants get their own time zone (`CAMPAIGN_UTC_OFFSET_MINUTES`, `TZ_MINUTES`).
- **Webhooks**: HTTPS only, no redirects, address checked again at connection time (private, loopback and cloud-metadata addresses are refused), 5-second timeout, one retry on a 5xx or network error. Header `X-Dialer-Signature: t=<unix>,v1=<hex>`; `v1` is HMAC-SHA256 of `"<t>.<body>"` with the signing secret shown once at creation. Settings: `WEBHOOK_ALLOW_PRIVATE=true` (development and tests only, ignored in production), `WEBHOOK_RETRY_DELAY_MS`.
- Passwords and signing secrets are AES-256-GCM encrypted (`CREDENTIALS_ENCRYPTION_KEY`) and never returned by the API.

## Checks made (2 December 2026)
- **Tests**: the whole API suite (database-backed, including company isolation) and the web tests pass; see the commit for the final counts.
- **Permissions**: every new route declares the permission it needs. Agents see only leads given to them, and cannot read reports, integrations or the live agent list.
- **Dependencies**: `pnpm audit --prod` reports two advisories that were already there (see "Not built" below).
- **Load**: a local test of the development API against the *test* database, 10 requests at a time for 10 seconds each, 2000 leads in the company. Result: 8 to 15 requests a second, median 0.7 to 1.2 seconds, 95th percentile 1.1 to 1.9 seconds, no errors and no rate-limit refusals. The time is mostly the round trips from this PC to the shared cloud database (each request makes several queries), so it says little about capacity on Vercel next to the database. It is a smoke test, not a capacity figure; a real load test needs a staging copy near the database.

## Putting it on the live database
Run in order, only with the owner's approval: `0016`, `0017`, `0018`, `0019` (`pnpm db:migrate`), then give the API database users access to the new tables (`dbctl.mjs setup-roles` does this for every table; to avoid changing passwords, grant only the new tables: `dnc_numbers, dnc_history, consents, callbacks, agent_states, agent_state_log, integrations, integration_logs`). Deploy the code after the migrations, never before.

## Not built
- **Recording** (storage, playback, access log, retention): the call servers are not set up to record yet, and no recording would exist to play.
- **Email retrieval and sending, SMS sending, external CRM sync**: settings and a connection test exist; the features themselves do not.
- **Inbound queues, IVR, skill routing and call transfer**: these need the call server's own queue configuration.
- **Predictive dialling**: needs several simultaneous lines per agent and a separate compliance review.
- **Master data screens** (states, cities, languages, lead sources) and **CRM customer profiles**.
- **PDF export** as a file: use Print, then Save as PDF.
- Two known advisories in dependencies (`zod` below 4.6.6 in `event-schemas`, `uuid` below 11.1.1 inside `exceljs`): not changed, since an upgrade could break the build; review before production.
