/** Speech to text sits behind this interface, so another provider can replace Deepgram without touching the rules around it. */
export interface StreamOptions {
  /** the company's languages: 'en', 'hi', 'mr' */
  languages: string[];
  /** samples per second of the 16-bit mono PCM the browser will send */
  sampleRate: number;
}

export interface SpeechToTextProvider {
  readonly name: string;
  /** A short-lived token the browser may hold. The account's own key never leaves the server. */
  grant(ttlSeconds: number): Promise<{ token: string; expiresIn: number }>;
  /** Where the browser streams one speaker's audio, and the WebSocket sub-protocols that carry the token. */
  stream(token: string, opts: StreamOptions): { url: string; protocols: string[] };
}

export class SpeechToTextError extends Error {}

const GRANT_TIMEOUT_MS = 8000;

/** Banking words the model is told to expect. Without them "KYC" or "PAN" is often written as something that sounds like it. */
const BANK_TERMS = ['KYC', 'KYC status', 'Aadhaar', 'PAN card', 'OTP', 'ATM PIN', 'CVV', 'UPI', 'ATM', 'net banking', 'mobile banking', 'account balance', 'statement', 'passbook',
  'EMI', 'loan', 'credit card', 'debit card', 'cheque book', 'IFSC code', 'nominee', 'refund', 'transaction', 'fixed deposit', 'verification'];

export class DeepgramProvider implements SpeechToTextProvider {
  readonly name = 'deepgram';

  /** `apiUrl` is https://api.deepgram.com (or a regional host). The stream uses the same host over wss. */
  constructor(private readonly apiKey: string, private readonly apiUrl: string) {}

  async grant(ttlSeconds: number) {
    let res: Response;
    try {
      res = await fetch(`${this.apiUrl}/v1/auth/grant`, {
        method: 'POST', headers: { Authorization: `Token ${this.apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ ttl_seconds: ttlSeconds }), signal: AbortSignal.timeout(GRANT_TIMEOUT_MS), redirect: 'error',
      });
    } catch {
      throw new SpeechToTextError('The speech-to-text service could not be reached');
    }
    // the body of a refusal is not passed on or logged: it can name the account
    if (!res.ok) throw new SpeechToTextError(`The speech-to-text service refused the request (HTTP ${res.status})`);
    const body = (await res.json().catch(() => null)) as { access_token?: unknown; expires_in?: unknown } | null;
    if (!body || typeof body.access_token !== 'string' || !body.access_token) throw new SpeechToTextError('The speech-to-text service sent no token');
    return { token: body.access_token, expiresIn: Number(body.expires_in ?? ttlSeconds) };
  }

  stream(token: string, opts: StreamOptions) {
    const p = new URLSearchParams({
      model: 'nova-3', encoding: 'linear16', sample_rate: String(opts.sampleRate), channels: '1',
      interim_results: 'true', punctuate: 'true', smart_format: 'true',
      mip_opt_out: 'true', // the audio and text are not used to train the provider's models
    });
    const hints = () => { for (const term of BANK_TERMS) p.append('keyterm', term); };
    // The multilingual mode only takes hints: it can answer in any language it knows (Urdu or Telugu script for a few words of Hindi).
    // So a fixed language is used where one covers what the company speaks: the Hindi model also takes down the English mixed into it.
    const spoken = new Set(opts.languages);
    const fixed = spoken.size === 1 ? (spoken.has('en') ? 'en-IN' : opts.languages[0]) : spoken.has('hi') && [...spoken].every((l) => l === 'en' || l === 'hi') ? 'hi' : null;
    if (fixed) {
      p.set('language', fixed);
      p.set('endpointing', '300'); // a line ends after a real pause, not between two words
      if (fixed === 'hi' || fixed === 'en-IN') hints();
    } else {
      p.set('language', 'multi');
      p.set('endpointing', '100'); // what the provider advises for switching languages
      for (const l of opts.languages) p.append('language_hint', l);
    }
    return { url: `${this.apiUrl.replace(/^http/, 'ws')}/v1/listen?${p.toString()}`, protocols: ['bearer', token] };
  }
}
