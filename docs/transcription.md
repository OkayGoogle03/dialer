# Live call transcription

State: **Phase 3.** Live text of an answered call is shown to the agent and saved to Call History (text only, never audio), with talk measures, phrase alerts and a Live Calls screen for permitted readers.

## How it works
1. The platform admin switches it on per company (Platform → Tenants → Transcription) and picks the languages. Off by default. The API's database user cannot change this setting.
2. When a call is answered the browser asks `POST /api/v1/transcription/token` for a short-lived token. The server checks: feature on, the call is the person's own and still answered, the customer has not refused (`consents.type = 'recording'`), and no more than 40 tokens for one call. Each token is audited.
3. The browser opens one stream to Deepgram per speaker. Browser calls: the sent and received tracks through `public/pcm-worklet.js` (16 kHz). Windows app: the engine's own PCM (8 kHz).
4. Muted: the agent's audio is not sent (the customer's still is). On hold: nothing is sent. Every connection sets `mip_opt_out=true`.
5. For Hindi and English the model is given banking words to expect (`keyterm`: KYC, UPI, PAN card and others, in `provider.ts`). Deepgram charges this as an add-on (listed at $0.0013 a minute for each stream on 2026-12-14, on top of the stream itself).

The key is `DEEPGRAM_API_KEY` in the host environment only. `DEEPGRAM_API_URL` may select a regional Deepgram host.

## Saved text
- The browser sends finished sentences every 1.5 seconds and the rest after the call ends. A batch sent twice adds nothing.
- The server hides any run of 4 or more digits (any script) before writing. Numbers spoken as words, or split across two lines, are **not** caught.
- Read in Call History → Details (a page of its own: the call, Agent and Customer side by side, the conversation). Agents read their own; `transcripts:read_all` (Tenant Admin, Supervisor) reads everyone's. The page opens with a Customer summary and an Agent summary, put together by rules from the saved text (no AI): the topics called about, then every question or point the customer raised and, under the same number, what the agent answered (or that they only said they would check, or declined). Both are quotes. The questions and answers word for word are under it. Every read is audited; a screen that keeps asking during a call is audited once per 15 minutes.
- During a call both people see the same text: each browser asks for it every 2 seconds. It is built from both devices, each person from their own microphone, with what was only heard over the call filling any gap.
- Kept 90 days. "Caller said no" removes what was saved of that call.
- Needs migration `0022_call_transcripts.sql` and grants: `SELECT, INSERT, DELETE` on `call_transcript_lines` to `dialer_api`, full to `dialer_platform`.

## Before a real test
1. Add a dedicated Member-role key with an expiry date to `.env` as `DEEPGRAM_API_KEY`.
2. `node --env-file=.env scripts/deepgram-probe.mjs` — confirms a browser-style connection accepts the short-lived token, which Deepgram's documentation does not state.
3. Apply `0021_transcription_settings.sql` to the database the app uses, and grant: `SELECT` to `dialer_api`, `SELECT, INSERT, UPDATE, DELETE` to `dialer_platform`.

## Test a call
1. Switch transcription on for the company.
2. Two people, both with headsets, on two test extensions. Sign in, open the Softphone and call.
3. Speak English and Hindi in turn, then over each other. Check speaker labels and times.
4. Mute, then hold: no new text for the muted side / either side. Unmute and resume: text continues with correct times.
5. Change microphone during the call. Drop the network for a few seconds.
6. Press "Caller said no" on a call to a real phone number: text stops, and the next call to that number is not transcribed.

## Talk measures and phrase alerts
- Worked out on the server from the saved lines: share of talk per side, silences over 3 seconds, talking over each other for more than 0.5 seconds. A line is a sentence, pauses inside it included, so the figures are close, not exact.
- Each phrase has a colour group: red (refund, fraud), blue (card, PIN, blocking), green (balance, KYC, Aadhaar). A sentence with none stays plain. Needs migration `0024_alert_phrase_category.sql`; apply before deploying.
- Phrases: Administration → Alert Phrases (`tenant:manage`), at most 100. Whole words, capitals ignored. English heard as Hindi script needs its own spelling. A phrase split across two lines is missed. A removed phrase keeps its old alerts.
- Calling → Live Calls (`transcripts:read_all`): answered calls in progress, asked for every 2 seconds. Text appears once a sentence is finished and saved. Reading a call there is audited once per 15 minutes.
- A call between two of your own users is listed twice, once for each person.
- Needs migration `0023_talk_measures_and_alerts.sql` and grants to `dialer_api`: `SELECT, INSERT, UPDATE` on `alert_phrases`; `SELECT, INSERT, DELETE` on `call_alerts`; `SELECT, INSERT, UPDATE, DELETE` on `call_metrics`. Full to `dialer_platform`. Apply before deploying: Call History reads `call_alerts`.

## Ready-made replies

Administrators can add a set for a bank, an insurer or an online shop (Suggested Replies, "Kind of business"). The general topics (complaint, upset customer, manager, language, call later, end of call, any other question) come with every set. A topic already on the list is left as it is. A company can hold 100 topics.

## Conversation context

Suggestions read the sentence being answered with the five turns of both sides before it. A new topic the customer names is shown first; if the sentence carries on from before ("so what is the limit?"), the matter already being discussed stays beside it. A question that names nothing is answered for what those turns were about. It is rules, not AI: it follows the topics' words, not meaning.

## Reply language

The language of the customer's latest sentence of three words or more decides which replies are shown: English; Hindi (Devanagari); or Hinglish (Hindi and English mixed, or Hindi in Latin letters). Ready-made replies are written in all three, each in one script only. A topic with nothing in that language shows the nearest it has.

## Sentence colours
- Blue: what the customer says. Green: the agent gave a result or a next step. Orange: could not find it, or answered about something else. Red: refused or has no access, so it may need escalating. Anything else (greetings, questions, "let me check") stays plain.
- Decided in the browser from the words used (`tone.ts`), no AI: a way of saying it that is not on the lists stays plain. "Off the subject" only catches a reply about a different matter (card and money, loan, KYC, deposit, login). Alert phrases are still marked in bold, without their own colour in the bubbles.

## Suggested replies
- Administration → Suggested Replies (`tenant:manage`): topics, each with the words that bring it up, up to 18 replies and up to 18 lines for after checking (stored with `>` in front); at most 100 topics. "Add ready-made replies" adds the set for the chosen kind of business (below). The replies promise no amounts or days and never ask for a PIN or OTP; check each against the company's own policy.
- Words joined with `+` ("card + lost") must all be in the sentence, in any order.
- It matches words, not meaning. Measured on the BANKING77 test questions (public, CC BY 4.0, English, a UK-style app bank; not kept in this repository): of the half not read while adding words, the right topic was shown for 66% of the questions the set has a topic for (first for 61%), up from 32% before. The rest mostly showed the general replies or nothing; 4% showed an unrelated topic. Unrecognised cash withdrawals are the weakest (7 of 20). Hindi has not been measured this way. Keep adding words from real calls.
- During a transcribed call the browser matches the customer's sentences against those words and shows up to two topics above the conversation. A question or complaint no topic covers shows the topics that have no words. Ordinary talk leaves the last suggestion in place.
- It reads the last turns, not only the last sentence: a further question that names no topic stays with the topic named up to two customer turns before. Once the agent says they are checking or asks the customer to wait, the "after checking" lines are shown instead.
- The last three suggestions are shown, oldest first. The two before the current one are closed until the agent opens one; the current one is at the bottom, open.
- No AI is used and nothing is sent anywhere else: the agent sees only what was written. The system says nothing to the customer.
- Needs migration `0025_suggested_replies.sql` and grants: `SELECT, INSERT, UPDATE, DELETE` on `suggested_replies` to `dialer_api` and `dialer_platform`. Apply before deploying.

## Not built
Written (AI) summaries, sentiment and scoring. The Summary on a call's page is counted from the text: talk time, sentences, words and alert phrases per side.
