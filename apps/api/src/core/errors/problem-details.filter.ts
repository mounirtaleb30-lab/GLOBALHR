import { PROBLEM_JSON_CONTENT_TYPE } from '@ghr/contracts';
import { type ArgumentsHost, Catch, type ExceptionFilter } from '@nestjs/common';
import type { Request, Response } from 'express';
import { PinoLogger } from 'nestjs-pino';
import { RequestContext } from '../context/request-context.js';
import { toProblemDetails } from './problem-details.js';
import { appMetrics } from '../observability/metrics.js';

/**
 * Filtre global : TOUTE erreur devient une réponse application/problem+json (RFC 9457),
 * sans pile, sans SQL, sans nom de table — la cause réelle n'est écrite que dans les logs.
 */
@Catch()
export class ProblemDetailsFilter implements ExceptionFilter {
  constructor(private readonly logger: PinoLogger) {
    this.logger.setContext(ProblemDetailsFilter.name);
  }

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const req = http.getRequest<Request>();
    const res = http.getResponse<Response>();

    const requestId =
      RequestContext.get()?.requestId ?? (req.id === undefined ? undefined : String(req.id));
    const instance = req.originalUrl?.split('?')[0];
    const { problem, unexpected } = toProblemDetails(exception, { instance, requestId });
    appMetrics.error(problem.code, problem.status);

    if (unexpected) {
      this.logger.error({ err: exception, requestId }, 'Unhandled error');
    } else if (problem.status >= 500) {
      this.logger.error({ code: problem.code, requestId }, 'Server error');
    } else {
      this.logger.debug({ code: problem.code, status: problem.status, requestId }, 'Client error');
    }

    if (res.headersSent) {
      return;
    }
    res.status(problem.status).type(PROBLEM_JSON_CONTENT_TYPE).send(JSON.stringify(problem));
  }
}
