import { PLATFORM_COOKIES, TENANT_COOKIES } from '@ghr/contracts';
import { NextRequest, NextResponse } from 'next/server';
import createMiddleware from 'next-intl/middleware';
import { routing } from './i18n/routing';
import { buildCsp, newNonce } from './lib/csp';

const intl = createMiddleware(routing);
const LOCALES = routing.locales.join('|');
const CONSOLE_PATH = new RegExp(`^/(${LOCALES})/platform(/.*)?$`);
const APP_PATH = new RegExp(`^/(${LOCALES})/app(/.*)?$`);
const IS_DEV = process.env.NODE_ENV !== 'production';

function toLogin(request: NextRequest, locale: string, loginPath: string, next: string) {
  const url = request.nextUrl.clone();
  url.pathname = `/${locale}${loginPath}`;
  url.search = '';
  url.searchParams.set('next', next);
  return NextResponse.redirect(url);
}

/**
 * 1. CSP stricte : un nonce par requête, transmis au rendu (Next.js l'applique à ses scripts
 *    en le lisant dans l'en-tête CSP de la requête) et renvoyé au navigateur.
 * 2. Console SuperAdmin ou application client sans indice de session → page de connexion
 *    de l'espace concerné (évite d'afficher un écran vide). CE N'EST PAS un contrôle de
 *    sécurité : l'API vérifie chaque requête.
 * 3. Négociation de la langue et préfixe /fr|/en|/ar (convention Next.js 16 : proxy.ts).
 */
export default function proxy(request: NextRequest) {
  const csp = buildCsp(newNonce(), IS_DEV);
  const withCsp = (response: NextResponse) => {
    response.headers.set('Content-Security-Policy', csp);
    return response;
  };

  const { pathname } = request.nextUrl;
  const console = CONSOLE_PATH.exec(pathname);
  if (console && !console[2]?.startsWith('/login') && !request.cookies.has(PLATFORM_COOKIES.csrf)) {
    return withCsp(
      toLogin(request, console[1]!, '/platform/login', `/platform${console[2] ?? ''}`),
    );
  }
  const app = APP_PATH.exec(pathname);
  if (app && !request.cookies.has(TENANT_COOKIES.csrf)) {
    return withCsp(toLogin(request, app[1]!, '/login', `/app${app[2] ?? ''}`));
  }

  // next-intl recopie les en-têtes de la requête vers le rendu : le nonce l'accompagne
  const headers = new Headers(request.headers);
  headers.set('Content-Security-Policy', csp);
  return withCsp(intl(new NextRequest(request, { headers })));
}

export const config = {
  // Exclut l'API (relayée vers le backend), les ressources Next et les fichiers statiques
  matcher: ['/((?!api|_next|_vercel|.*\\..*).*)'],
};
