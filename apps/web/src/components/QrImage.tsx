import { useMemo } from 'react';
import { makeQr } from '../lib/qr';

/** A QR code drawn as one picture, always dark on white so a phone camera can read it whatever the theme. */
export function QrImage({ text, label }: { text: string; label: string }) {
  const qr = useMemo(() => { try { return makeQr(text); } catch { return null; } }, [text]);
  if (!qr) return null;
  const quiet = 4;
  const side = qr.size + quiet * 2;
  let d = '';
  qr.modules.forEach((row, y) => { let x = 0; while (x < qr.size) { if (!row[x]) { x++; continue; } let n = 0; while (x + n < qr.size && row[x + n]) n++; d += `M${x + quiet} ${y + quiet}h${n}v1h-${n}z`; x += n; } });
  return (
    <svg role="img" aria-label={label} viewBox={`0 0 ${side} ${side}`} width={180} height={180} shapeRendering="crispEdges" style={{ background: '#fff', borderRadius: 8 }}>
      <rect width={side} height={side} fill="#fff" />
      <path d={d} fill="#000" />
    </svg>
  );
}
