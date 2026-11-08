import { Writable } from 'node:stream';
import { pino } from 'pino';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  ConfigValidationError,
  createLoggerOptions,
  envBoolean,
  optionalUrl,
  parseConfig,
  postgresUrl,
} from './index.js';

describe('parseConfig', () => {
  const schema = z.object({
    DATABASE_URL: postgresUrl,
    PORT: z.coerce.number().int().default(4000),
    FLAG: envBoolean(false),
    REDIS_URL: optionalUrl,
  });

  it('valide et convertit les variables', () => {
    expect(
      parseConfig(schema, {
        DATABASE_URL: 'postgresql://u:p@h/db',
        PORT: '5000',
        FLAG: 'true',
        REDIS_URL: '',
      }),
    ).toEqual({
      DATABASE_URL: 'postgresql://u:p@h/db',
      PORT: 5000,
      FLAG: true,
      REDIS_URL: undefined,
    });
  });

  it('liste les variables invalides sans afficher leurs valeurs', () => {
    try {
      parseConfig(schema, { DATABASE_URL: 'mysql://secret-password@h/db' });
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigValidationError);
      expect((error as Error).message).toContain('DATABASE_URL');
      expect((error as Error).message).not.toContain('secret-password');
    }
  });
});

describe('createLoggerOptions', () => {
  it('masque les secrets et données sensibles', () => {
    const lines: string[] = [];
    const stream = new Writable({
      write(chunk, _enc, cb) {
        lines.push(chunk.toString());
        cb();
      },
    });
    const logger = pino(
      createLoggerOptions({ level: 'info', service: 'test', version: '0.0.0' }),
      stream,
    );
    logger.info(
      { body: { password: 'p@ss', iban: 'MA64011519000001205000534921', name: 'Samira' } },
      'login',
    );
    const output = lines.join('');
    expect(output).not.toContain('p@ss');
    expect(output).not.toContain('MA64011519000001205000534921');
    expect(output).toContain('Samira');
    expect(output).toContain('[REDACTED]');
  });
});
