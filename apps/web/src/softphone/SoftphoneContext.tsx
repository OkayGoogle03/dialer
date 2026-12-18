import { createContext, ReactNode, useContext } from 'react';
import { CallPopup } from './CallPopup';
import { AlertPrompt } from './AlertPrompt';
import { useSoftphone } from './useSoftphone';
import { Transcription, useTranscription } from '../transcription/useTranscription';

export type Softphone = ReturnType<typeof useSoftphone>;

const Ctx = createContext<Softphone | null>(null);
const TranscriptCtx = createContext<Transcription | null>(null);

/** Its own provider, so the words arriving several times a second redraw only the transcript, not the whole app. */
function TranscriptProvider({ sp, children }: { sp: Softphone; children: ReactNode }) {
  return <TranscriptCtx.Provider value={useTranscription(sp)}>{children}</TranscriptCtx.Provider>;
}

/** One softphone for the whole signed-in app: it stays registered on every screen, so calls arrive (and carry on) wherever the user is. */
export function SoftphoneProvider({ children }: { children: ReactNode }) {
  const sp = useSoftphone();
  return (
    <Ctx.Provider value={sp}>
      <TranscriptProvider sp={sp}>{children}</TranscriptProvider>
      <AlertPrompt sp={sp} />
      <audio ref={sp.audio} autoPlay />
      <CallPopup sp={sp} />
    </Ctx.Provider>
  );
}

export function useSharedSoftphone(): Softphone {
  const sp = useContext(Ctx);
  if (!sp) throw new Error('useSharedSoftphone needs SoftphoneProvider');
  return sp;
}

/** The softphone if this screen has one (people who can make calls), else null. */
export function useOptionalSoftphone(): Softphone | null {
  return useContext(Ctx);
}

export function useTranscript(): Transcription {
  const t = useContext(TranscriptCtx);
  if (!t) throw new Error('useTranscript needs SoftphoneProvider');
  return t;
}
