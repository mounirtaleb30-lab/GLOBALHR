import type { RequestHandler } from 'express';
import helmet from 'helmet';

export const DOCS_PATH = '/api/docs';

/**
 * En-têtes de sécurité (docs/07 §6).
 * L'API ne sert que du JSON : CSP « default-src 'none' ». Seule l'interface Swagger
 * (activable hors production) reçoit une CSP permettant ses scripts et styles.
 */
export function securityHeaders(): RequestHandler {
  const common = {
    crossOriginResourcePolicy: { policy: 'same-origin' as const },
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' as const },
    strictTransportSecurity: { maxAge: 31_536_000, includeSubDomains: true },
  };

  const api = helmet({
    ...common,
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'none'"],
        frameAncestors: ["'none'"],
        baseUri: ["'none'"],
        formAction: ["'none'"],
      },
    },
  });

  const docs = helmet({
    ...common,
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", "'unsafe-inline'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:'],
        frameAncestors: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
      },
    },
  });

  return (req, res, next) =>
    req.path.startsWith(DOCS_PATH) ? docs(req, res, next) : api(req, res, next);
}
