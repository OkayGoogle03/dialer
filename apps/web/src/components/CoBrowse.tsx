import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CobrowseView } from '@dialer/shared-types';
import { Button } from '@dialer/ui';
import { api } from '../api/client';
import { cleanPage } from '../chat/cleanPage';
import { errText } from './kit';
import { t } from '../i18n';

/** The agent's side of co-browsing: ask, wait for the visitor to agree, then watch their page. Looking only. */
export function CoBrowse({ id }: { id: string }) {
  const [view, setView] = useState<CobrowseView>({ status: 'off' });
  const [page, setPage] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [wide, setWide] = useState(0);
  const have = useRef(0);
  const box = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);

  const look = useCallback(async () => {
    if (document.hidden) return;
    try {
      const v = await api.get<CobrowseView>(`/chat/sessions/${id}/cobrowse?v=${have.current}`);
      setView(v);
      if (v.page) { have.current = v.version ?? 0; setPage(v.page); }
      if (v.status !== 'on') { have.current = 0; setPage(''); }
    } catch { /* the chat's own messages say what went wrong */ }
  }, [id]);
  useEffect(() => { void look(); const timer = setInterval(look, 2000); return () => clearInterval(timer); }, [look]);
  useEffect(() => { setWide(box.current?.clientWidth ?? 0); }, [page, view.width]);

  async function act(method: 'post' | 'delete') {
    setError(null);
    try { if (method === 'post') await api.post(`/chat/sessions/${id}/cobrowse`); else await api.delete(`/chat/sessions/${id}/cobrowse`); void look(); } catch (e) { setError(errText(e, 'Could not change page sharing')); }
  }

  const follow = () => { frame.current?.contentWindow?.scrollTo(view.scrollX ?? 0, view.scrollY ?? 0); };
  useEffect(follow);
  const html = useMemo(() => (page ? cleanPage(page) : ''), [page]);
  const width = view.width || 1024, height = view.height || 700;
  const scale = wide ? Math.min(1, wide / width) : 1;

  return (
    <div className="cobrowse">
      {view.status === 'off' && <Button type="button" size="small" variant="secondary" onClick={() => void act('post')}>{t('Ask to see their page')}</Button>}
      {view.status === 'asked' && <p className="hint">{t('Waiting for the visitor to agree.')} <Button type="button" size="small" variant="secondary" onClick={() => void act('delete')}>{t('Cancel')}</Button></p>}
      {view.status === 'on' && (
        <>
          <p className="hint">{t('Seeing the visitor\'s page. You cannot click or type on it.')} {view.url} <Button type="button" size="small" variant="secondary" onClick={() => void act('delete')}>{t('Stop')}</Button></p>
          <div ref={box} className="cobrowse-box" style={{ height: html ? height * scale : undefined }}>
            {html ? <iframe ref={frame} title={t('The visitor\'s page')} sandbox="allow-same-origin" referrerPolicy="no-referrer" srcDoc={html} onLoad={follow} tabIndex={-1} style={{ width, height, transform: `scale(${scale})` }} />
              : <p className="hint">{t('Waiting for the page…')}</p>}
          </div>
        </>
      )}
      {error && <p className="hint" role="alert">{error}</p>}
    </div>
  );
}
