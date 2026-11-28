import { type KeyObject, generateKeyPairSync, randomBytes, sign } from 'node:crypto';

/**
 * Autorité et certificat serveur de TEST, fabriqués en mémoire à chaque exécution (aucune clé
 * versionnée) : X.509 v3 encodé à la main (DER), clés ECDSA P-256, signatures SHA-256.
 * Sert uniquement au serveur SMTP local des tests (ADR-084).
 */

// ── Encodage DER minimal ──
const len = (n: number): Buffer => {
  if (n < 0x80) return Buffer.from([n]);
  const bytes: number[] = [];
  for (let v = n; v > 0; v >>= 8) bytes.unshift(v & 0xff);
  return Buffer.from([0x80 | bytes.length, ...bytes]);
};
const tlv = (tag: number, ...parts: Buffer[]) => {
  const body = Buffer.concat(parts);
  return Buffer.concat([Buffer.from([tag]), len(body.length), body]);
};
const seq = (...parts: Buffer[]) => tlv(0x30, ...parts);
const set = (...parts: Buffer[]) => tlv(0x31, ...parts);
const int = (value: Buffer) =>
  tlv(0x02, value[0]! & 0x80 ? Buffer.concat([Buffer.from([0]), value]) : value);
const bool = (v: boolean) => tlv(0x01, Buffer.from([v ? 0xff : 0]));
const octets = (v: Buffer) => tlv(0x04, v);
const bits = (v: Buffer, unused = 0) => tlv(0x03, Buffer.from([unused]), v);
const utf8 = (s: string) => tlv(0x0c, Buffer.from(s, 'utf8'));
const oid = (dotted: string) => {
  const [a, b, ...rest] = dotted.split('.').map(Number) as [number, number, ...number[]];
  const out = [a * 40 + b];
  for (const n of rest) {
    const chunk = [n & 0x7f];
    for (let v = n >> 7; v > 0; v >>= 7) chunk.unshift((v & 0x7f) | 0x80);
    out.push(...chunk);
  }
  return tlv(0x06, Buffer.from(out));
};
const utcTime = (d: Date) => {
  const p = (n: number) => String(n).padStart(2, '0');
  const s = `${p(d.getUTCFullYear() % 100)}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`;
  return tlv(0x17, Buffer.from(s, 'ascii'));
};

const ECDSA_SHA256 = seq(oid('1.2.840.10045.4.3.2'));
const name = (cn: string) => seq(set(seq(oid('2.5.4.3'), utf8(cn))));
const extension = (id: string, critical: boolean, value: Buffer) =>
  seq(oid(id), ...(critical ? [bool(true)] : []), octets(value));

function certificate(input: {
  subject: string;
  issuer: string;
  publicKey: KeyObject;
  signer: KeyObject;
  ca: boolean;
  dnsName?: string;
}): string {
  const now = Date.now();
  const extensions = [
    extension('2.5.29.19', true, input.ca ? seq(bool(true)) : seq()),
    // keyCertSign + cRLSign (autorité) ; digitalSignature (serveur)
    extension(
      '2.5.29.15',
      true,
      input.ca ? bits(Buffer.from([0x06]), 1) : bits(Buffer.from([0x80]), 7),
    ),
    ...(input.dnsName
      ? [extension('2.5.29.17', false, seq(tlv(0x82, Buffer.from(input.dnsName, 'ascii'))))]
      : []),
  ];
  const tbs = seq(
    tlv(0xa0, int(Buffer.from([2]))),
    int(randomBytes(16)),
    ECDSA_SHA256,
    name(input.issuer),
    seq(utcTime(new Date(now - 86_400_000)), utcTime(new Date(now + 365 * 86_400_000))),
    name(input.subject),
    input.publicKey.export({ type: 'spki', format: 'der' }),
    tlv(0xa3, seq(...extensions)),
  );
  const der = seq(tbs, ECDSA_SHA256, bits(sign('sha256', tbs, input.signer)));
  const b64 = der.toString('base64').replace(/.{64}/g, '$&\n');
  return `-----BEGIN CERTIFICATE-----\n${b64.trimEnd()}\n-----END CERTIFICATE-----\n`;
}

/** Autorité de test + certificat du serveur `mail.test.local` signé par elle */
export function testSmtpTls(dnsName = 'mail.test.local') {
  const ca = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const server = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const caName = 'GHR Test SMTP CA';
  return {
    ca: certificate({
      subject: caName,
      issuer: caName,
      publicKey: ca.publicKey,
      signer: ca.privateKey,
      ca: true,
    }),
    cert: certificate({
      subject: dnsName,
      issuer: caName,
      publicKey: server.publicKey,
      signer: ca.privateKey,
      ca: false,
      dnsName,
    }),
    key: server.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  };
}
