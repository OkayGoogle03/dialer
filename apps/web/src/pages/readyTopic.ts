/** One ready-made reply said three ways: English, Hindi (Devanagari only) and Hinglish (Latin letters only). */
export type Lines = [en: string, hi: string, hinglish: string];
export interface ReadyTopic { topic: string; words: string[]; replies: string[] }

/** A topic from its lines; `after` are those for once the agent has checked. */
export const readyTopic = (topic: string, words: string[], now: Lines[], after: Lines[] = []): ReadyTopic =>
  ({ topic, words, replies: [...now.flat(), ...after.flat().map((r) => `> ${r}`)] });
