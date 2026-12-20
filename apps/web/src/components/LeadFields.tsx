import { FormEvent, useCallback, useEffect, useState } from 'react';
import type { LeadFieldView } from '@dialer/shared-types';
import { Alert, Button, Card, SelectField, TextField } from '@dialer/ui';
import { api } from '../api/client';
import { errText } from './kit';
import { language, t } from '../i18n';

export const fieldLabel = (f: LeadFieldView) => (language === 'hi' && f.labelHi ? f.labelHi : f.label);

/** The company's own lead fields. None, when they cannot be loaded: the rest of the lead still works. */
export function useLeadFields() {
  const [fields, setFields] = useState<LeadFieldView[]>([]);
  useEffect(() => { api.get<LeadFieldView[]>('/lead-fields').then((f) => setFields(Array.isArray(f) ? f : [])).catch(() => undefined); }, []);
  return fields;
}

export function LeadFieldInput({ field, value, onChange }: { field: LeadFieldView; value: string; onChange: (v: string) => void }) {
  if (field.type === 'choice') {
    return <SelectField label={fieldLabel(field)} value={value} onChange={(e) => onChange(e.target.value)} options={[{ value: '', label: t('Choose…') }, ...field.choices.map((c) => ({ value: c, label: c }))]} />;
  }
  return <TextField label={fieldLabel(field)} type={field.type === 'date' ? 'date' : field.type === 'number' ? 'number' : 'text'} value={value} maxLength={500} onChange={(e) => onChange(e.target.value)} />;
}

const TYPES = [{ value: 'text', label: t('Text') }, { value: 'number', label: t('Number') }, { value: 'date', label: t('Date') }, { value: 'choice', label: t('List of choices') }];
const EMPTY = { label: '', labelHi: '', type: 'text', choices: '' };

/** Where an administrator adds the fields the company wants on every lead. */
export function LeadFieldsAdmin() {
  const [fields, setFields] = useState<LeadFieldView[]>([]);
  const [f, setF] = useState(EMPTY);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => api.get<LeadFieldView[]>('/lead-fields').then(setFields).catch((e) => setError(errText(e, 'Could not load the fields'))), []);
  useEffect(() => { void load(); }, [load]);

  const body = (x: { label: string; labelHi: string | null; type: string; choices: string[]; sortOrder?: number; active?: boolean }) =>
    ({ label: x.label, labelHi: x.labelHi ?? '', type: x.type, choices: x.choices, sortOrder: x.sortOrder ?? 0, active: x.active ?? true });
  async function save(work: () => Promise<unknown>) {
    setError(null);
    try { await work(); await load(); return true; } catch (e) { setError(errText(e, 'Could not save the field')); return false; }
  }
  async function add(e: FormEvent) {
    e.preventDefault();
    if (await save(() => api.post('/lead-fields', body({ ...f, choices: f.choices.split(',').map((c) => c.trim()).filter(Boolean), sortOrder: fields.length })))) setF(EMPTY);
  }

  return (
    <Card title={t('Extra lead fields')} className="stack">
      {error && <Alert>{error}</Alert>}
      {fields.length > 0 && (
        <ul className="mon-list">
          {fields.map((x) => (
            <li key={x.id}>
              <span><strong>{x.label}</strong>{x.labelHi && <span className="hint"> · {x.labelHi}</span>}<span className="hint"> · {TYPES.find((o) => o.value === x.type)?.label}{x.choices.length ? `: ${x.choices.join(', ')}` : ''}{x.active ? '' : ` · ${t('switched off')}`}</span></span>
              <Button size="small" variant="secondary" onClick={() => void save(() => api.request('PUT', `/lead-fields/${x.id}`, body({ ...x, active: !x.active })))}>{x.active ? t('Switch off') : t('Switch on')}</Button>
            </li>
          ))}
        </ul>
      )}
      <form className="inline-form" onSubmit={(e) => void add(e)}>
        <TextField label={t('Name of the field')} value={f.label} maxLength={60} onChange={(e) => setF({ ...f, label: e.target.value })} />
        <TextField label={t('Name in Hindi (optional)')} value={f.labelHi} maxLength={60} onChange={(e) => setF({ ...f, labelHi: e.target.value })} />
        <SelectField label={t('Kind')} value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })} options={TYPES} />
        {f.type === 'choice' && <TextField label={t('Choices, separated by commas')} value={f.choices} onChange={(e) => setF({ ...f, choices: e.target.value })} />}
        <Button type="submit" disabled={!f.label.trim() || (f.type === 'choice' && !f.choices.trim())}>{t('Add field')}</Button>
      </form>
    </Card>
  );
}
