# Teckinfo features that are not fully built: why, how, and what is needed

Written on 19 December 2026, after the second round of building. It covers every row of `docs/teckinfo-feature-status.md` that is "Not built" or "Partly".
Each item says **why** it is not done, **how** it can be done, and **what is required** before anyone can start. "Required" means something this project does not have: an account, a server, money, a decision, or a licence.

## 1. Built in this round (no longer on the list)

| Feature | What exists now | What it still lacks |
|---|---|---|
| Integrated chat bots | A menu-driven bot with an editor (three levels, hand-over to an agent). No AI. | Understanding free text beyond shared words. |
| File transfer in chat | Both ways, up to 1.5 MB, only images, PDF, text, CSV, Word and Excel files, each checked inside, always sent as a download. | Virus scanning; larger files. |
| C-SAT on call | The customer's rating (1 to 5) written down by the agent or a supervisor; a report by agent. | The customer rating it themselves by pressing a key (needs the call server's IVR). |
| SLA management | First-reply target, late chats flagged, a chat nobody answered goes back to the queue once. | Escalation by e-mail, SMS or phone (needs those services). |
| Context passed from the website | Page address, page title, where the visitor came from, language, and values the website chooses (`data-context-*`). | Logged-in customer details (the website would have to send them securely). |
| Phone order rule | Up to four other numbers per lead with a Call button each; after the outcome No Answer, Busy or Invalid Number is saved, the Agent Console offers the next number not yet dialled, in order. The agent presses Call; the real number is still revealed only to call, and DNC applies. | Dialling the next number by itself (it needs the campaign's progressive mode to understand several numbers), a set of results other than those three (custom outcomes are not included), and remembering which numbers were tried after the agent leaves the lead. |
| Customer data insights | A "With this customer" card on each lead: calls on any of its numbers, chats by number or e-mail, callbacks, figures and the 15 most recent items. | Customers who are not leads; calls placed with a dial prefix stored in the number; sentiment and trends. |
| Automated workflow (partly) | Rules on Call Outcomes: when an outcome is saved, plan a callback after N hours, change the lead's status, or tell the supervisors (a note in the Needs attention strip until marked done). Up to 30 rules; they never start each other; a callback rule steps aside when the agent chose a time. | Rules on other events (a lead created, a chat ended, a missed call), messages to customers (needs SMS or e-mail accounts), conditions beyond the outcome. |
| QR code for two-step setup | The setup screen shows a QR code to scan, drawn by a small encoder in the app (no library; a test reads it back with an independent decoder). The key and link are still shown. | Nothing. |
| Customised dashboards | A "Customise" button on the dashboard: show or hide each card, move it up or down, back to standard. Kept per person on the server, so it follows them to another device. | The Supervisor Console and Wallboard stay fixed; widgets other than the existing cards (charts of the person's choice). |
| Dynamic or sticky caller ID (app side) | Caller ID page: a list of the company's numbers, and "same customer, same number" (the number last shown to that customer, else a stable pick) or "take turns". Chosen when the call is created, saved with the call, and sent as a P-Preferred-Identity header. | Showing it to the customer: needs a call server and carrier that accept it, and numbers the company owns. Not tested against any call server, and this project makes no claim that it works until it is. Choosing by area or campaign. |
| Pass filter, advanced lead selection | Named, saved selections of the Leads filters, private or shared. | Rules that pick leads automatically for a campaign. |
| Entity detection | Phone numbers, amounts, dates, e-mail addresses and reference numbers found in transcripts, by patterns. | Names and places (needs a language model). |
| Design your own reports (partly) | Choose a report, its columns, the filters and the period, and keep it under a name; CSV of the columns shown. | A free-form designer across tables, charts, scheduling. |
| Flow designer (partly) | A tree editor for the chat bot's menu. | Drag and drop, and flows for IVR or e-mail. |
| System alerts (partly) | A strip for supervisors: an agent stuck in after-call work, failing calls, late chats, overdue callbacks. | Disk, server and service health; alerts by e-mail or SMS. |
| Mobile (partly) | The web app can be installed from Chrome or Edge as an app with its own icon. | A real Android or iOS app (section 6). |

## 2. Can be built without anything from outside (not done yet)

These need only time, and for some a decision. None needs an account, a server or money.

| Feature | Why it is not done yet | How | Required |
|---|---|---|---|
| Multi-language CRM designer | Lead fields are fixed. | Custom fields per company with labels in several languages, shown on Leads and in imports. | A decision on field types and where they appear. |
| Screens in Hindi (the rest of them) | Done: a language choice per person (kept on the server), a Hindi dictionary, and the menu, top bar, sign-in, dashboard (with Customise) and profile in Hindi. Also the Agent Console, Leads, Callbacks, Chats, Call History, Softphone, Supervisor, Wallboard, Quality, Live Calls, Do Not Call, Consent, Users, Teams and Caller ID. Campaigns, Reports, Roles, Integrations, Call Servers, Call Lists, the chat and security settings, and some long help paragraphs are still English, and fall back to English by themselves. | Wrap the text of each remaining screen in `t('...')` and add its Hindi to `apps/web/src/i18n/hi.ts`; a test fails if a `t('...')` has no Hindi. | A native Hindi speaker to review what is there, and a decision on which screens come next (the Agent Console and Leads are the longest). |
| Agent disposition view, dialer view | The numbers exist in reports but not as a live screen. | A live screen on the existing monitor data. | Nothing. |
| Knowledge base library | Only the company's own replies. | Documents (text or PDF) per company, searched by the agent and offered as suggestions. | Storage choice; PDF text extraction needs a library (a new dependency, so approval first). |

## 3. Needs the call server (PBX)

The app is a softphone and a set of screens. Queues, IVR, recording and live control of a call happen inside the call server (for example Asterisk or FreeSWITCH). Until a call server is set up for it, the app has nothing to show or control.

**Update:** the PBX setup kit now also covers queues, an IVR (dial 6000), a key-press rating, recording and a read-only event user: `ops/pbx-new/contact-centre.sh` (see section 6 of `ops/pbx-new/README.md`). It is checked only by generating files in a scratch folder; it needs a real server, which the user provisions. The Dialer screens that read these queue events, list recordings or let a supervisor listen are not built, because they need a running PBX to design and test against.

| Feature | Why not | How | Required |
|---|---|---|---|
| ACD, skill-based routing, sticky agent, queue display, virtual patching, CTI and ACD engine | Queues live in the call server. | Configure queues in the PBX; send queue and agent events to the app (Asterisk AMI or ARI); use the skills already stored in the app to build the routing. | A dedicated PBX the project owns (not an existing one), with queues configured, and an events link to the app. |
| Dynamic IVR, menus, call flows, consent gateway IVR, self-service and multilevel IVR, outbound IVR (AOD, OBD), group notification calls | IVR runs in the call server. | Build the flow in the PBX dialplan or an IVR engine driven by the app's flow editor; save results (consent, ratings) back to the app. | A PBX; recorded prompts; for text-to-speech and speech recognition, an outside service (section 5). |
| Voice recording, screen recording, centralised recording, on-demand recording, formats | The audio passes through the call server; the app keeps no audio. | Record on the PBX (MixMonitor or equivalent), store in object storage, link each file to its call, play it in Call History with access control. Screen recording needs an agent-side recorder in the desktop app. | A PBX with recording on; storage and its cost; a retention and consent policy (call recording law). |
| Voice analytics | Needs audio, and none is kept. | Run analysis (tone, silence, talk over) on recorded audio. | Recording first; an analysis tool or service. |
| Remote barge, whisper, seize | Needs control of the live call. | Use PBX spy channels (ChanSpy) started by the app for a supervisor. | A PBX; a second softphone line for the supervisor. |
| Trunk, IVR, service and queue views, wallboard of queues | No live data for them. | Read trunk and queue state from the PBX and show it on the existing monitor. | A PBX that reports it. |
| Secure RTP with TLS, end-to-end voice encryption | Depends on how the PBX is configured. | Enable SRTP and TLS (WSS) on the PBX with a real certificate. | A PBX with a domain name and certificate. The app does not claim WebRTC or WSS works until real tests pass. |
| Predictive, power and blaster dialing, pacing ratio | Needs several lines per agent from the PBX and a compliance review. | Place several calls per available agent and connect the first answered; adjust by the abandoned-call rate. | A PBX with enough lines, a compliance review (an abandoned-call limit and scrubbing against the national do-not-call register), and a decision to enable it. |
| Video calling, GSM devices | Needs video through the PBX, or physical GSM gateways. | Video: WebRTC video through the PBX and a TURN server. GSM: a gateway device with SIM cards. | A PBX with video, a TURN server, or hardware. |
| Carrier selection (partly) | Prefixes and processes choose the route. | Least-cost or failover routing across carriers using the PBX trunks. | Several carriers' trunks on the PBX. |

## 4. Needs an outside account or money

| Feature | Why not | How | Required |
|---|---|---|---|
| E-mail channel, auto e-mail responder, templates, CC and BCC, attachments, auto-trigger, mailboxes, routing, SLA colours, auto tickets | The app cannot send or read mail by itself. | Connect a mailbox over IMAP and SMTP (or a provider's API), turn each mail into a ticket, answer from the agent console. | A company mail account with credentials, kept as secrets; a sending domain with SPF and DKIM. |
| SMS (alerts, OTP login, multichannel delivery) | Needs an SMS provider; in India, registered sender IDs and templates. | The Integrations page already has settings and a connection test. Add a sender for the provider and use it for alerts and OTP. | An SMS provider account, registered sender ID and templates (DLT), and money per message. |
| WhatsApp Business | Needs Meta's approval and a provider. | Receive and send through the WhatsApp Business API and show them as chats. | A Meta business account, an approved number, a provider (or direct access), message charges. |
| Facebook, Twitter (X) and other social channels | Needs each network's developer account and permission. | Read and reply through each network's API. | Developer accounts and app review for each network. |
| Google or Microsoft sign-on | Needs an OAuth client. | Add "sign in with Google" and "with Microsoft" next to the password, and match people by e-mail. | An OAuth client from a Google or Microsoft account for this app, with its redirect addresses; the company's choice of who may sign in. |
| Active Directory | Needs a directory to talk to. | LDAP or SAML sign-in and user sync. | The company's directory server reachable from the app, a service account, and a decision on single sign-on. |
| Scheduled and e-mailed reports | Needs mail. | Run a saved report on a schedule and mail the file. | The e-mail account above, plus a scheduler (Vercel cron or similar). |
| Pre-built connectors for CRMs | Each CRM has its own API and each needs an account to test. | One connector at a time (for example Salesforce, Zoho, HubSpot). The signed webhooks and a delivery log exist today. | An account in each CRM and its API credentials, and the list of fields to map. |
| Speech-to-text volume, text-to-speech, speech recognition in IVR | Pay-per-minute services. | Transcription already uses a provider key held as a secret. TTS and IVR recognition would use similar providers. | A provider account and a budget. |

## 5. Ruled out for now, and what would change that

| Feature | Why not | How, if it were wanted | Required |
|---|---|---|---|
| AI voice bots, AI chat replies, AI e-mail responder, Gen-AI bots | The decision was that customers do not get AI-written replies. | A language model behind the bot and e-mail, with guardrails, a hand-over to a person, and logging. | A decision to allow it; a model provider account and budget; a review of what customers are told and what data is sent. |
| Natural language understanding | Matching is by words, not meaning. | A language model or an NLU service for intent. | The same decision and account. |
| AI agent performance evaluation, AI sentiment, AI agent assist, 3rd-party bots | Scoring and replies today use word lists and rules. | A language model to score calls and suggest replies. | The same decision and account, and a test on real calls before trusting scores. |
| Speech analytics beyond words (tone of voice) | No audio is kept. | Analyse recorded audio. | Recording (section 3), then an audio analysis service. |

## 6. Infrastructure, certification and platforms

| Feature | Why not | How | Required |
|---|---|---|---|
| VAPT and PCI-DSS | Certification, not code. | An independent test (VAPT) and an assessment (PCI-DSS) with fixes after each. | An auditor, a scope, money, and months of work. |
| 5,000,000 calls a day | Not load tested; the call server decides the limit. | Load test the API and database, size the PBX, queue the work that is not live. | A test environment, PBX capacity, and a budget for it. No claim is made. |
| Redundancy and high availability | The API runs on Vercel and the database on TiDB, but nothing is set up for failover. | A second region, health checks and failover for the PBX, a runbook, regular restore tests. | A second PBX and region, and the cost of running both. |
| On-premises and hybrid deployment | Not packaged. | Container images and install scripts for the API, web and a database. | A target environment, a support plan, and a decision on how updates and migrations are delivered. |
| G.729 codec | Licensed. | Buy licences for the PBX or use a transcoding service. | A licence per channel and a PBX that supports it. |
| Agent app for Linux | Only Windows is built and tested. | Build the desktop app for Linux. | A Linux build machine and testers; any other system already works through the browser. |
| Android and iOS apps | Native apps need their own build and store accounts. | A native or wrapped app that uses the same API and a WebRTC softphone. | Apple and Google developer accounts, Mac hardware for iOS, a decision on features, and push-notification setup. Calling from a phone browser is limited today. |

## 7. What to do first

1. Decide whether a **call server for the project** will be set up. Many of the missing items wait on that (section 3). The earlier trial server must be deleted by 25 December 2026, and nothing here should be set up on any existing call server.
2. Supply an **outside account** only when one of its features is wanted: a mail account unlocks the most (e-mail channel, e-mailed reports, escalation).
3. Choose from section 2 what to build next. They need no accounts.
