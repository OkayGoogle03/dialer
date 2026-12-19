import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { Preferences } from '@dialer/shared-types';
import { api } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { rememberLanguage } from '../i18n';

const STANDARD: Preferences = { dashboard: null, language: 'en' };
const LANG_KEY = 'dialer.language';

interface PreferencesState {
  prefs: Preferences;
  /** Keeps a change on the server (so it follows the person to another device) and shows it at once. */
  save: (change: { dashboard?: Preferences['dashboard']; language?: Preferences['language'] }) => Promise<void>;
}

const Ctx = createContext<PreferencesState | null>(null);

/** Each person's own choices: which dashboard cards they see, and their language. The language is also remembered on this device so the sign-in page can use it. */
export function PreferencesProvider({ children }: { children: ReactNode }) {
  const { me } = useAuth();
  const [prefs, setPrefs] = useState<Preferences>(() => ({ ...STANDARD, language: localStorage.getItem(LANG_KEY) === 'hi' ? 'hi' : 'en' }));

  useEffect(() => {
    if (!me || me.isPlatformAdmin) return;
    api.get<Preferences>('/preferences').then((p) => { setPrefs(p); rememberLanguage(p.language); /* another device chose a different language: draw the screens again in it */ }).catch(() => undefined);
  }, [me?.user.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = useCallback(async (change: Parameters<PreferencesState['save']>[0]) => {
    const body: Record<string, unknown> = { ...change };
    const next = await api.put<Preferences>('/preferences', body);
    setPrefs(next);
    localStorage.setItem(LANG_KEY, next.language);
  }, []);

  const value = useMemo(() => ({ prefs, save }), [prefs, save]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function usePreferences(): PreferencesState {
  const c = useContext(Ctx);
  if (!c) throw new Error('usePreferences outside PreferencesProvider');
  return c;
}
