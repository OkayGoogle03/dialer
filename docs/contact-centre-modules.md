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
| 8 | Dialing rules (attempt limits, gaps, expiry) and skills | 0026 |
| 9 | Supervisor Console, Wallboard and messages to agents | 0027 |
| 10 | Quality scoring of transcribed calls | 0028 |
| 11 | Web chat | 0029 |
| 12 | Two-step login, company security choices | 0030 |
| 13 | Signed-in devices, inactivity, sign-in addresses, password rule | 0031 |
| 14 | Chat bot, chat files, late-chat pass-back, customer rating of calls, saved selections and report designs | 0032 |
| 15 | Several numbers for one lead | 0033 |
| 16 | Automatic rules after an outcome | 0034 |
| 17 | Personal choices (dashboard cards, language) | 0035 |
| 18 | Caller ID numbers and mode | 0036 |

## Dialing rules and skills (migration 0026)
- On a campaign (Campaigns, Edit, Dialing rules): most attempts in all, most attempts in a day, days allowed after the first attempt, minutes to wait between attempts, and what a lead becomes when the limits are used up (Expired or Failed). Every rule is optional; a campaign with none behaves as before.
- An attempt is a call outcome an agent records for a lead (the lead keeps its count, first and last attempt time). The day is India time.
- The next-lead choice applies the rules: a lead still inside its gap, or at its limit for today, is held back and counted as Waiting in the queue figures. A lead past its total attempts or days leaves the queue, becomes Expired or Failed, and gets a line in its history. A callback a customer asked for is always offered.
- Skills (Campaigns, Skills): a campaign may need one, and then its unassigned leads are given only to agents who have it. Leads already given to an agent, and callbacks, are not affected.
- Not built from the dialing list in the Teckinfo brochure: an automatic phone order rule (up to four other numbers per lead exist since migration 0033, called by choice), pacing ratio and predictive, power and blaster modes (need several lines per agent and a compliance review), and dynamic or sticky caller ID. Preview, click-to-call and progressive modes already exist.

## Supervisor Console and Wallboard (migration 0027)
- Monitoring, Supervisor Console (`calls:monitor`): every agent working with state, time in it, current call and the day's calls and talk time; calls today, answered, missed inbound and average talk time; the call outcomes recorded today; and the running campaigns with how many leads can be called now. It refreshes every 5 seconds while the page is open.
- States turn amber and then red after set times (defaults: ringing 30 s and 1 min, in a call 30 and 60 min, after-call work 2 and 5 min, break 15 and 30 min). A supervisor can change the times; they are kept in the browser on that device.
- Wallboard (`/wallboard`, `calls:monitor`): the same figures for a big screen, without menus, refreshing every 8 seconds, with a Full screen button. The message below shows across its top.
- Message to agents: a supervisor writes up to 300 characters and chooses how long it stays (15 minutes to 8 hours). Every agent who can make calls sees it across the top of their screen (checked every 30 seconds) and can close it; a supervisor can clear it early. Sending and clearing are written to the audit log.
- Not built: remote barge, whisper and seize (they need the call server), and a trunk, IVR or extension view (the app has no live data for them).

## Quality scoring (migration 0028)
- Monitoring, Quality (`transcripts:read_all`): scores, and the Scorecard tab (editing needs `tenant:manage`). A company writes its own scorecard of up to 30 criteria, each with a weight: the agent should say one of some phrases (anywhere, in the first seconds or in the last), must not say some phrases, has a fair share of the talk, has few long silences, or rarely talks over the customer. "Add a starter scorecard" gives eight to start from.
- A call is scored from its saved transcript and talk measures. The score is the share of the total weight earned, 0 to 100. The result of each criterion and its name are kept with the score, so editing the scorecard later never changes an old score; scoring a call again uses the scorecard as it is then. Every scoring and scorecard change is in the audit log.
- Scoring happens when a supervisor scores a call (Call details, Quality) or presses "Score new calls", which scores up to 50 unscored calls with a transcript. Nothing is scored by itself in the background.
- The customer's mood (positive, neutral, negative) is counted from short English and Hindi word lists in the customer's own sentences. It is not an understanding of the call and cannot tell sarcasm.
- An agent sees the score of their own calls only. Scores older than 90 days stay, but the text they were made from is removed after 90 days, so those calls cannot be scored again.
- No AI is used. Voice analytics (tone of voice) is not available because only text is kept.

## Web chat (migration 0029)
- Administration, Web Chat (`tenant:manage`): switch chat on (it is off for every company until then), welcome and "we are away" messages, chat hours (India time), the target for a first reply (default 60 seconds), the most chats one agent holds (default 3), ready-made replies, the line to put on the website, and figures for 7, 30 or 90 days (needs `calls:monitor`).
- On the website: `<script src="https://<this system>/chat.js" data-company="<short company id>" async></script>` shows a Chat button. It opens `/chat-embed`, a page of this system shown in a frame, so the visitor's browser talks only to this system and no cross-site permission is needed. The script reads only the page address (without what follows a question mark).
- A visitor gives a name (and, if they like, an email or phone) and a first message. Their chat is found by its id and a secret token kept in their browser; only a hash of the token is stored. Nothing else identifies a chat, so another visitor cannot read it. Visitors and agents see new messages within a few seconds (short polling; the API has no always-open connections).
- Outside the chat hours, or when no agent has the Chats screen open, the visitor can still leave a message; the first agent to open Chats is given it.
- Agents (Calling, Chats; `calls:make`) see who is waiting and their own chats, several at once, with ready-made replies. When an agent's Chats screen asks, the oldest waiting chat goes to them if they are online, have room and nobody online has fewer open chats; "Take" claims one by hand. Two agents taking one chat: one wins.
- A chat nobody came back to closes by itself (a waiting one after 6 hours, an active one after 60 minutes of silence). The visitor, or the agent, can end it; after it ends the visitor can rate it from 1 to 5 once. Chats older than 90 days are deleted.
- The Supervisor Console shows the chats waiting and open. Supervisors (`transcripts:read_all`) can read an agent's chat but not write in it.
- Public addresses are rate limited per visitor address (starting a chat 10 a minute, messages 40 a minute). Message text is never written to the logs.
- Not built: file transfer, chat bots, and an agent video option. A visitor's browser must allow the frame; the pages /chat-embed and /chat.js are the only public pages.

## Two-step login and security choices (migration 0030)
- My profile, Two-step login: a person switches it on with an authenticator app (Google Authenticator, Microsoft Authenticator, Authy and others). The app is given a key (typed in, or a link on a phone; there is no QR code) and the first six-digit code switches it on and shows 8 recovery codes, once. After that, signing in is the password and then a code.
- The codes follow RFC 6238 (six digits, every 30 seconds, one step either side allowed). A code works once: the step used is remembered. A recovery code works once. The key is stored encrypted; the recovery codes only as hashes.
- After the password the server gives only a signed challenge that lasts 5 minutes and cannot be used as an access token. A wrong code counts like a wrong password: 5 in a row lock the account for 15 minutes.
- Turning it off needs the password and a code. New recovery codes need a code from the app. An administrator with `users:manage` can remove a person's two-step login (Users, Reset two-step) when a phone is lost. Everything is in the audit log.
- Administration, Security (`tenant:manage`): "Everyone signs in with a code" makes it required. Until a person has set it up their session can only open My profile and the setup, and they are sent there. Other choices on that page are number masking and scoring calls as they end.
- **Hiding numbers from agents** ("Hide customers' phone numbers"): for people without `calls:read_all`, every number the API gives them is shown as `+919••••••210` (first 4 characters with `+`, else 2, and the last 3; 6 characters or fewer are left alone). This covers leads (list, detail, export), callbacks, Do Not Call and consents, call history, recent calls, missed calls, call-list rows, the call-list dashboard and its Excel export. Searching by number is switched off for them, since it would give a number away a guess at a time. Supervisors and administrators see full numbers.
- Calls still work: call-list rows are dialled by row on the server; Call on a lead or a missed call asks `POST /agent/dial-target` (only the agent's own lead or missed call) for the number at that moment, and every such reveal is in the audit log (`number.revealed_for_call`). The number of a live call is hidden on screen too. Honest limit: the browser has to hand the full number to the call server, so a determined agent with the browser's developer tools can still see the number of a call they place or receive; a number typed on the Softphone page is the agent's own input.
- **Scoring calls as they end**: when a call with a saved transcript ends (or its transcript is saved after it ended), it is scored against the scorecard. Nothing happens without a scorecard.
- **Passwords** (no migration): My profile, Password changes your own (current password needed; wrong ones count towards the lockout; other devices are signed out, this one stays in). Forgot password (`POST /auth/password-reset`) works with the code from the authenticator app or a recovery code, so only for people with two-step login; the same answer for every wrong detail. Everyone else: an administrator with `users:manage` sets a new password under Users, Set password (not their own, not for someone with more permissions); the person is signed out everywhere and a lockout is lifted. All in the audit log. Every password box has an eye button to show what was typed.
- **Signed-in devices** (My profile, Where you are signed in): each sign-in is one session (a refresh-token family; the access token carries its id as `fam`). A person sees their own, with device, address and times, and signs one or all the others out. An administrator can sign a person out everywhere (Users, `POST /users/:id/sign-out`). A signed-out device loses access when its access token ends (at most 15 minutes).
- **Inactivity** (migration 0031, Security page): the browser signs a person out after 15 minutes to 8 hours with no mouse, keyboard or touch in any tab (shared through localStorage), never during a call, with a warning a minute before. While someone works the browser renews the session every 5 minutes; the server refuses to renew a session not renewed for the limit plus 15 minutes (measured by the database clock), which covers a closed or sleeping computer.
- **Sign-in addresses** (Security page): addresses or ranges, IPv4 and IPv6, at most 100. From any other address, sign-in, the two-step code, forgot password and renewing a session are refused (403 with a plain message; a wrong password there does not count). Requests with a live access token are not checked again, so an address change takes effect within 15 minutes. The administrator saving the list must be on it. On Vercel the address is the visitor's public one.
- **Password rule** (Security page): shortest password 12 to 64 characters, for every new password (change, forgot, set by an administrator, new user). "Ask for a new password" every 30 to 365 days: an older password (`users.password_changed_at`, or the account's creation time for passwords set before 0031) gives a session that can only open My profile and change it (`pw` claim, like two-step setup).
- Not built: Google or Microsoft sign-on (it needs an OAuth client from a Google or Microsoft account), sign-in codes by SMS or email, and a QR code for the setup.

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


## Second round of features (migration 0032)

- **Chat bot** (Web Chat settings, "Chat bot options"): a menu of options, three levels deep, up to 60 in all. A visitor picks one, or writes words that share a word with an option's name, and gets the answer written for it. "agent" or the button "Talk to an agent" passes the chat to the queue; "menu" goes back to the main menu. A chat the bot is answering is not shown to agents until it is passed over (status `bot`; it ends by itself after 6 hours). There is no AI.
- **Chat files**: either side can send a file of up to 1.5 MB, ten per chat. Only images, PDF, text, CSV, Word and Excel files are taken, and the start of each file must match its name. Files are stored in the database with the chat (removed with it after 90 days) and are always sent back as a download. The chat window offers "Send a file" once an agent has joined, and the server refuses a file while the bot is still answering.
- **Passing a late chat back**: with "Pass a chat back to the queue after" set (30 seconds or more), a chat that its agent has not answered in that time goes back to the queue once, and is not given to the same agent automatically.
- **Website context**: the chat button passes the page title, the page the visitor came from, the browser language and up to ten short values from `data-context-*` attributes. The agent sees them above the conversation.
- **Customer rating of a call (C-SAT)**: on Call details, the agent of the call or a supervisor writes down the customer's rating (1 to 5) and a comment, after the call has ended. The "Customer satisfaction" report shows it for each agent.
- **Saved lead selections**: on Leads, named sets of filters, private to a person or shared by an administrator (30 per person).
- **Designed reports**: on Reports, hide columns, then keep the design (report, columns, filters, length of the period) under a name for everyone who may see reports (100 per company). Excel is not offered while columns are hidden.
- **Needs attention** (no table): supervisors see a strip on the dashboard and the Supervisor Console: an agent in after-call work for over 10 minutes, half or more of at least five calls in the past hour failing, chats waiting past the first-reply target or with no agent online, callbacks over 15 minutes late.
- **Found in the call** (no table): phone numbers, amounts, dates, e-mail addresses and reference numbers picked out of a transcript by patterns, shown on Call details.
- **Several numbers for one lead** (migration 0033): a lead keeps its main number and up to four others, each with an optional name ("Office", "Husband"). They are added and removed on the lead, and shown in the Agent Console with a Call button. A number can belong to one lead in a company, whether it is a main or other number, in manual entry, edit and import. A call from any of them is matched to the lead. When numbers are hidden, agents see them masked and the real one is given only to call, and written to the audit log. Deleting a lead frees its numbers.
- **With this customer** (no table): the lead screen shows the customer's calls (on the main or any other number), chats (started with one of their numbers or their e-mail address) and callbacks for the last 365 days: totals, talk time, missed incoming calls, chat ratings, first and last contact, and the 15 most recent items. The text holds no phone numbers, so hiding numbers still holds. Agents see it only for their own leads.
- **Next number offered** (no table): after the outcome No Answer, Busy or Invalid Number is saved in the Agent Console, and the lead has another number that has not been dialled in this visit, the console keeps the lead open and offers the next number ("Call it" / "Not now"). Numbers are offered in the order kept, the main number counting as tried. The agent presses Call, so nothing is dialled by itself. "Save and next lead" skips the offer. Which numbers were tried is kept on the screen only.
- **Automatic rules** (migration 0034): on Call Outcomes, an administrator adds rules of the form "when the outcome is X, then do Y": plan a callback after 1 to 168 hours, change the lead's status, or tell the supervisors (the message shows in the Needs attention strip with a Done button). Rules run in the same step as the saved outcome, in the order they were made, and each is written to the lead's history. A callback rule does nothing when the agent already chose a callback time. Rules never start other rules. Up to 30 per company; they can be switched off or deleted.
- **Customised dashboard** (migration 0035): a Customise button on the dashboard lets each person show or hide cards and move them. It is kept per person on the server (table `user_preferences`, which also holds their language). Cards a person may not see never appear, whatever is saved.
- **Hindi screens** (no migration): each person picks English or Hindi under My profile; the choice is kept in `user_preferences` and on the device. Screen text is written in English in the code and passed through `t('...')`; Hindi lives in `apps/web/src/i18n/hi.ts`, and a missing phrase shows English. Done: the signed-in screens, including campaigns, reports, call lists and servers, roles, integrations, settings and confirm dialogs. Still English: other text written by the server (errors, call results), exported files, saved data, and the public website chat widget. The Hindi is unreviewed.
- **QR code for two-step setup** (no migration): `apps/web/src/lib/qr.ts` draws the code (byte mode, level M, up to 213 bytes); `jsqr` is a dev-only dependency used to test it.
- **Caller ID** (migration 0036): Administration → Caller ID holds the company's numbers (up to 20) and a mode: off, same customer same number, or take turns. When a call is created the server picks the number, saves it with the call (`callerId`), and the softphone sends it as a `P-Preferred-Identity` header. This is a request: the call server and carrier decide whether the customer sees it, and this has not been tested against a call server.
- **Install as an app**: a web manifest and icons let Chrome and Edge install the web app.

## Not built
- **Recording** (storage, playback, access log, retention): the call servers are not set up to record yet, and no recording would exist to play.
- **Email retrieval and sending, SMS sending, external CRM sync**: settings and a connection test exist; the features themselves do not.
- **Inbound queues, IVR, skill routing and call transfer**: these need the call server's own queue configuration.
- **Predictive dialling**: needs several simultaneous lines per agent and a separate compliance review.
- **Master data screens** (states, cities, languages, lead sources) and **CRM customer profiles**.
- **PDF export** as a file: use Print, then Save as PDF.
- Two known advisories in dependencies (`zod` below 4.6.6 in `event-schemas`, `uuid` below 11.1.1 inside `exceljs`): not changed, since an upgrade could break the build; review before production.
