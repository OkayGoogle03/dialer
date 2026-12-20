// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { cleanPage } from './cleanPage';

describe('cleaning a shared page before an agent sees it', () => {
  it('drops everything that runs, leaves or sends, and keeps what is read', () => {
    const out = cleanPage(`<html><head><meta http-equiv="refresh" content="0;url=https://x.test"><base href="https://x.test"><style>p{color:red}</style></head>
      <body onload="steal()"><p onclick="x()">Your plan</p><a href="javascript:x()">more</a><img src="https://x.test/a.png" onerror="x()">
      <script>alert(1)</script><iframe src="https://x.test"></iframe><form action="https://x.test"><button formaction="https://x.test">Go</button></form></body></html>`);
    expect(out).toContain('Your plan');
    expect(out).toContain('color:red');
    expect(out).toContain('https://x.test/a.png');
    expect(out).not.toMatch(/<script|<iframe|<meta|<base|onload|onclick|onerror|javascript:|formaction|action=|href=/i);
  });
});
