export function readStored(key: string): string | null {
  // La simple lecture de `window.localStorage` LÈVE une exception quand le navigateur refuse le
  // stockage (navigation privée, confidentialité stricte, ex. Samsung Internet) : non rattrapée,
  // elle effaçait toute la page. Ces valeurs ne sont que des commodités : on s'en passe.
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writeStored(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Stockage refusé ou plein : sans effet
  }
}
