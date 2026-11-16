import { connectorMappingSchema } from '@ghr/contracts';
import { describe, expect, it } from 'vitest';
import { ipAllowed } from './attendance.service.js';
import {
  directionOf,
  isPrivateAddress,
  mapRecord,
  parseDate,
  parseInstant,
} from './connectors.service.js';
import { localParts, zonedToUtc } from './time-common.js';

describe('Fuseaux horaires', () => {
  it('convertit heure locale ↔ instant, changements d’heure compris', () => {
    // Paris : UTC+1 en hiver, UTC+2 en été
    expect(zonedToUtc('2026-01-15', 8 * 60 + 30, 'Europe/Paris').toISOString()).toBe(
      '2026-01-15T07:30:00.000Z',
    );
    expect(zonedToUtc('2026-07-15', 8 * 60 + 30, 'Europe/Paris').toISOString()).toBe(
      '2026-07-15T06:30:00.000Z',
    );
    expect(localParts(new Date('2026-07-15T06:30:00.000Z'), 'Europe/Paris')).toEqual({
      date: '2026-07-15',
      minutes: 510,
    });
    // Instant proche de minuit : la date locale change
    expect(localParts(new Date('2026-01-15T23:30:00.000Z'), 'Asia/Dubai').date).toBe('2026-01-16');
    expect(zonedToUtc('2026-03-10', 0, 'UTC').toISOString()).toBe('2026-03-10T00:00:00.000Z');
  });
});

describe('Lecture des pointages reçus', () => {
  it('horodatages avec décalage, sans décalage (fuseau du connecteur) et invalides', () => {
    expect(parseInstant('2026-11-10T08:30:00Z', 'Europe/Paris')?.toISOString()).toBe(
      '2026-11-10T08:30:00.000Z',
    );
    expect(parseInstant('2026-11-10T08:30:00+01:00', 'UTC')?.toISOString()).toBe(
      '2026-11-10T07:30:00.000Z',
    );
    expect(parseInstant('2026-11-10 08:30', 'Europe/Paris')?.toISOString()).toBe(
      '2026-11-10T07:30:00.000Z',
    );
    expect(parseInstant('10/11/2026 08:30', 'UTC')).toBeNull();
    expect(parseInstant('n’importe quoi', 'UTC')).toBeNull();
  });

  it('dates selon le format, sens selon les valeurs du connecteur', () => {
    expect(parseDate('2026-11-10', 'ISO')).toBe('2026-11-10');
    expect(parseDate('10/11/2026', 'DD/MM/YYYY')).toBe('2026-11-10');
    expect(parseDate('11/10/2026', 'MM/DD/YYYY')).toBe('2026-11-10');
    expect(parseDate('31/02/2026', 'DD/MM/YYYY')).toBeNull();
    const mapping = connectorMappingSchema.parse({
      identifier: 'badge',
      timestamp: 'at',
      inValues: ['entrée', 'E'],
      outValues: ['sortie', 'S'],
    });
    expect(directionOf('Entrée', mapping)).toBe('IN');
    expect(directionOf('s', mapping)).toBe('OUT');
    expect(directionOf('IN', mapping)).toBe('IN');
    expect(directionOf('?', mapping)).toBe('UNKNOWN');
    expect(directionOf(undefined, mapping)).toBe('UNKNOWN');
  });

  it('correspondance des champs, y compris imbriqués, et date + heure séparées', () => {
    const nested = connectorMappingSchema.parse({
      externalId: 'id',
      identifier: 'employee.badge',
      timestamp: 'at',
      direction: 'kind',
      device: 'terminal.name',
    });
    expect(
      mapRecord(
        {
          id: 42,
          employee: { badge: 'B-1' },
          at: '2026-11-10T08:00:00Z',
          kind: 'OUT',
          terminal: { name: 'Hall' },
        },
        1,
        nested,
        'UTC',
      ),
    ).toEqual({
      row: 1,
      externalId: '42',
      identifier: 'B-1',
      at: new Date('2026-11-10T08:00:00Z'),
      direction: 'OUT',
      deviceId: 'Hall',
    });
    const split = connectorMappingSchema.parse({
      identifier: 'matricule',
      date: 'jour',
      time: 'heure',
      dateFormat: 'DD/MM/YYYY',
    });
    expect(
      mapRecord(
        { matricule: 'M01', jour: '10/11/2026', heure: '7:05' },
        2,
        split,
        'UTC',
      ).at?.toISOString(),
    ).toBe('2026-11-10T07:05:00.000Z');
    expect(
      mapRecord({ matricule: 'M01', jour: '10/11/2026', heure: '25:00' }, 3, split, 'UTC').at,
    ).toBeNull();
    expect(
      mapRecord({ jour: '10/11/2026', heure: '07:00' }, 4, split, 'UTC').identifier,
    ).toBeNull();
  });
});

describe('Sécurité réseau', () => {
  it('reconnaît les adresses internes (jamais interrogées)', () => {
    for (const ip of [
      '127.0.0.1',
      '10.1.2.3',
      '172.16.0.1',
      '192.168.1.1',
      '169.254.169.254',
      '100.64.0.1',
      '0.0.0.0',
      '::1',
      'fd00::1',
      'fe80::1',
      '::ffff:10.0.0.1',
    ])
      expect(isPrivateAddress(ip), ip).toBe(true);
    for (const ip of ['8.8.8.8', '172.32.0.1', '2001:4860:4860::8888'])
      expect(isPrivateAddress(ip), ip).toBe(false);
  });

  it('pointage dans l’application : réseaux autorisés (CIDR)', () => {
    expect(ipAllowed('1.2.3.4', [])).toBe(true);
    expect(ipAllowed('10.20.30.40', ['10.0.0.0/8'])).toBe(true);
    expect(ipAllowed('::ffff:10.20.30.40', ['10.0.0.0/8'])).toBe(true);
    expect(ipAllowed('11.0.0.1', ['10.0.0.0/8'])).toBe(false);
    expect(ipAllowed('192.168.1.7', ['192.168.1.7'])).toBe(true);
    expect(ipAllowed('192.168.1.8', ['192.168.1.7/32'])).toBe(false);
    expect(ipAllowed(undefined, ['10.0.0.0/8'])).toBe(false);
  });
});
