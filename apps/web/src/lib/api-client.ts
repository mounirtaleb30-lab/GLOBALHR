import {
  CSRF_HEADER,
  ErrorCode,
  PLATFORM_COOKIES,
  TENANT_COOKIES,
  type FieldError,
  type ProblemDetails,
} from '@ghr/contracts';

/** Erreur API normalisée (RFC 9457) */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly detail?: string,
    readonly fieldErrors: FieldError[] = [],
    readonly requestId?: string,
  ) {
    super(detail ?? code);
    this.name = 'ApiError';
  }

  get isUnauthenticated(): boolean {
    return this.status === 401;
  }
}

function readCookie(name: string): string | undefined {
  if (typeof document === 'undefined') return undefined;
  const match = document.cookie.split('; ').find((c) => c.startsWith(`${name}=`));
  return match ? decodeURIComponent(match.slice(name.length + 1)) : undefined;
}

/**
 * Deux espaces de session étanches (cookies distincts) : l'éditeur (/api/v1/platform/*) et
 * les utilisateurs clients (toutes les autres routes). L'espace est déduit du chemin.
 */
export type Realm = 'platform' | 'tenant';

const REALMS = {
  platform: { csrfCookie: PLATFORM_COOKIES.csrf, refreshPath: '/api/v1/platform/auth/refresh' },
  tenant: { csrfCookie: TENANT_COOKIES.csrf, refreshPath: '/api/v1/auth/refresh' },
} as const;

export const realmOf = (path: string): Realm =>
  path.startsWith('/api/v1/platform/') ? 'platform' : 'tenant';

export function hasPlatformSessionHint(): boolean {
  return Boolean(readCookie(PLATFORM_COOKIES.csrf));
}

async function toApiError(response: Response): Promise<ApiError> {
  const problem = (await response.json().catch(() => null)) as Partial<ProblemDetails> | null;
  return new ApiError(
    response.status,
    problem?.code ?? (response.status >= 500 ? ErrorCode.INTERNAL_ERROR : ErrorCode.BAD_REQUEST),
    problem?.detail,
    problem?.errors ?? [],
    problem?.requestId,
  );
}

/**
 * Un seul rafraîchissement à la fois PAR ESPACE : plusieurs requêtes qui expirent en même
 * temps attendent le même renouvellement (le jeton de rafraîchissement est à usage unique —
 * le rejouer révoquerait la session).
 */
const refreshing: Partial<Record<Realm, Promise<boolean>>> = {};
function refreshSession(realm: Realm): Promise<boolean> {
  refreshing[realm] ??= fetch(REALMS[realm].refreshPath, {
    method: 'POST',
    credentials: 'same-origin',
  })
    .then((r) => r.ok)
    .catch(() => false)
    .finally(() => {
      delete refreshing[realm];
    });
  return refreshing[realm];
}

const onSessionLost: Partial<Record<Realm, () => void>> = {};
/** Callback appelé quand la session ne peut pas être renouvelée (redirection vers la connexion) */
export function setSessionLostHandler(handler: () => void, realm: Realm = 'platform'): void {
  onSessionLost[realm] = handler;
}

/**
 * Ré-authentification avant une action critique (ADR-047) : l'interface enregistre une
 * fonction qui demande le mot de passe (et le code TOTP) et renvoie true si elle a réussi.
 * Une seule demande à la fois par espace ; la requête initiale est ensuite rejouée.
 */
const reauthHandlers: Partial<Record<Realm, () => Promise<boolean>>> = {};
const reauthenticating: Partial<Record<Realm, Promise<boolean>>> = {};
export function setReauthHandler(
  handler: (() => Promise<boolean>) | undefined,
  realm: Realm,
): void {
  reauthHandlers[realm] = handler;
}
function reauthenticate(realm: Realm): Promise<boolean> {
  const handler = reauthHandlers[realm];
  if (!handler) return Promise.resolve(false);
  reauthenticating[realm] ??= handler().finally(() => {
    delete reauthenticating[realm];
  });
  return reauthenticating[realm];
}

async function isReauthRequired(response: Response): Promise<boolean> {
  if (response.status !== 403) return false;
  const problem = (await response
    .clone()
    .json()
    .catch(() => null)) as Partial<ProblemDetails> | null;
  return problem?.code === ErrorCode.REAUTH_REQUIRED;
}

export interface ApiRequest {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  /** Contenu binaire brut (dépôt de fichier) : envoyé en application/octet-stream */
  file?: Blob;
  headers?: Record<string, string>;
  signal?: AbortSignal;
  /** Désactive le renouvellement automatique (routes de connexion) */
  noRefresh?: boolean;
}

/** Envoi avec renouvellement de session et ré-authentification ; réponse brute */
async function exchange(path: string, request: ApiRequest, accept: string): Promise<Response> {
  const method = request.method ?? 'GET';
  const realm = realmOf(path);
  const send = () => {
    const headers: Record<string, string> = { Accept: accept, ...request.headers };
    if (request.file) headers['Content-Type'] = 'application/octet-stream';
    else if (request.body !== undefined) headers['Content-Type'] = 'application/json';
    const csrf = readCookie(REALMS[realm].csrfCookie);
    if (method !== 'GET' && csrf) headers[CSRF_HEADER] = csrf;
    return fetch(path, {
      method,
      headers,
      credentials: 'same-origin',
      signal: request.signal,
      body: request.file ?? (request.body === undefined ? undefined : JSON.stringify(request.body)),
    });
  };

  let response = await send();
  if (response.status === 401 && !request.noRefresh) {
    if (await refreshSession(realm)) {
      response = await send();
    }
    if (response.status === 401) onSessionLost[realm]?.();
  }
  if ((await isReauthRequired(response)) && (await reauthenticate(realm))) {
    response = await send();
  }
  if (!response.ok) throw await toApiError(response);
  return response;
}

export async function api<T>(path: string, request: ApiRequest = {}): Promise<T> {
  const response = await exchange(path, request, 'application/json');
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

/** Nom de fichier d'un en-tête Content-Disposition (forme encodée RFC 5987 prioritaire) */
export function fileNameOf(disposition: string | null, fallback: string): string {
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(disposition ?? '')?.[1];
  if (encoded) {
    try {
      return decodeURIComponent(encoded);
    } catch {
      // repli sur la forme simple
    }
  }
  return /filename="([^"]+)"/i.exec(disposition ?? '')?.[1] ?? fallback;
}

/** Contenu binaire (document, photo) avec son nom */
export async function apiBlob(
  path: string,
  request: ApiRequest = {},
): Promise<{ blob: Blob; fileName: string }> {
  const response = await exchange(path, request, '*/*');
  return {
    blob: await response.blob(),
    fileName: fileNameOf(response.headers.get('Content-Disposition'), 'document'),
  };
}

/** Construit une query string en ignorant les valeurs vides */
export function query(params: Record<string, string | number | undefined | null>): string {
  const search = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') search.set(k, String(v));
  }
  const s = search.toString();
  return s ? `?${s}` : '';
}
