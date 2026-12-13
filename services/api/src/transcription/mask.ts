/**
 * Hides card numbers, one-time codes and account numbers before a line is stored: any run of four or more digits, in any script
 * (Latin, Devanagari, ...), also when spoken in groups with spaces, hyphens, dots or commas between them.
 * It cannot hide numbers written out as words ("four two one"), or a number split across two lines.
 */
const RUN = /\p{Nd}(?:[\s.,\-–]{0,2}\p{Nd})+/gu;

export function maskSensitive(text: string): string {
  return text.replace(RUN, (run) => ((run.match(/\p{Nd}/gu)?.length ?? 0) >= 4 ? run.replace(/\p{Nd}/gu, '•') : run));
}
