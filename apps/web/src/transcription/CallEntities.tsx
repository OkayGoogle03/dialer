import { useMemo } from 'react';
import { clock } from './TalkLines';
import { ENTITY_LABEL, EntityKind, findEntities, Said } from './entities';
import { t } from '../i18n';

const ORDER: EntityKind[] = ['reference', 'phone', 'amount', 'date', 'email'];

/** Numbers, amounts, dates and addresses picked out of the words of the call, with who said them and when. Found by patterns, so it can miss some. */
export function CallEntities({ lines, names }: { lines: Said[]; names: { agent: string; customer: string } }) {
  const found = useMemo(() => findEntities(lines), [lines]);
  if (found.length === 0) return <p className="hint" style={{ margin: 0 }}>{t('Nothing like a number, amount or date was found in the words.')}</p>;
  return (
    <>
      {ORDER.map((kind) => {
        const these = found.filter((e) => e.kind === kind);
        return these.length === 0 ? null : (
          <section className="recap-part" key={kind}>
            <h4>{ENTITY_LABEL[kind]}</h4>
            <ul>{these.map((e, i) => <li key={i}><b lang="mul">{e.value}</b> <span className="hint">· {e.speaker === 'agent' ? names.agent : names.customer} · {clock(e.startMs)}</span></li>)}</ul>
          </section>
        );
      })}
      <p className="hint" style={{ margin: 0 }}>{t('Found by patterns in the text. Check the transcript before relying on one.')}</p>
    </>
  );
}
