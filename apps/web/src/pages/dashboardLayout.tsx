import { Alert, Button, Card } from '@dialer/ui';
import { useState } from 'react';
import { t } from '../i18n';

export interface DashCard { id: string; title: string; show: boolean; /** Stays where it is: it can be hidden but not moved. */ fixed?: boolean }
export interface Layout { order: string[]; visible: string[] }
type Saved = { hidden: string[]; order: string[] } | null;

/**
 * The cards a person is allowed to see, in the order they chose, minus the ones they hid. Cards the person chose nothing about
 * keep their usual place after the ones they ordered, and a saved name that is no longer a card (or not allowed) is ignored.
 */
export function applyDashboard(available: DashCard[], saved: Saved): Layout {
  const ids = available.map((c) => c.id);
  const ordered = (saved?.order ?? []).filter((id) => ids.includes(id));
  const order = [...ordered, ...ids.filter((id) => !ordered.includes(id))];
  const hidden = new Set(saved?.hidden ?? []);
  return { order, visible: order.filter((id) => !hidden.has(id)) };
}

/** The saved form of a layout: the hidden ones and the order. */
export function toSaved(layout: Layout): { hidden: string[]; order: string[] } {
  return { hidden: layout.order.filter((id) => !layout.visible.includes(id)), order: layout.order };
}

export function move(layout: Layout, id: string, by: -1 | 1, fixed: string[] = []): Layout {
  const movable = layout.order.filter((x) => !fixed.includes(x));
  const i = movable.indexOf(id);
  const j = i + by;
  if (i < 0 || j < 0 || j >= movable.length) return layout;
  [movable[i], movable[j]] = [movable[j], movable[i]];
  let k = 0;
  return { ...layout, order: layout.order.map((x) => (fixed.includes(x) ? x : movable[k++])) };
}

/** Panel on the dashboard: tick the cards to show, move them up or down, or go back to the standard layout. */
export function DashboardChooser({ cards, layout, onSave }: { cards: DashCard[]; layout: Layout; onSave: (d: { hidden: string[]; order: string[] } | null) => Promise<void> }) {
  const [error, setError] = useState<string | null>(null);
  const fixed = cards.filter((c) => c.fixed).map((c) => c.id);
  const title = (id: string) => cards.find((c) => c.id === id)?.title ?? id;
  async function apply(next: Layout | null) {
    setError(null);
    try { await onSave(next ? toSaved(next) : null); } catch { setError(t('Could not keep your choice. Try again.')); }
  }
  const toggle = (id: string) => apply({ ...layout, visible: layout.visible.includes(id) ? layout.visible.filter((x) => x !== id) : layout.order.filter((x) => x === id || layout.visible.includes(x)) });
  return (
    <Card title={t('Customise your dashboard')}>
      <p className="hint">{t('Choose the cards you want and the order. This is only for you, on every device.')}</p>
      {error && <Alert>{error}</Alert>}
      <ul className="mon-list">
        {layout.order.map((id) => (
          <li key={id}>
            <label className="choice"><input type="checkbox" checked={layout.visible.includes(id)} onChange={() => void toggle(id)} /> {title(id)}</label>{' '}
            {!fixed.includes(id) && <>
              <Button size="small" variant="secondary" onClick={() => void apply(move(layout, id, -1, fixed))}>{t('Up')}</Button>{' '}
              <Button size="small" variant="secondary" onClick={() => void apply(move(layout, id, 1, fixed))}>{t('Down')}</Button>
            </>}
          </li>
        ))}
      </ul>
      <Button size="small" variant="secondary" onClick={() => void apply(null)}>{t('Back to the standard layout')}</Button>
    </Card>
  );
}
