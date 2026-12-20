import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button, Card } from '@dialer/ui';
import { api, saveBlob } from '../api/client';
import { language, t } from '../i18n';

interface Guide { lang: 'en' | 'hi'; format: 'pptx' | 'png'; parts: number }

const NAMES = { en: 'English', hi: 'हिन्दी' } as const;
const PPTX = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
const part = async (g: Guide, n: number) => (await api.download('GET', `/help/guides/${g.lang}/${g.format}/${n}`)).blob;
// a data: address, because the page's content rules do not allow blob: pictures
const asDataUrl = (b: Blob) => new Promise<string>((done, fail) => {
  const r = new FileReader();
  r.onload = () => done(String(r.result));
  r.onerror = () => fail(r.error);
  r.readAsDataURL(new Blob([b], { type: 'image/png' }));
});

/** The user guide kept in the database: read it slide by slide here, or download the PowerPoint file. */
export function HelpGuide() {
  const [guides, setGuides] = useState<Guide[]>([]);
  const [reading, setReading] = useState<Guide | null>(null);
  const [slide, setSlide] = useState(1);
  const [image, setImage] = useState('');
  const [busy, setBusy] = useState('');
  const [zoom, setZoom] = useState(false);
  const [error, setError] = useState('');
  const [full, setFull] = useState(false);
  const screen = useRef<HTMLDivElement>(null);

  useEffect(() => { api.get<Guide[]>('/help/guides').then((g) => setGuides(Array.isArray(g) ? g : [])).catch(() => setGuides([])); }, []);
  useEffect(() => {
    if (!reading) return;
    let current = true;
    setError('');
    part(reading, slide).then(asDataUrl).then((u) => { if (current) setImage(u); }).catch(() => { if (current) setError(t('The guide could not be loaded. Try again.')); });
    return () => { current = false; };
  }, [reading, slide]);

  const go = useCallback((by: number) => { if (reading) setSlide((n) => Math.min(reading.parts, Math.max(1, n + by))); }, [reading]);

  // full screen covers the page on every device; where the browser can also hide its own bars, it does
  useEffect(() => {
    if (!full) return;
    void screen.current?.requestFullscreen?.().catch(() => undefined);
    const left = () => { if (!document.fullscreenElement) setFull(false); };
    document.addEventListener('fullscreenchange', left);
    return () => {
      document.removeEventListener('fullscreenchange', left);
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    };
  }, [full]);

  useEffect(() => {
    if (!reading) return;
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement | null)?.tagName === 'INPUT') return;
      if (e.key === 'ArrowRight' || e.key === 'PageDown') go(1);
      else if (e.key === 'ArrowLeft' || e.key === 'PageUp') go(-1);
      else if (e.key === 'Escape') setFull(false);
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [reading, go]);

  const controls = reading && (
    <div style={{ display: 'flex', gap: 12, alignItems: 'center', justifyContent: 'center', flexWrap: 'wrap' }}>
      <Button disabled={slide <= 1} onClick={() => go(-1)}>{t('Previous')}</Button>
      <span>{slide} / {reading.parts}</span>
      <Button disabled={slide >= reading.parts} onClick={() => go(1)}>{t('Next')}</Button>
      <Button onClick={() => setZoom(!zoom)}>{zoom ? t('Zoom out') : t('Zoom in')}</Button>
      <Button onClick={() => setFull(!full)}>{full ? t('Exit full screen') : t('Full screen')}</Button>
    </div>
  );
  // a tap makes the slide larger; then it is moved by scrolling inside the frame
  const picture = image ? (
    <div style={full ? { flex: 1, minHeight: 0, overflow: 'auto', display: 'flex' } : { overflow: 'auto', maxHeight: '80vh' }}>
      <img src={image} alt={`${t('Slide')} ${slide}`} onClick={() => setZoom(!zoom)}
        style={{ display: 'block', margin: 'auto', maxWidth: 'none', cursor: zoom ? 'zoom-out' : 'zoom-in', flexShrink: 0,
          ...(zoom ? { width: '250%', height: 'auto' } : full ? { width: '100%', height: '100%', objectFit: 'contain' as const } : { width: '100%', height: 'auto' }) }} />
    </div>
  ) : <p className="hint">{t('Loading…')}</p>;

  async function download(g: Guide) {
    setBusy(g.lang);
    setError('');
    try {
      const parts: Blob[] = [];
      for (let n = 1; n <= g.parts; n++) parts.push(await part(g, n));
      saveBlob(new Blob(parts, { type: PPTX }), `Project-Dialer-User-Guide-${g.lang.toUpperCase()}.pptx`);
    } catch {
      setError(t('The guide could not be loaded. Try again.'));
    } finally {
      setBusy('');
    }
  }

  // the person's own language first
  const langs = [...new Set(guides.map((g) => g.lang))].sort((a) => (a === language ? -1 : 1));
  if (!langs.length) return null;
  return (
    <Card title={t('User guide')}>
      <div className="stack">
        {langs.map((lang) => {
          const read = guides.find((g) => g.lang === lang && g.format === 'png');
          const file = guides.find((g) => g.lang === lang && g.format === 'pptx');
          return (
            <div key={lang} style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
              <b style={{ minWidth: 72 }}>{NAMES[lang]}</b>
              {read && <Button onClick={() => { setSlide(1); setImage(''); setZoom(false); setFull(false); setReading(reading?.lang === lang ? null : read); }}>{reading?.lang === lang ? t('Close') : t('Read')}</Button>}
              {file && <Button disabled={busy !== ''} onClick={() => void download(file)}>{busy === lang ? t('Downloading…') : t('Download PowerPoint')}</Button>}
            </div>
          );
        })}
        {error && <p className="hint" role="alert">{error}</p>}
        {reading && !full && (
          <>
            {picture}
            {controls}
          </>
        )}
        {reading && full && createPortal(
          <div ref={screen} role="dialog" aria-label={t('User guide')}
            style={{ position: 'fixed', inset: 0, zIndex: 2000, display: 'flex', flexDirection: 'column', gap: 8, padding: 8, background: 'var(--bg, #f4efe9)' }}>
            {picture}
            {controls}
          </div>,
          document.body,
        )}
      </div>
    </Card>
  );
}
