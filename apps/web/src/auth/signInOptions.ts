import { useEffect, useState } from 'react';
import { api } from '../api/client';

export interface SignInOptions { google: boolean; microsoft: boolean; emailLink: boolean }

/** The extra ways in this installation has set up. Until it answers (or if it cannot), none are shown. */
export function useSignInOptions(): SignInOptions {
  const [options, setOptions] = useState<SignInOptions>({ google: false, microsoft: false, emailLink: false });
  useEffect(() => {
    let live = true;
    api.get<SignInOptions>('/auth/options').then((o) => { if (live && o) setOptions(/Electron\//.test(navigator.userAgent) ? { ...o, google: false, microsoft: false } : o); }).catch(() => undefined);
    return () => { live = false; };
  }, []);
  return options;
}
