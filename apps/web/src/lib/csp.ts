/**
 * Content-Security-Policy stricte à nonce (docs/07 §en-têtes) : seuls les scripts portant le
 * nonce de la requête (ceux de Next.js) s'exécutent, et ceux qu'ils chargent ('strict-dynamic').
 * Aucun script inline arbitraire : une injection HTML ne peut pas exécuter de code.
 *
 * 'unsafe-eval' uniquement en développement (rechargement à chaud de React).
 * Les styles restent autorisés inline (attributs style des composants Radix) : une injection
 * de style ne permet pas d'exécuter de code.
 */
export function buildCsp(nonce: string, isDev: boolean): string {
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isDev ? " 'unsafe-eval'" : ''}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    `connect-src 'self'${isDev ? ' ws: wss:' : ''}`,
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
  ].join('; ');
}

/** Nonce aléatoire de 128 bits, encodé en base64 (une valeur par requête) */
export function newNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes));
}
