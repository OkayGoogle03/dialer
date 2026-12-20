import { useEffect, useState } from 'react';
import type { WorkforceMyShift } from '@dialer/shared-types';
import { api } from '../api/client';
import { t } from '../i18n';

/** The signed-in agent's shifts for the next seven days. Shown only when some are planned. */
export function MyShifts() {
  const [shifts, setShifts] = useState<WorkforceMyShift[]>([]);
  useEffect(() => { api.get<WorkforceMyShift[]>('/workforce/mine').then((r) => setShifts(Array.isArray(r) ? r : [])).catch(() => setShifts([])); }, []);
  if (!shifts.length) return null;
  return (
    <p className="hint">
      <strong>{t('My shifts')}:</strong>{' '}
      {shifts.slice(0, 7).map((s) => `${new Date(`${s.day}T00:00:00Z`).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })} ${s.start}–${s.end}`).join(' · ')}
    </p>
  );
}
