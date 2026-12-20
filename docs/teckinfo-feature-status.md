# Teckinfo "ID Cloud" brochure: what the Dialer has

Checked on 18 December 2026 against the brochure "Teckinfo Omni Channel Presentation" and against the code and the live site; rows brought up to date on 20 December 2026. The brochure describes a full contact-centre product; this app is a smaller one built on a browser softphone and a company's own call server (PBX).

- **Built**: works in the app and is tested.
- **Partly**: a smaller version exists; the note says what is missing.
- **Not built**: and why. The reasons are one of four: it needs the call server configured (queues, IVR, recording); it needs an outside account or money (email, WhatsApp, social, SMS); it was ruled out (AI voice bots, AI replies); or it is infrastructure and certification, not software.

For every item still missing, why, how it could be built and what it needs, see `docs/teckinfo-not-built.md`.

Where this document says "no AI", the feature is made from word lists and counting, so it can miss a way of saying something.

## Platform and product

| Brochure item | Status | Note |
|---|---|---|
| Centralized platform: upload leads from many sources | Built | Excel/CSV import of leads and call lists; one set of screens for all |
| Reports and analytics on a central dashboard | Built | Dashboard, 11 reports, Supervisor Console |
| Real-time transcription | Built | Speech-to-text during a call (English and Hindi), text only, saved for 90 days |
| Offline transcription | Built | Saved transcripts are read afterwards on Call details |
| AI-based agent performance evaluation | Partly | Quality scoring against a scorecard, no AI |
| Speech analytics | Partly | Talk measures and alert phrases from text; tone of voice is not available (no audio kept) |
| Sentiment and keyword analysis | Partly | Customer mood from word lists; alert phrases; no AI |
| AI Agent Assist | Partly | Suggested replies chosen by rules from the last turns, in the customer's language; no AI |
| Speech-to-text, call summarization, entity detection | Built | Transcription; summary from the words; phone numbers, amounts, dates, e-mail addresses and reference numbers found by patterns (no names or places; no AI) |
| AI voice bots with transfer to live agents | Not built | AI replies to customers ruled out |
| Auto email responder | Not built | Needs a mail account; AI ruled out |
| Pre-built connectors for CRMs | Partly | Signed webhooks, saved SMS/email/CRM settings and a delivery log; no ready-made connector |
| Extensive APIs | Built | REST API with documentation at /api/docs |
| 3rd-party bots, agent assist | Not built | |
| Cloud deployment | Built | Web on Vercel, database on TiDB |
| On-premises and hybrid deployment | Not built | Not packaged |
| Number masking | Built | Company choice (Administration, Security): agents see +919••••••210 in lists, history, exports and on a live call; supervisors see full numbers. The browser still receives the number at call time, and each reveal for a call is audited |
| End-to-end encryption of voice and data | Partly | HTTPS for the app; credentials encrypted at rest; voice security depends on the call server (WSS) |
| VAPT, PCI-DSS certification | Not built | Certification, not code |
| New channels: voice, email, chat, social | Partly | Voice and web chat; email and social not built |
| 5,000,000 calls a day | Not built | Not claimed; not load tested at that size |

## Key capabilities

| Item | Status | Note |
|---|---|---|
| CTI and ACD engine | Partly | Softphone through the call server and live call events; no call queues (ACD) |
| Browser-based interface | Built | |
| Roles and rights-based login | Built | Roles with permissions, teams |
| Multi-factor authentication, Google sign-on | Partly | Two-step login with an authenticator app (can be required for everyone), recovery codes. Google and Microsoft sign-on built, off until an OAuth client is added ([account setup](account-setup.md)) |
| Password reset by the user | Built | Change it on My profile; forgot password with the authenticator code (two-step users); an administrator sets a new one under Users. An e-mailed reset link is built, off until a mail account is added ([account setup](account-setup.md)) |
| Agent OS Windows and Linux | Partly | Windows desktop app; any other system through the browser |
| Unified agent | Partly | Calls and chats on one console; email and social not built |
| Drag-and-drop flow designer (bots, IVR, email) | Partly | A tree editor for the chat bot's menu; not drag and drop, and not for IVR or e-mail |
| SIP softphone, WebRTC | Built | In the browser and in the Windows app |
| Secure RTP with TLS | Partly | Depends on the call server being set up for it |
| G.729 codec | Not built | Licence |
| Email, SMS, WhatsApp, social media | Partly | E-mail and SMS can be sent by call-outcome rules and reports can be e-mailed, both off until the accounts are added; no mailbox or two-way SMS; WhatsApp and social media not built |
| Video on chat | Not built | |
| Voice and screen recording, on-demand recording, formats | Not built | Needs the call server to record; none is set up |
| Multi-language CRM designer | Partly | A company's own lead fields (text, number, date, list) with a Hindi name; no screen or layout designer |
| Active Directory integration | Not built | |
| Redundancy and high availability | Not built | |

## Voice bots, email auto-responder

Not built: deterministic and Gen-AI voice bots; deterministic and LLM email responders. AI replies were ruled out, and email needs a mail account.

## Agent Assist (human agent)

| Item | Status | Note |
|---|---|---|
| Guidance in real time: ready answers on screen | Built | Suggested Replies, in English, Hindi or Hinglish, with the lines to say after checking; ready-made sets for bank, insurance and online shop |
| Knowledge base integration | Partly | The company's own replies and text articles agents can search; no PDF or file upload |
| Sentiment analysis, alerts | Partly | Alert phrases during the call; customer mood after, from word lists |
| Natural language understanding | Not built | Matches words, not meaning |
| Automated workflow | Partly | Rules an administrator makes: when an outcome is saved on a lead, plan a callback, change the status, tell the supervisors, or e-mail or text the customer (not if they withdrew consent; off until the accounts are added). No rules on other events, no chains of rules |
| Auto call summarization | Built | Customer summary and Agent summary, no AI |
| Customer data insights | Built | On every lead: calls (any of its numbers), chats (by number or e-mail) and callbacks with figures and a recent list, last 365 days; plus caller lookup and lead history. Customers not yet leads are not covered |

## AI-powered quality module

| Item | Status | Note |
|---|---|---|
| Analyze 100% of interactions | Built for calls | Every call with a transcript is scored as it ends when the company turns it on (Administration, Security); chats are not scored |
| Auto-generated score | Built | 0 to 100 from the company's scorecard, with every criterion explained |
| Keyword analytics | Built | Phrases to say or avoid, at the start, the end or anywhere |
| Voice analytics | Not built | No audio is kept |
| Customer emotion: positive, negative, neutral | Built | From word lists |
| Audit trails | Built | Every scoring and scorecard change is in the audit log |
| Customizable evaluation criteria | Built | Up to 30 criteria with weights |

## Voice features, inbound

| Item | Status | Note |
|---|---|---|
| ACD, skill-based call routing, virtual patching, sticky agent, call queue display | Not built | Need queues on the call server |
| Customer information pop-up | Built | Caller lookup when a call comes in |
| Options for call back | Built | Callbacks with a time, due callbacks offered first, missed-call list with call back |
| Dynamic or drag-and-drop IVR, menu options, dynamic call flows | Not built | Need the call server |
| Multi-language support | Partly | Transcripts and replies in English and Hindi. Each person can choose Hindi for the signed-in screens (My profile → Language). Still English: some server messages, exported files, saved data and the public website chat. The Hindi is a first translation, not yet checked by a native speaker |
| Voice recording, screen recording | Not built | See above |

## Voice features, outbound

| Item | Status | Note |
|---|---|---|
| Preview and click-to-call | Built | Agent Console shows the lead, then calls; the Softphone and Call Lists dial |
| Progressive | Built | Next call after the outcome is saved |
| Predictive, power, blaster | Not built | Need several lines per agent and a compliance review |
| Skill-based dialing | Built | Skills; a campaign can need one |
| Centralized lead uploader | Built | Leads and Call Lists import |
| Pacing ratio | Not built | Only for predictive modes |
| Dynamic or sticky caller ID | Partly | App side built: a list of the company's numbers, "same customer, same number" or "take turns", sent with each call as a request (P-Preferred-Identity). Not tested against a call server: whether the customer sees it depends on the server and carrier |
| C-SAT on call | Partly | The customer's rating (1 to 5) written down by the agent or a supervisor, with a report; not asked by the call server's IVR |
| Advanced dialing rules | Built | See the next table |
| Do not call management | Built | Enforced on the server for every call |
| Consent gateway IVR | Partly | Consent records; no IVR |
| Carrier selection for outbound calls | Partly | Dial prefixes and processes pick the route |
| Video calling, GSM devices | Not built | |

## Advanced dialing features

| Item | Status |
|---|---|
| Dialled attempt algorithm, max total attempts, apply max attempts logic | Built |
| Max days after first attempt | Built |
| Lead expire or fail after the limit | Built |
| Time or interval-based attempts | Built (minutes between attempts) |
| Number-based attempts, day-wise attempts | Built (attempts in all, attempts in a day) |
| Pass filter, advanced lead selection | Built (filters and allocation on Leads, and named, saved selections, private or shared; no rules that pick leads by themselves) |
| Phone order rule | Built for agents (up to four other numbers per lead; after no answer, busy or an invalid number the Agent Console offers the next number, in order, and the agent decides to call it; not dialled by itself, and not in progressive auto-call) |

## IVR, blaster and outbound IVR

Not built: self-service and multilevel IVR, AI or ML voice assistance, outbound IVR (AOD, OBD), blaster and group notification calls, text-to-speech, speech recognition in IVR, scheduled blasts. They need the call server and, for the AI parts, were ruled out.

## Remote agents

| Item | Status | Note |
|---|---|---|
| Works over VPN or broadband; PC, laptop, tablet | Built | Browser and Windows app |
| Login from a mobile | Partly | The screens fit a phone; calling from a phone browser is limited |
| SMS and IVR OTP login | Not built | |
| Real-time agent monitoring | Built | Supervisor Console |
| Mobile app for Android and iOS | Partly | The web app can be installed from Chrome or Edge with its own icon; no native app |
| Centralized call recording | Not built | |
| Agent productivity analysis | Built | Reports |

## Email, WhatsApp, social media

Not built: mailboxes, routing, templates, SLA colours, auto ticket generation; WhatsApp Business API; Facebook and Twitter integration. They need outside accounts and money.

## Web chat

| Item | Status | Note |
|---|---|---|
| Chat from your website | Built | One line on the page; a Chat button |
| Intelligent routing | Built | To the online agent with the fewest chats, up to a limit |
| Unicode languages | Built | Tested in Hindi |
| Canned messages | Built | Ready-made replies |
| SLA management | Built | A first-reply target, late chats flagged, a chat nobody answered goes back to the queue once, figures; no e-mail or SMS escalation |
| Interaction statistics | Built | Chats, answered, first reply, target met, ratings, by agent |
| Integrated chat bots | Built | A menu-driven bot with an editor (three levels, hand-over to an agent). No AI |
| Multiple concurrent chats | Built | |
| File transfer | Built | Both ways in chat, up to 1.5 MB, images, PDF, text, CSV, Word and Excel, checked inside, always a download |
| Context passed from the website | Built | Page address and title, where the visitor came from, language, and values the website chooses |
| Online and offline support | Built | Visitors can leave a message when nobody is online |
| Customer rating at the end | Built | 1 to 5 stars with a comment |

## Notifications

| Item | Status | Note |
|---|---|---|
| Templates, CC and BCC, attachments, auto-trigger | Partly | Rules send a written message by e-mail or SMS by themselves, and reports are e-mailed with the file, off until a mail account is added ([account setup](account-setup.md)). No template library, CC or BCC |
| Multichannel delivery: SMS, email, WhatsApp | Partly | E-mail and SMS from rules, off until the accounts are added and tested with stand-ins only; no WhatsApp |
| System, service and disk alerts | Partly | A strip for supervisors: agent stuck in after-call work, failing calls, late chats, overdue callbacks. No disk or service health, no e-mail or SMS |
| Agent status alerts | Built | Colour limits on the Supervisor Console and Wallboard |
| Message to agents | Built | A supervisor's message across every agent's screen |

## Admin and supervisor console

| Item | Status | Note |
|---|---|---|
| Real-time monitoring, agent view | Built | |
| Agent disposition view | Built | Each agent's last outcome on the Supervisor Console; totals per agent in the reports |
| Extension view | Partly | Call servers and SIP accounts with their registration state |
| Batch activity view, dialer view | Partly | Campaign queue figures; call list results update live |
| Trunk, IVR, service, call queue views | Not built | |
| Report management | Built | |
| Broadcast message | Built | |
| Colour coding for thresholds | Built | Limits can be changed on the device |
| Graphical view | Built | Dashboard charts and the Wallboard |
| Remote barge, whisper, seize | Not built | Need the call server |

## Contact centre wallboard

Built: a page for a TV with no menus, refreshing every 8 seconds, with figures, every agent with their state and time, outcomes and campaigns, and the supervisor's message across the top. Not built: images and video, other databases or CRMs, a layout designer, several zones.

## Reports and analytics

| Item | Status | Note |
|---|---|---|
| Predefined reports, filters, operational metrics, productivity | Built | 11 reports |
| Export in multiple formats | Built | CSV, Excel, print to PDF |
| Design your own dump reports | Partly | Choose a report, its columns, filters and period, keep it under a name; CSV of the columns shown. No free-form designer |
| Scheduled and emailed reports | Built, waiting for an account | Daily, weekly or monthly, off until a mail account is added ([account setup](account-setup.md)); tested with a stand-in only |
| Customized dashboards | Built | Each person shows, hides and orders their dashboard cards, kept on the server for every device; Supervisor Console is fixed |

## Not software

High availability, on-premises and hybrid deployments, 24x7 support and certifications are listed in the brochure as services and are not part of this app.

## What would unlock the rest

- **The call server (Asterisk) configured**: queues and ACD, IVR, recording, barge, whisper, seize.
- **Outside accounts**: a mail account (switches on e-mailed reports, rule e-mails and password reset links, and is needed for an e-mail channel), an SMS gateway, a WhatsApp Business provider, Facebook and Twitter.
- **A decision on AI**: voice bots, written summaries, replies, tone of voice.
- **A compliance review**: predictive and power dialing, blaster calls.

## Added 2026-12-20

Needs migration 0038. E-mail and SMS parts stay off until the accounts in [account-setup.md](account-setup.md) are added, and were tested with stand-ins only.

- Reports e-mailed daily, weekly or monthly.
- Call-outcome rules that e-mail or text the customer, respecting withdrawn consent.
- Knowledge base: text articles, searched by agents. No PDF upload.
- Supervisor Console: each agent's last outcome, each campaign's outcomes today.
- A company's own lead fields (text, number, date, list), with a Hindi name; in the lead form, lead details, CSV export and file import.
