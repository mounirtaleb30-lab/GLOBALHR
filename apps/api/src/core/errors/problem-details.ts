import { ErrorCode, type FieldError, type ProblemDetails } from '@ghr/contracts';
import { HttpException, HttpStatus } from '@nestjs/common';
import { ThrottlerException } from '@nestjs/throttler';
import { DomainError } from './domain-error.js';

const TITLES: Record<number, string> = {
  400: 'Bad Request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  405: 'Method Not Allowed',
  409: 'Conflict',
  413: 'Payload Too Large',
  415: 'Unsupported Media Type',
  422: 'Unprocessable Content',
  429: 'Too Many Requests',
  500: 'Internal Server Error',
  503: 'Service Unavailable',
};

const DETAILS: Partial<Record<ErrorCode, string>> = {
  [ErrorCode.UNAUTHENTICATED]: 'Authentication is required.',
  [ErrorCode.FORBIDDEN]: 'You are not allowed to perform this action.',
  [ErrorCode.NOT_FOUND]: 'The requested resource was not found.',
  [ErrorCode.PAYLOAD_TOO_LARGE]: 'The request body exceeds the allowed size.',
  [ErrorCode.RATE_LIMITED]: 'Too many requests. Please retry later.',
  [ErrorCode.BAD_REQUEST]: 'The request could not be processed.',
  [ErrorCode.SERVICE_UNAVAILABLE]: 'The service is temporarily unavailable.',
  [ErrorCode.INTERNAL_ERROR]:
    'An unexpected error occurred. Please contact support with the request identifier.',
};

function codeForStatus(status: number): ErrorCode {
  switch (status) {
    case 401:
      return ErrorCode.UNAUTHENTICATED;
    case 403:
      return ErrorCode.FORBIDDEN;
    case 404:
      return ErrorCode.NOT_FOUND;
    case 409:
      return ErrorCode.CONFLICT;
    case 413:
      return ErrorCode.PAYLOAD_TOO_LARGE;
    case 429:
      return ErrorCode.RATE_LIMITED;
    case 503:
      return ErrorCode.SERVICE_UNAVAILABLE;
    default:
      return status >= 500 ? ErrorCode.INTERNAL_ERROR : ErrorCode.BAD_REQUEST;
  }
}

/** Erreurs levées par body-parser (corps trop volumineux, JSON invalide…) */
interface HttpLikeError {
  status?: number;
  statusCode?: number;
  type?: string;
  expose?: boolean;
}

function httpLikeStatus(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const e = error as HttpLikeError;
  const status = e.status ?? e.statusCode;
  // Seules les erreurs « exposables » de body-parser / http-errors sont des erreurs client
  return typeof status === 'number' && status >= 400 && status < 500 && e.expose === true
    ? status
    : undefined;
}

export interface ResolvedProblem {
  problem: ProblemDetails;
  /** Erreur inattendue : à journaliser avec sa pile côté serveur uniquement */
  unexpected: boolean;
}

const kebab = (code: string) => code.toLowerCase().replaceAll('_', '-');

export function toProblemDetails(
  error: unknown,
  context: { instance?: string; requestId?: string },
): ResolvedProblem {
  let status: number = HttpStatus.INTERNAL_SERVER_ERROR;
  let code: ErrorCode = ErrorCode.INTERNAL_ERROR;
  let detail: string | undefined;
  let errors: FieldError[] | undefined;
  let unexpected = false;

  if (error instanceof DomainError) {
    status = error.status;
    code = error.code;
    detail = error.detail;
    errors = error.fieldErrors;
  } else if (error instanceof ThrottlerException) {
    status = HttpStatus.TOO_MANY_REQUESTS;
    code = ErrorCode.RATE_LIMITED;
  } else if (error instanceof HttpException) {
    status = error.getStatus();
    code = codeForStatus(status);
    unexpected = status >= 500;
  } else {
    const clientStatus = httpLikeStatus(error);
    if (clientStatus) {
      status = clientStatus;
      code = codeForStatus(clientStatus);
    } else {
      unexpected = true;
    }
  }

  const problem: ProblemDetails = {
    type: `urn:ghr:problem:${kebab(code)}`,
    title: TITLES[status] ?? (status >= 500 ? 'Internal Server Error' : 'Bad Request'),
    status,
    code,
    detail: detail ?? DETAILS[code],
    ...(context.instance ? { instance: context.instance } : {}),
    ...(context.requestId ? { requestId: context.requestId } : {}),
    ...(errors?.length ? { errors } : {}),
  };
  return { problem, unexpected };
}
