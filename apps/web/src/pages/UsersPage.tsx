import { FormEvent, useCallback, useEffect, useState } from 'react';
import { t } from '../i18n';
import { serverText } from '../i18n/serverText';
import { Button, confirmDialog, PasswordInput, SelectField, PAGE_SIZES, Pager } from '@dialer/ui';
import { api, ApiError, Page, RoleView, UserView } from '../api/client';
import { useAuth } from '../auth/AuthContext';

export function UsersPage() {
  const { can, me } = useAuth();
  const [page, setPage] = useState<Page<UserView> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  // built-in and own roles, with the names given to them on the Roles screen
  const [roles, setRoles] = useState<RoleView[]>([]);
  const [at, setAt] = useState(1);
  const [size, setSize] = useState(PAGE_SIZES[0]);
  const [rolesOf, setRolesOf] = useState<UserView | null>(null);
  const [passwordOf, setPasswordOf] = useState<UserView | null>(null);
  useEffect(() => { api.get<RoleView[]>('/roles').then(setRoles).catch(() => undefined); }, []);
  const roleName = (key: string) => roles.find((r) => r.key === key)?.name ?? key;

  const load = useCallback(async () => {
    setError(null);
    try {
      setPage(await api.get<Page<UserView>>(`/users?limit=${size}&offset=${(at - 1) * size}${search ? `&search=${encodeURIComponent(search)}` : ''}`));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t('Failed to load users'));
    }
  }, [search, at, size]);

  useEffect(() => { const t = setTimeout(load, 250); return () => clearTimeout(t); }, [load]);

  async function toggleStatus(u: UserView) {
    try {
      await api.patch(`/users/${u.id}`, { status: u.status === 'active' ? 'disabled' : 'active' });
      await load();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t('Update failed'));
    }
  }

  async function resetTwoStep(u: UserView) {
    if (!(await confirmDialog({ title: t('Remove two-step login?'), message: t('{displayName} will sign in with the password alone until they set it up again. Use this when their phone is lost.', { displayName: u.displayName }), confirmLabel: t('Remove'), danger: true }))) return;
    try { await api.delete(`/users/${u.id}/two-step`); window.alert(`Two-step login removed for ${u.displayName}.`); } catch (e) { window.alert(e instanceof ApiError ? e.message : 'Could not remove it'); }
  }

  async function signOutEverywhere(u: UserView) {
    if (!(await confirmDialog({ title: t('Sign out everywhere?'), message: t('{displayName} is signed out on every device within 15 minutes and signs in again with their password. Use this for a lost or shared laptop or phone.', { displayName: u.displayName }), confirmLabel: t('Sign out'), danger: true }))) return;
    try { const r = await api.post<{ ended: number }>(`/users/${u.id}/sign-out`); window.alert(`${u.displayName}: ${r.ended} device${r.ended === 1 ? '' : 's'} signed out.`); } catch (e) { window.alert(e instanceof ApiError ? e.message : 'Could not sign them out'); }
  }

  async function removeUser(u: UserView) {
    if (!(await confirmDialog({ title: t('Delete user?'), message: t('{email} can no longer sign in and their SIP accounts are removed. Call history is kept.', { email: u.email }), confirmLabel: t('Delete'), danger: true }))) return;
    try { await api.delete(`/users/${u.id}`); await load(); } catch (e) { setError(e instanceof ApiError ? e.message : t('Delete failed')); }
  }

  return (
    <>
      <div className="topbar">
        <h1>{t('Users')}</h1>
        {can('users:manage') && <button className="btn" onClick={() => setShowCreate((s) => !s)}>{showCreate ? t('Cancel') : t('Add user')}</button>}
      </div>
      {showCreate && <CreateUserForm roles={roles} onCreated={() => { setShowCreate(false); load(); }} />}
      {passwordOf && <SetPasswordForm key={passwordOf.id} user={passwordOf} onClose={() => setPasswordOf(null)} />}
      {rolesOf && <UserRolesForm key={rolesOf.id} user={rolesOf} roles={roles} onClose={() => setRolesOf(null)} onSaved={() => { setRolesOf(null); load(); }} />}
      <div className="field" style={{ maxWidth: 320 }}>
        <label htmlFor="search">{t('Search')}</label>
        <input id="search" value={search} onChange={(e) => { setSearch(e.target.value); setAt(1); }} placeholder={t('Name or email')} />
      </div>
      {error && <div className="error" role="alert">{error}</div>}
      {!page ? <div className="empty">{t('Loading…')}</div> : page.total === 0 ? <div className="empty">{t('No users found.')}</div> : (
        <><div className={page.total > PAGE_SIZES[0] ? 'table-wrap tall' : 'table-wrap'}><table>
          <thead><tr><th>{t('Name')}</th><th>{t('Email')}</th><th>{t('Roles')}</th><th>{t('Status')}</th><th>{t('Last login')}</th>{can('users:manage') && <th />}</tr></thead>
          <tbody>
            {page.items.map((u) => (
              <tr key={u.id}>
                <td>{u.displayName}</td>
                <td>{u.email}</td>
                <td>{u.roles.map((r) => <span key={r} className="badge" title={r}>{serverText(roleName(r))}</span>)}</td>
                <td><span className={`badge ${u.status === 'active' ? 'ok' : 'off'}`}>{u.status === 'active' ? t('Active') : u.status === 'disabled' ? t('Disabled') : u.status}</span></td>
                <td>{u.lastLoginAt ? new Date(u.lastLoginAt).toLocaleString() : '—'}</td>
                {can('users:manage') && (
                  <td><div className="row row-actions">{u.id !== me?.user.id && <button className="btn secondary" onClick={() => { setRolesOf(u); window.scrollTo({ top: 0 }); }}>{t('Edit role')}</button>} {u.id !== me?.user.id && <button className="btn secondary" onClick={() => { setPasswordOf(u); window.scrollTo({ top: 0 }); }}>{t('Set password')}</button>} {u.id !== me?.user.id && <button className="btn secondary" onClick={() => void signOutEverywhere(u)}>{t('Sign out everywhere')}</button>} {u.id !== me?.user.id && <button className="btn secondary" onClick={() => toggleStatus(u)}>{u.status === 'active' ? t('Disable') : t('Enable')}</button>} {u.id !== me?.user.id && <button className="btn secondary" onClick={() => resetTwoStep(u)}>{t('Reset two-step')}</button>} {u.id !== me?.user.id && <button className="btn secondary" onClick={() => removeUser(u)}>{t('Delete')}</button>}</div></td>
                )}
              </tr>
            ))}
          </tbody>
        </table></div>
        <Pager page={at} pageSize={size} total={page.total} onPage={setAt} onPageSize={setSize} /></>
      )}
    </>
  );
}

/** An administrator gives a person a new password. Their sessions end; they sign in with the new one. */
function SetPasswordForm({ user, onClose }: { user: UserView; onClose: () => void }) {
  const min = useAuth().me?.password?.minLength ?? 12;
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (password !== again) { setError(t('The two passwords are not the same')); return; }
    setBusy(true); setError(null);
    try { await api.post(`/users/${user.id}/password`, { password }); setDone(true); } catch (e) { setError(e instanceof ApiError ? e.message : t('Could not set it')); } finally { setBusy(false); }
  }
  return (
    <form className="card form-grid" style={{ marginBottom: 24 }} onSubmit={submit}>
      <h2>{t('New password for {displayName}', { displayName: user.displayName })}</h2>
      {done ? (
        <>
          <div className="success" role="status">{t('Done. {displayName} is signed out everywhere and signs in with the new password. Give it to them in person or by phone, not by email or chat.', { displayName: user.displayName })}</div>
          <Button type="button" variant="secondary" onClick={onClose}>{t('Close')}</Button>
        </>
      ) : (
        <>
          {error && <div className="error" role="alert">{error}</div>}
          <div className="field"><label htmlFor="sp-pw">{t('New password')}</label><PasswordInput id="sp-pw" autoComplete="new-password" required minLength={min} value={password} onChange={(e) => setPassword(e.target.value)} /><span className="hint">{t('At least {min} characters, including a letter and a digit.', { min })}</span></div>
          <div className="field"><label htmlFor="sp-pw2">{t('Type it again')}</label><PasswordInput id="sp-pw2" autoComplete="new-password" required minLength={min} value={again} onChange={(e) => setAgain(e.target.value)} /></div>
          <div className="row" style={{ gap: 8 }}>
            <Button busy={busy} disabled={busy || password.length < min || !again}>{t('Set password')}</Button>
            <Button type="button" variant="secondary" onClick={onClose}>{t('Cancel')}</Button>
          </div>
        </>
      )}
    </form>
  );
}

function UserRolesForm({ user, roles, onClose, onSaved }: { user: UserView; roles: RoleView[]; onClose: () => void; onSaved: () => void }) {
  const [chosen, setChosen] = useState<Set<string>>(new Set(user.roles));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const toggle = (key: string) => setChosen((s) => {
    const n = new Set(s);
    if (n.has(key)) n.delete(key); else n.add(key);
    return n;
  });

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.patch(`/users/${user.id}`, { roles: [...chosen] });
      onSaved();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('Could not change the role'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card" style={{ marginBottom: 24 }} onSubmit={submit}>
      <h2>{t('Roles of {displayName}', { displayName: user.displayName })}</h2>
      {error && <div className="error" role="alert">{error}</div>}
      <div className="checks">
        {roles.map((r) => (
          <label key={r.key} title={r.description ?? r.key}>
            <input type="checkbox" checked={chosen.has(r.key)} onChange={() => toggle(r.key)} /> {r.name}
          </label>
        ))}
      </div>
      <p className="hint">{t('A change takes effect within 15 minutes, or as soon as this user signs in again.')}</p>
      <div className="row">
        <button className="btn" disabled={busy || !chosen.size}>{busy ? t('Saving…') : t('Save roles')}</button>
        <button type="button" className="btn secondary" onClick={onClose}>{t('Cancel')}</button>
      </div>
    </form>
  );
}

function CreateUserForm({ roles, onCreated }: { roles: RoleView[]; onCreated: () => void }) {
  const min = useAuth().me?.password?.minLength ?? 12;
  const [form, setForm] = useState({ email: '', displayName: '', password: '', role: 'agent' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.post('/users', { email: form.email, displayName: form.displayName, password: form.password, roles: [form.role] });
      onCreated();
    } catch (err) {
      setError(err instanceof ApiError ? [err.message, ...((err.details as string[]) ?? [])].join(' — ') : t('Create failed'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card form-grid" style={{ marginBottom: 24 }} onSubmit={submit}>
      <h2>{t('New user')}</h2>
      {error && <div className="error" role="alert">{error}</div>}
      <div className="field"><label htmlFor="nu-name">{t('Display name')}</label><input id="nu-name" required value={form.displayName} onChange={(e) => setForm({ ...form, displayName: e.target.value })} /></div>
      <div className="field"><label htmlFor="nu-email">{t('Email')}</label><input id="nu-email" type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></div>
      <div className="field">
        <label htmlFor="nu-pw">{t('Initial password')}</label>
        <PasswordInput id="nu-pw" autoComplete="new-password" required minLength={min} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
        <span className="hint">{t('At least {min} characters, including a letter and a digit.', { min })}</span>
      </div>
      <SelectField label={t('Role')} value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })} options={roles.map((r) => ({ value: r.key, label: serverText(r.name) }))} />
      <button className="btn" disabled={busy}>{busy ? t('Creating…') : t('Create user')}</button>
    </form>
  );
}
