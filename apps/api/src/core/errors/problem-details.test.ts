import { ErrorCode } from '@ghr/contracts';
import { NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { ThrottlerException } from '@nestjs/throttler';
import { describe, expect, it } from 'vitest';
import { ResourceNotFoundError, ValidationFailedError } from './domain-error.js';
import { toProblemDetails } from './problem-details.js';

const ctx = { instance: '/api/v1/things', requestId: 'req-12345678' };

describe('toProblemDetails', () => {
  it('traduit une erreur de validation avec la liste des champs', () => {
    const { problem, unexpected } = toProblemDetails(
      new ValidationFailedError([{ path: 'email', code: 'invalid', message: 'Invalid email' }]),
      ctx,
    );
    expect(unexpected).toBe(false);
    expect(problem).toMatchObject({
      type: 'urn:ghr:problem:validation-failed',
      status: 400,
      code: ErrorCode.VALIDATION_FAILED,
      instance: '/api/v1/things',
      requestId: 'req-12345678',
      errors: [{ path: 'email', code: 'invalid', message: 'Invalid email' }],
    });
  });

  it('traduit une erreur métier « introuvable »', () => {
    expect(toProblemDetails(new ResourceNotFoundError(), ctx).problem).toMatchObject({
      status: 404,
      code: ErrorCode.NOT_FOUND,
      title: 'Not Found',
    });
  });

  it('traduit les exceptions HTTP NestJS sans reprendre leur message interne', () => {
    const { problem } = toProblemDetails(
      new NotFoundException('Cannot GET /secret/internal/path'),
      ctx,
    );
    expect(problem.code).toBe(ErrorCode.NOT_FOUND);
    expect(JSON.stringify(problem)).not.toContain('/secret/internal/path');
  });

  it('traduit la limitation de débit', () => {
    expect(toProblemDetails(new ThrottlerException(), ctx).problem).toMatchObject({
      status: 429,
      code: ErrorCode.RATE_LIMITED,
    });
  });

  it('traduit un corps trop volumineux (erreur body-parser)', () => {
    const tooLarge = Object.assign(new Error('request entity too large'), {
      status: 413,
      expose: true,
      type: 'entity.too.large',
    });
    expect(toProblemDetails(tooLarge, ctx).problem).toMatchObject({
      status: 413,
      code: ErrorCode.PAYLOAD_TOO_LARGE,
    });
  });

  it('masque totalement une erreur inattendue (aucun détail technique)', () => {
    const { problem, unexpected } = toProblemDetails(
      new Error('relation "employees" does not exist at SELECT * FROM employees'),
      ctx,
    );
    expect(unexpected).toBe(true);
    expect(problem).toMatchObject({ status: 500, code: ErrorCode.INTERNAL_ERROR });
    expect(JSON.stringify(problem)).not.toMatch(/employees|SELECT|relation/);
  });

  it('considère une erreur 5xx NestJS comme inattendue', () => {
    expect(toProblemDetails(new ServiceUnavailableException(), ctx).problem.code).toBe(
      ErrorCode.SERVICE_UNAVAILABLE,
    );
  });

  it('ignore un statut client non « exposable » (erreur interne déguisée)', () => {
    const internal = Object.assign(new Error('boom'), { status: 400 });
    expect(toProblemDetails(internal, ctx).problem.status).toBe(500);
  });
});
