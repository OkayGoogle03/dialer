import { useCallback, useEffect, useState } from 'react';
import { t } from '../i18n';
import { Link } from 'react-router-dom';
import { Alert, Badge, Button, Card, PageHeader, SelectField, TextField } from '@dialer/ui';
import { AgentStateView, api, CallerLookup, CampaignView, MissedCall, NextLead } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { errText, Notice } from '../components/kit';
import { useSharedSoftphone } from '../softphone/SoftphoneContext';
import { useShownNumber } from '../lib/mask';
import { statusLabel } from './LeadDetail';
import { ExtraNumber, LeadNumbers } from './LeadNumbers';
import { MyShifts } from './MyShifts';
import { MAIN_NUMBER, offersNextNumber, pickNextNumber } from './nextNumber';
import { TranscriptPanel } from '../transcription/TranscriptPanel';

const STATE_LABEL: Record<string, string> = { logged_out: t('Logged out'), available: t('Available'), ringing: t('Ringing'), in_call: t('In call'), after_call_work: t('After-call work'), break: t('On break'), offline: t('Offline') };
const CALL_LABEL: Record<string, string> = { idle: t('No call'), dialing: t('Dialling…'), ringing: t('Ringing…'), in_call: t('In call'), incoming: t('Incoming call') };
const tone = (s: string) => (s === 'available' ? 'ok' : s === 'logged_out' || s === 'offline' ? 'off' : undefined);
const PROGRESSIVE = ['progressive', 'blended'];
const AUTO_SECONDS = 5;
const clock = (s: number) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;

/** Seconds since a moment, ticking every second. */
function useElapsed(since: number | null) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { if (since === null) return; const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, [since]);
  return since === null ? 0 : Math.max(0, Math.floor((now - since) / 1000));
}

export function AgentConsolePage() {
  const { me } = useAuth();
  const sp = useSharedSoftphone();
  const [agent, setAgent] = useState<AgentStateView | null>(null);
  const [current, setCurrent] = useState<NextLead | null>(null);
  const [campaigns, setCampaigns] = useState<CampaignView[]>([]);
  const [campaignId, setCampaignId] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [auto, setAuto] = useState(false);
  const [countdown, setCountdown] = useState<number | null>(null);
  // numbers of this lead already dialled (the main number counts as tried: that is the one a lead is first called on), and the offer of the next one
  const [tried, setTried] = useState<Set<string>>(new Set([MAIN_NUMBER]));
  const [offer, setOffer] = useState<(ExtraNumber & { position: number }) | null>(null);
  const [wrapKey, setWrapKey] = useState(0);
  const markTried = (id: string) => setTried((t) => new Set(t).add(id));
  useEffect(() => { setTried(new Set([MAIN_NUMBER])); setOffer(null); }, [current?.lead.id]);

  // the server decides the state (it follows the call server's events), so this screen only shows it and asks again every few seconds
  const loadState = useCallback(() => api.get<AgentStateView>('/agent/state').then(setAgent).catch(() => undefined), []);
  useEffect(() => { loadState(); const t = setInterval(loadState, 5000); return () => clearInterval(t); }, [loadState]);
  useEffect(() => { api.get<CampaignView[]>('/campaigns').then((c) => setCampaigns(c.filter((x) => x.status === 'active'))).catch(() => undefined); }, []);
  useEffect(() => { loadState(); }, [sp.call.state, loadState]);

  const state = agent?.state ?? 'logged_out';
  const inCall = sp.call.state !== 'idle';

  async function setState(next: string) {
    setError(null);
    try { setAgent(await api.post<AgentStateView>('/agent/state', { state: next })); } catch (e) { setError(errText(e, 'Could not change your state')); }
  }

  async function fetchNext(automatic = false) {
    setBusy(true); setError(null); setNotice(null); setCountdown(null);
    try {
      if (state === 'logged_out') await setState('available');
      const next = await api.post<NextLead>('/agent/next-lead', campaignId ? { campaignId } : {});
      setCurrent(next);
      // progressive dialling: the next call starts by itself a few seconds after the customer is shown, unless the agent cancels
      if (automatic && next.campaign && PROGRESSIVE.includes(next.campaign.type)) setCountdown(AUTO_SECONDS);
    } catch (e) { setCurrent(null); setError(errText(e, 'Could not get the next lead')); } finally { setBusy(false); }
  }

  async function refreshLead() {
    if (!current) return;
    try { const lead = await api.get<NextLead['lead']>(`/leads/${current.lead.id}`); setCurrent({ ...current, lead }); } catch { /* the lead may have been given to someone else */ }
  }

  const done = async (msg: string, next: boolean, code?: string) => {
    // no answer, busy or an invalid number: when the lead has another number nobody has dialled, offer it instead of closing the lead
    if (!next && current && offersNextNumber(code)) {
      const numbers = await api.get<ExtraNumber[]>(`/leads/${current.lead.id}/numbers`).catch(() => [] as ExtraNumber[]);
      const nxt = pickNextNumber(numbers, tried);
      if (nxt) { setNotice(msg); setOffer(nxt); setWrapKey((k) => k + 1); await loadState(); await refreshLead(); return; }
    }
    setNotice(msg); setCurrent(null); await loadState();
    if (next) await fetchNext(auto);
  };

  useEffect(() => {
    if (countdown === null) return;
    if (!current || sp.call.state !== 'idle' || sp.reg !== 'registered') { setCountdown(null); return; }
    if (countdown <= 0) { setCountdown(null); void dialTo(sp, !!me?.maskNumbers, { leadId: current.lead.id }, current.lead.phone); return; }
    const t = setTimeout(() => setCountdown(countdown - 1), 1000);
    return () => clearTimeout(t);
  }, [countdown, current, sp, me?.maskNumbers]);

  return (
    <>
      <PageHeader title={t('Agent Console')} />
      <Notice>{t('Your workspace for calling: your state, the next customer, the call, the script, and what happened. Your state follows the call server, so it changes by itself while you are on a call.')}</Notice>
      {error && <Alert>{error}</Alert>}
      {notice && <Alert tone="success">{notice}</Alert>}
      <MyShifts />
      <Card title={t('You')}>
        <div className="row" style={{ alignItems: 'center' }}>
          <strong>{me?.user.displayName}</strong>
          <Badge tone={tone(state)}>{STATE_LABEL[state] ?? state}</Badge>
          <Badge tone={sp.reg === 'registered' ? 'ok' : 'off'}>{sp.reg === 'registered' ? t('Phone ready') : t('Phone not connected')}</Badge>
          {agent && <span className="hint">{t('since')}{' '}{new Date(agent.since).toLocaleTimeString()}</span>}
        </div>
        <div className="row" style={{ marginTop: 10 }}>
          {state === 'logged_out' || state === 'offline'
            ? <Button size="small" onClick={() => setState('available')}>{t('Log in')}</Button>
            : <>
              <Button size="small" variant="secondary" disabled={state === 'available' || inCall} onClick={() => setState('available')}>{t('Available')}</Button>
              <Button size="small" variant="secondary" disabled={state === 'break' || inCall} onClick={() => setState('break')}>{t('Take a break')}</Button>
              <Button size="small" variant="secondary" disabled={inCall} onClick={() => setState('logged_out')}>{t('Log out')}</Button>
            </>}
        </div>
      </Card>

      <div className="row" style={{ margin: '12px 0', alignItems: 'flex-end' }}>
        <SelectField label={t('Campaign')} value={campaignId} onChange={(e) => setCampaignId(e.target.value)} options={[{ value: '', label: t('Any of mine') }, ...campaigns.map((c) => ({ value: c.id, label: c.name }))]} />
        <Button busy={busy} disabled={inCall || state === 'break'} onClick={() => fetchNext(false)}>{current ? t('Skip to the next lead') : t('Get the next lead')}</Button>
        <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}><input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} /> {t('Call the next customer automatically after I save (progressive campaigns)')}</label>
        {current && <span className="hint">{current.reason}</span>}
      </div>
      {countdown !== null && current && (
        <Alert tone="success">{t('Calling')}{' '}{current.lead.name}{' '}{t('in')}{' '}{countdown}{' '}{t('seconds.')}{' '}<Button size="small" variant="secondary" onClick={() => setCountdown(null)}>{t('Cancel')}</Button></Alert>
      )}
      {offer && current && (
        <Alert tone="success">{t('That number did not work out. The next number for')}{' '}{current.lead.name}{' '}{t('is')}{' '}{offer.position}. {offer.phone}{offer.label ? ` (${offer.label})` : ''}.{' '}
          <Button size="small" disabled={sp.reg !== 'registered' || inCall} onClick={() => { const o = offer; setOffer(null); markTried(o.id); void dialTo(sp, !!me?.maskNumbers, { leadId: current.lead.id, numberId: o.id }, o.phone); }}>{t('Call it')}</Button>{' '}
          <Button size="small" variant="secondary" onClick={() => setOffer(null)}>{t('Not now')}</Button>
        </Alert>
      )}
      <Inbound sp={sp} />
      <TranscriptPanel />

      {current ? (
        <div className="dash">
          <Customer lead={current.lead} />
          <CallPanel sp={sp} lead={current.lead} onDialed={markTried} />
          <WrapUp key={wrapKey} current={current} inCall={inCall} onSaved={done} onChanged={refreshLead} onError={setError} />
          {current.campaign?.script && <Card title={t('Script: {name}', { name: current.campaign.name })}><div style={{ whiteSpace: 'pre-wrap' }}>{current.campaign.script}</div></Card>}
          <History lead={current.lead} />
        </div>
      ) : <div className="empty">{t('No lead is open. Choose Get the next lead.')}</div>}
    </>
  );
}

function Customer({ lead }: { lead: NextLead['lead'] }) {
  return (
    <Card title={t('Customer')}>
      <dl className="call-details">
        <div><dt>{t('Name')}</dt><dd>{lead.name}</dd></div>
        <div><dt>{t('Phone')}</dt><dd>{lead.phone}</dd></div>
        <div><dt>{t('Email')}</dt><dd>{lead.email ?? '—'}</dd></div>
        <div><dt>{t('Company')}</dt><dd>{lead.company ?? '—'}</dd></div>
        <div><dt>{t('Status')}</dt><dd><Badge>{statusLabel(lead.status)}</Badge></dd></div>
        <div><dt>{t('Campaign')}</dt><dd>{lead.campaignName ?? '—'}</dd></div>
        <div><dt>{t('Lead')}</dt><dd className="hint">{lead.id.slice(0, 8)}</dd></div>
        <div><dt>{t('Remarks')}</dt><dd>{lead.remarks ?? '—'}</dd></div>
      </dl>
      <p className="hint" style={{ marginBottom: 0 }}><Link to="/leads">{t('Open the lead list')}</Link></p>
    </Card>
  );
}

/**
 * Places a call to a lead. When the company hides numbers from agents the screen only has the hidden number, so the real one is asked
 * for now, from the server, and each time is written to the audit log.
 */
async function dialTo(sp: ReturnType<typeof useSharedSoftphone>, hidden: boolean, target: { leadId: string; numberId?: string } | { callId: string }, shown: string) {
  const number = hidden ? (await api.post<{ number: string }>('/agent/dial-target', target)).number : shown;
  await sp.dial(number);
}

function CallPanel({ sp, lead, onDialed }: { sp: ReturnType<typeof useSharedSoftphone>; lead: NextLead['lead']; onDialed: (id: string) => void }) {
  const { me } = useAuth();
  const shown = useShownNumber();
  const c = sp.call;
  const secs = useElapsed(c.state === 'in_call' ? c.startedAt : null);
  const canDial = sp.reg === 'registered' && c.state === 'idle';
  return (
    <Card title={t('Call')}>
      <dl className="call-details">
        <div><dt>{t('Status')}</dt><dd><Badge tone={c.state === 'in_call' ? 'ok' : undefined}>{c.held ? t('On hold') : CALL_LABEL[c.state]}</Badge></dd></div>
        <div><dt>{t('Direction')}</dt><dd>{c.state === 'idle' ? '—' : c.direction === 'in' ? t('Incoming') : t('Outgoing')}</dd></div>
        <div><dt>{t('Number')}</dt><dd>{c.state === 'idle' ? lead.phone : shown(c.number)}</dd></div>
        <div><dt>{t('Started')}</dt><dd>{c.startedAt ? new Date(c.startedAt).toLocaleTimeString() : '—'}</dd></div>
        <div><dt>{t('Duration')}</dt><dd>{c.state === 'in_call' ? clock(secs) : '—'}</dd></div>
      </dl>
      {sp.error && <Alert>{sp.error}</Alert>}
      {c.note && c.state === 'idle' && <p className="hint">{c.note}</p>}
      <div className="row" style={{ marginTop: 10 }}>
        {c.state === 'idle' && <Button disabled={!canDial} onClick={() => { onDialed(MAIN_NUMBER); void dialTo(sp, !!me?.maskNumbers, { leadId: lead.id }, lead.phone); }}>{t('Call {phone}', { phone: lead.phone })}</Button>}
        {c.state === 'incoming' && <Button onClick={sp.answer}>{t('Answer')}</Button>}
        {c.state === 'in_call' && <Button variant="secondary" onClick={sp.mute}>{c.muted ? t('Unmute') : t('Mute')}</Button>}
        {c.state === 'in_call' && <Button variant="secondary" onClick={sp.hold}>{c.held ? t('Resume') : t('Hold')}</Button>}
        {c.state !== 'idle' && <Button variant="danger" onClick={sp.hangup}>{t('Hang up')}</Button>}
      </div>
      {c.state === 'idle' && <LeadNumbers leadId={lead.id} callDisabled={!canDial} onCall={(n) => { onDialed(n.id); void dialTo(sp, !!me?.maskNumbers, { leadId: lead.id, numberId: n.id }, n.phone); }} />}
      {c.state === 'idle' && sp.reg !== 'registered' && <p className="hint">{t('Your phone is not connected. Open the Softphone screen to see why.')}</p>}
    </Card>
  );
}

function WrapUp({ current, inCall, onSaved, onChanged, onError }: { current: NextLead; inCall: boolean; onSaved: (msg: string, next: boolean, code?: string) => void; onChanged: () => void; onError: (m: string) => void }) {
  const [code, setCode] = useState('');
  const [remarks, setRemarks] = useState('');
  const [when, setWhen] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const chosen = current.dispositions.find((d) => d.id === code);

  async function save(next: boolean) {
    if (!chosen) return onError('Choose how the call went');
    setBusy(true);
    try {
      await api.post(`/leads/${current.lead.id}/disposition`, { dispositionId: chosen.id, ...(remarks.trim() ? { remarks: remarks.trim() } : {}), ...(when ? { nextFollowUpAt: new Date(when).toISOString() } : {}) });
      await api.post('/agent/state', { state: 'available' }).catch(() => undefined);
      onSaved(`Saved: ${chosen.name}.`, next, chosen.code);
    } catch (e) { onError(errText(e, 'Could not save')); } finally { setBusy(false); }
  }
  async function addNote() {
    if (!note.trim()) return;
    try { await api.post(`/leads/${current.lead.id}/notes`, { text: note.trim() }); setNote(''); onChanged(); } catch (e) { onError(errText(e, 'Could not save the note')); }
  }

  return (
    <Card title={t('After the call')}>
      <SelectField label={t('How did it go?')} value={code} onChange={(e) => setCode(e.target.value)} options={[{ value: '', label: t('Choose…') }, ...current.dispositions.map((d) => ({ value: d.id, label: d.name }))]} />
      {chosen?.requiresCallback && <TextField label={t('Call back at *')} type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} />}
      {!chosen?.requiresCallback && <TextField label={t('Call back at (optional)')} type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} hint={t('Setting a time schedules a callback')} />}
      <TextField label={t('Remarks')} value={remarks} maxLength={1000} onChange={(e) => setRemarks(e.target.value)} />
      <div className="row">
        <Button busy={busy} disabled={inCall} onClick={() => save(false)}>{t('Save')}</Button>
        <Button busy={busy} disabled={inCall} variant="secondary" onClick={() => save(true)}>{t('Save and next lead')}</Button>
      </div>
      {inCall && <p className="hint">{t('Finish the call first.')}</p>}
      <div className="row" style={{ alignItems: 'flex-end', marginTop: 14 }}>
        <TextField label={t('Add a note')} value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
        <Button size="small" variant="secondary" onClick={addNote}>{t('Save note')}</Button>
      </div>
    </Card>
  );
}

function History({ lead }: { lead: NextLead['lead'] }) {
  return (
    <Card title={t('History with this customer')}>
      {lead.history.length === 0 ? <p className="hint">{t('Nothing yet.')}</p> : (
        <ul className="hint" style={{ margin: 0, paddingLeft: 18 }}>
          {[...lead.history].reverse().slice(0, 30).map((h) => <li key={h.id}><strong>{new Date(h.createdAt).toLocaleString()}</strong> · {h.userName ?? t('System')} · {h.summary}</li>)}
        </ul>
      )}
    </Card>
  );
}

/** An incoming call: who the customer is. And the calls that rang and were missed, with a button to call them back. */
function Inbound({ sp }: { sp: ReturnType<typeof useSharedSoftphone> }) {
  const { me } = useAuth();
  const shown = useShownNumber();
  const [caller, setCaller] = useState<CallerLookup | null>(null);
  const [missed, setMissed] = useState<MissedCall[]>([]);
  const incoming = sp.call.direction === 'in' && sp.call.state !== 'idle' ? sp.call.number : '';
  useEffect(() => {
    if (!incoming) { setCaller(null); return; }
    api.get<CallerLookup>(`/agent/caller?phone=${encodeURIComponent(incoming)}`).then(setCaller).catch(() => setCaller(null));
  }, [incoming]);
  const loadMissed = useCallback(() => api.get<MissedCall[]>('/agent/missed-calls').then(setMissed).catch(() => undefined), []);
  useEffect(() => { loadMissed(); }, [loadMissed, sp.call.state]);
  return (
    <>
      {incoming && (
        <Alert tone="success">{t('Incoming call from')}{' '}<strong>{shown(incoming)}</strong>{caller?.found ? <> — {caller.name} ({statusLabel(caller.status ?? 'new')}{caller.campaignName ? `, ${caller.campaignName}` : ''})</> : t(' — not in your leads')}
        </Alert>
      )}
      {missed.length > 0 && (
        <Card title={t('Missed calls ({length})', { length: missed.length })}>
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            {missed.slice(0, 5).map((m) => (
              <li key={m.id}>
                <strong>{m.leadName ?? m.from}</strong> {m.leadName ? `(${m.from})` : ''} <span className="hint">{new Date(m.at).toLocaleString()}</span>{' '}
                <Button size="small" variant="secondary" disabled={sp.call.state !== 'idle' || sp.reg !== 'registered'} onClick={() => void dialTo(sp, !!me?.maskNumbers, { callId: m.id }, m.from)}>{t('Call back')}</Button>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}
