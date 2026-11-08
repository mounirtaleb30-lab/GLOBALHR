import type { NextFunction, Request, Response } from 'express';
import { v7 as uuidv7 } from 'uuid';
import { RequestContext } from './request-context.js';

export const REQUEST_ID_HEADER = 'x-request-id';

/** Identifiant fourni par un proxy amont : accepté seulement s'il est sûr à journaliser */
const SAFE_REQUEST_ID = /^[A-Za-z0-9._-]{8,128}$/;

export function resolveRequestId(incoming: unknown): string {
  return typeof incoming === 'string' && SAFE_REQUEST_ID.test(incoming) ? incoming : uuidv7();
}

/**
 * Premier middleware de la chaîne : attribue un identifiant de corrélation à la requête,
 * le renvoie au client et ouvre le contexte AsyncLocalStorage.
 */
export function requestContextMiddleware(req: Request, res: Response, next: NextFunction): void {
  const requestId = resolveRequestId(req.headers[REQUEST_ID_HEADER]);
  req.id = requestId;
  res.setHeader('X-Request-Id', requestId);
  const userAgent = req.headers['user-agent']?.slice(0, 500);
  RequestContext.run({ requestId, ip: req.ip, userAgent }, () => next());
}
