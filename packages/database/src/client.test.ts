import { describe, expect, it } from 'vitest';
import { tlsWithRootCert } from './client.js';

const PEM = '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n';

describe('TLS with a root certificate given as content (ADR-083)', () => {
  it('drops the TLS parameters of the URL and verifies chain and host name', () => {
    const { connectionString, ssl } = tlsWithRootCert(
      'postgresql://ghr_app:pw@db.example.com:25412/ghr_dev?sslmode=verify-full&sslrootcert=C:/x/ca.pem&application_name=a',
      PEM,
    );
    const url = new URL(connectionString);
    expect([...url.searchParams.keys()]).toEqual(['application_name']);
    expect(url.hostname).toBe('db.example.com');
    expect(url.username).toBe('ghr_app');
    expect(ssl).toEqual({ ca: PEM, rejectUnauthorized: true });
  });

  it('accepts the certificate encoded in base64 (single line, safe in web forms)', () => {
    const b64 = Buffer.from(PEM).toString('base64');
    expect(tlsWithRootCert('postgresql://u:p@h/db', b64).ssl.ca).toBe(PEM);
  });

  it('refuses anything that is not a PEM certificate', () => {
    expect(() => tlsWithRootCert('postgresql://u:p@h/db', 'not a certificate')).toThrow(
      /PEM certificate/,
    );
  });
});
