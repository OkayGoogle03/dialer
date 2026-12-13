// Checks the one thing Deepgram's documentation does not state: that a browser-style WebSocket accepts the short-lived token.
// Run from the repo root:  node --env-file=.env scripts/deepgram-probe.mjs
// It sends one second of silence (a fraction of a cent). Neither the key nor the token is ever printed.
const key = process.env.DEEPGRAM_API_KEY;
const api = process.env.DEEPGRAM_API_URL || 'https://api.deepgram.com';
if (!key) { console.error('DEEPGRAM_API_KEY is not set in .env'); process.exit(1); }

const grant = await fetch(`${api}/v1/auth/grant`, { method: 'POST', headers: { Authorization: `Token ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ ttl_seconds: 60 }) });
if (!grant.ok) { console.error(`Token request refused: HTTP ${grant.status}. The key needs at least the Member role.`); process.exit(1); }
const { access_token: token, expires_in: ttl } = await grant.json();
console.log(`1. Token request: OK (valid ${ttl} s to open a connection)`);

const url = `${api.replace(/^http/, 'ws')}/v1/listen?model=nova-3&language=multi&language_hint=en&language_hint=hi&encoding=linear16&sample_rate=16000&interim_results=true&mip_opt_out=true`;
const attempt = (scheme) => new Promise((resolve) => {
  const ws = new WebSocket(url, [scheme, token]);
  let opened = false; let result = false;
  const timer = setTimeout(() => { ws.close(); resolve(`no answer within 10 s`); }, 10_000);
  ws.onopen = () => { opened = true; ws.send(new ArrayBuffer(32_000)); ws.send(JSON.stringify({ type: 'CloseStream' })); };
  ws.onmessage = () => { result = true; };
  ws.onerror = () => undefined;
  ws.onclose = (e) => { clearTimeout(timer); resolve(opened ? `connected${result ? ' and answered' : ''} (closed ${e.code})` : `refused (close code ${e.code})`); };
});

const bearer = await attempt('bearer');
console.log(`2. Browser-style connection with ['bearer', token]: ${bearer}`);
if (bearer.startsWith('connected')) console.log('   This is what the app uses. The trial can go ahead.');
else {
  console.log(`3. Trying ['token', token] instead: ${await attempt('token')}`);
  console.log('   The app uses \'bearer\'. Send this output back before testing calls.');
}
