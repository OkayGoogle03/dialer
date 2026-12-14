import { DeepgramProvider } from './provider';

describe('DeepgramProvider stream address', () => {
  const p = new DeepgramProvider('secret-key', 'https://api.in.deepgram.com');

  it('uses the Hindi model for Hindi with English, so no other script can appear, and opts out of training', () => {
    const { url, protocols } = p.stream('short-token', { languages: ['en', 'hi'], sampleRate: 16000 });
    const u = new URL(url);
    expect(u.protocol).toBe('wss:');
    expect(u.host).toBe('api.in.deepgram.com');
    expect(u.pathname).toBe('/v1/listen');
    expect(u.searchParams.get('model')).toBe('nova-3');
    expect(u.searchParams.get('language')).toBe('hi');
    expect(u.searchParams.getAll('language_hint')).toEqual([]);
    expect(u.searchParams.get('endpointing')).toBe('300');
    expect(u.searchParams.get('encoding')).toBe('linear16');
    expect(u.searchParams.get('sample_rate')).toBe('16000');
    expect(u.searchParams.get('interim_results')).toBe('true');
    expect(u.searchParams.get('mip_opt_out')).toBe('true');
    expect(protocols).toEqual(['bearer', 'short-token']);
  });

  it('falls back to the multilingual mode with hints only when Marathi is mixed with others', () => {
    const u = new URL(p.stream('t', { languages: ['en', 'hi', 'mr'], sampleRate: 16000 }).url);
    expect(u.searchParams.get('language')).toBe('multi');
    expect(u.searchParams.getAll('language_hint')).toEqual(['en', 'hi', 'mr']);
    expect(u.searchParams.get('endpointing')).toBe('100');
  });

  it('names the language when there is only one', () => {
    expect(new URL(p.stream('t', { languages: ['en'], sampleRate: 8000 }).url).searchParams.get('language')).toBe('en-IN');
    const mr = new URL(p.stream('t', { languages: ['mr'], sampleRate: 8000 }).url);
    expect(mr.searchParams.get('language')).toBe('mr');
    expect(mr.searchParams.getAll('language_hint')).toEqual([]);
  });

  it('tells the Hindi and English models the banking words to expect, and leaves the others alone', () => {
    const terms = (languages: string[]) => new URL(p.stream('t', { languages, sampleRate: 16000 }).url).searchParams.getAll('keyterm');
    expect(terms(['en', 'hi'])).toEqual(expect.arrayContaining(['KYC status', 'UPI', 'PAN card']));
    expect(terms(['en'])).toEqual(terms(['en', 'hi']));
    expect(terms(['mr'])).toEqual([]);
    expect(terms(['en', 'hi', 'mr'])).toEqual([]);
  });

  it('never puts the account key in the address or the sub-protocols', () => {
    const s = p.stream('short-token', { languages: ['en', 'hi'], sampleRate: 16000 });
    expect(JSON.stringify(s)).not.toContain('secret-key');
  });
});
