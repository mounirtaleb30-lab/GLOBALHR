/**
 * Texte compatible avec les polices standard PDF (jeu WinAnsi : français, anglais) ; les
 * caractères hors jeu (arabe…) sont remplacés. Partagé par les bulletins et les attestations.
 */
/** Caractères du jeu WinAnsi des polices standard ; les autres sont remplacés */
const WIN_ANSI_EXTRA = new Set('€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ');
export function pdfSafe(value: string): string {
  let out = '';
  for (const ch of value.replace(/[\u202f\u2009]/g, '\u00a0')) {
    const code = ch.codePointAt(0) ?? 0;
    out +=
      ch === '\n' ||
      (code >= 0x20 && code <= 0x7e) ||
      (code >= 0xa0 && code <= 0xff) ||
      WIN_ANSI_EXTRA.has(ch)
        ? ch
        : '?';
  }
  return out;
}
