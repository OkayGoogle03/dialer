import { FormEvent, useCallback, useEffect, useState } from 'react';
import { Alert, Badge, Button, Card, DataTable, PageHeader, TextField, confirmDialog } from '@dialer/ui';
import { createRoleSchema, fieldErrors } from '@dialer/validation';
import { api, ApiError, RoleView } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { t } from '../i18n';
import { serverText } from '../i18n/serverText';

const errText = (e: unknown, fallback: string) => (e instanceof ApiError ? [e.message, ...((e.details as string[]) ?? [])].join(' — ') : fallback);

export function RolesPage() {
  const [roles, setRoles] = useState<RoleView[] | null>(null);
  const [catalogue, setCatalogue] = useState<{ key: string; description: string }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<RoleView | 'new' | null>(null);

  const load = useCallback(async () => {
    try {
      setRoles(await api.get<RoleView[]>('/roles'));
    } catch (e) {
      setError(errText(e, 'Failed to load roles'));
    }
  }, []);

  useEffect(() => {
    load();
    api.get<{ key: string; description: string }[]>('/permissions').then(setCatalogue).catch(() => undefined);
  }, [load]);

  async function remove(r: RoleView) {
    if (!(await confirmDialog({ title: t('Delete role?'), message: t('The role "{name}" is deleted.', { name: r.name }), confirmLabel: t('Delete'), danger: true }))) return;
    try {
      await api.request('DELETE', `/roles/${r.id}`);
      await load();
    } catch (e) {
      setError(errText(e, 'Delete failed'));
    }
  }

  return (
    <>
      <PageHeader title={t('Roles')} actions={<Button onClick={() => setEditing(editing ? null : 'new')}>{editing ? t('Close') : t('New role')}</Button>} />
      {editing && <RoleForm key={editing === 'new' ? 'new' : editing.id} role={editing === 'new' ? null : editing} catalogue={catalogue} onSaved={() => { setEditing(null); load(); }} />}
      {error && <Alert>{error}</Alert>}
      <DataTable
        rows={roles}
        rowKey={(r) => r.id}
        columns={[
          { key: 'name', header: t('Role'), render: (r) => <><strong className="nowrap">{serverText(r.name)}</strong><div className="hint">{r.key}{r.isSystem ? t(' · system') : ''}</div></> },
          { key: 'perms', header: t('Permissions'), render: (r) => r.permissions.length === catalogue.length && catalogue.length ? <Badge>all</Badge> : <PermissionList permissions={r.permissions} /> },
          { key: 'users', header: t('Users'), render: (r) => r.userCount },
          {
            key: 'actions', header: '', render: (r) => r.isSystem && r.key === 'tenant_admin' ? <span className="hint">{t('Always has full access')}</span> : (
              <div className="row">
                <Button size="small" variant="secondary" onClick={() => { setEditing(r); window.scrollTo({ top: 0 }); }}>{t('Edit')}</Button>
                {!r.isSystem && <Button size="small" variant="danger" onClick={() => remove(r)}>{t('Delete')}</Button>}
              </div>
            ),
          },
        ]}
      />
    </>
  );
}

const SHOWN = 4;

/** A role can hold twenty permissions; the row shows a few and opens the rest on request. */
function PermissionList({ permissions }: { permissions: string[] }) {
  const [all, setAll] = useState(false);
  const more = permissions.length - SHOWN;
  // one hidden permission takes as much room as the button would
  const short = more > 1 && !all;
  return (
    <div className="perm-list">
      {(short ? permissions.slice(0, SHOWN) : permissions).map((p) => <Badge key={p}>{p}</Badge>)}
      {more > 1 && <button type="button" className="link-btn perm-more" aria-expanded={all} onClick={() => setAll(!all)}>{all ? t('Show less') : t('+{n} more', { n: more })}</button>}
    </div>
  );
}

function RoleForm({ role, catalogue, onSaved }: { role: RoleView | null; catalogue: { key: string; description: string }[]; onSaved: () => void }) {
  const { can } = useAuth();
  const [key, setKey] = useState(role?.key ?? '');
  const [name, setName] = useState(role?.name ?? '');
  const [perms, setPerms] = useState<Set<string>>(new Set(role?.permissions ?? []));
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const body = { key, name, permissions: [...perms] };
    const parsed = createRoleSchema.safeParse(body);
    if (!parsed.success) return setErrs(fieldErrors(parsed.error));
    setErrs({});
    setBusy(true);
    setError(null);
    try {
      if (role) await api.patch(`/roles/${role.id}`, { name, permissions: [...perms] });
      else await api.post('/roles', parsed.data);
      onSaved();
    } catch (err) {
      setError(errText(err, 'Save failed'));
    } finally {
      setBusy(false);
    }
  }

  const toggle = (p: string) => setPerms((s) => {
    const n = new Set(s);
    if (n.has(p)) n.delete(p);
    else n.add(p);
    return n;
  });

  return (
    <Card title={role ? t('Edit {name}', { name: role.name }) : t('New role')}>
      <form onSubmit={submit} noValidate>
        {error && <Alert>{error}</Alert>}
        {role?.isSystem && <p className="hint">{t('This is a built-in role. Changes apply to everyone who has it.')}</p>}
        <div className="row">
          <TextField label={t('Key')} value={key} disabled={!!role} onChange={(e) => setKey(e.target.value.toLowerCase())} error={errs.key} hint={t('e.g. quality_analyst')} />
          <TextField label={t('Name')} value={name} onChange={(e) => setName(e.target.value)} error={errs.name} />
        </div>
        <fieldset className="field" style={{ border: 0, padding: 0 }}>
          <legend style={{ fontWeight: 600, marginBottom: 8 }}>{t('Permissions')}{' '}<span className="hint">{t('(you can only grant permissions you hold)')}</span></legend>
          <div className="checks">
            {catalogue.map((p) => (
              <label key={p.key} title={p.description}>
                <input type="checkbox" checked={perms.has(p.key)} disabled={!can(p.key)} onChange={() => toggle(p.key)} /> {p.key}
              </label>
            ))}
          </div>
        </fieldset>
        {role && <p className="hint">{t('People with this role get the change within 15 minutes, or as soon as they sign in again.')}</p>}
        <Button busy={busy}>{role ? t('Save') : t('Create role')}</Button>
      </form>
    </Card>
  );
}
