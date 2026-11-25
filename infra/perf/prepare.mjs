#!/usr/bin/env node
/**
 * Préparation du test de charge (ADR-080) sur la pile docker-compose, par l'API comme le
 * ferait un administrateur : compte SuperAdmin (CLI du conteneur), client de test, société,
 * N collaborateurs, rôle de LECTURE non privilégié (sans MFA) et compte de test.
 * Les liens d'invitation sont lus dans Mailpit. Résultat (compte de test, local) :
 * infra/secrets/perf-account.json (jamais versionné).
 *
 *   node infra/perf/prepare.mjs [--people 200]
 */
import { execFileSync } from 'node:child_process';
import { createHmac, randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { request } from 'node:https';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

const root = resolve(import.meta.dirname, '../..');
const { values } = parseArgs({ options: { people: { type: 'string', default: '200' } } });
// Nom du site Caddy et adresse de connexion (Windows ne résout pas les sous-domaines .localhost)
const HOST = process.env.GHR_HOST ?? 'hr.localhost';
const ADDRESS = process.env.GHR_ADDRESS ?? '127.0.0.1';
const MAILPIT = process.env.GHR_MAILPIT_URL ?? 'http://127.0.0.1:8025';
const PASSWORD = `Perf-${randomBytes(9).toString('base64url')}-9a`;
const today = new Date().toISOString().slice(0, 10);
const suffix = randomBytes(3).toString('hex');

function totp(base32) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const c of base32.replace(/=+$/, '').toUpperCase()) {
    bits += alphabet.indexOf(c).toString(2).padStart(5, '0');
  }
  const key = Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const mac = createHmac('sha1', key).update(counter).digest();
  const o = mac[mac.length - 1] & 0x0f;
  return String((mac.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

/** Navigateur minimal : cookies de session et jeton CSRF */
class Session {
  jar = new Map();
  constructor(csrfCookie) {
    this.csrfCookie = csrfCookie;
  }
  async send(method, path, body) {
    const headers = { 'Content-Type': 'application/json' };
    if (this.jar.size) headers.Cookie = [...this.jar].map(([k, v]) => `${k}=${v}`).join('; ');
    if (method !== 'GET' && this.jar.has(this.csrfCookie)) {
      headers['X-CSRF-Token'] = this.jar.get(this.csrfCookie);
    }
    const payload = body ? JSON.stringify(body) : undefined;
    const res = await new Promise((done, fail) => {
      const req = request(
        {
          host: ADDRESS,
          port: 443,
          path,
          method,
          servername: HOST,
          // Pile locale : certificat de la CA interne de Caddy
          rejectUnauthorized: false,
          headers: {
            ...headers,
            Host: HOST,
            ...(payload ? { 'Content-Length': Buffer.byteLength(payload) } : {}),
          },
        },
        (r) => {
          const chunks = [];
          r.on('data', (c) => chunks.push(c));
          r.on('end', () =>
            done({
              ok: (r.statusCode ?? 500) < 400,
              status: r.statusCode,
              cookies: [r.headers['set-cookie'] ?? []].flat(),
              text: Buffer.concat(chunks).toString('utf8'),
            }),
          );
        },
      );
      req.on('error', fail);
      if (payload) req.write(payload);
      req.end();
    });
    for (const c of res.cookies) {
      const [pair] = c.split(';');
      const [k, ...v] = pair.split('=');
      const value = v.join('=');
      if (value) this.jar.set(k.trim(), value);
      else this.jar.delete(k.trim());
    }
    const text = res.text;
    if (!res.ok) throw new Error(`${method} ${path} → ${res.status} ${text.slice(0, 300)}`);
    return text ? JSON.parse(text) : null;
  }
}

/** Lien d'invitation reçu par e-mail (Mailpit) */
async function invitationLink(email) {
  for (let i = 0; i < 60; i++) {
    const search = await (
      await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`)
    ).json();
    const id = search.messages?.[0]?.ID;
    if (id) {
      const msg = await (await fetch(`${MAILPIT}/api/v1/message/${id}`)).json();
      const url = (msg.Text ?? '').match(/https?:\/\/\S+#[^\s]*token=[^\s]+/)?.[0];
      if (url) return new URLSearchParams(new URL(url).hash.slice(1));
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`No invitation e-mail for ${email}`);
}

async function accept(email) {
  const link = await invitationLink(email);
  await new Session('ghr_tcsrf').send('POST', '/api/v1/auth/invitations/accept', {
    tenant: link.get('tenant'),
    token: link.get('token'),
    password: PASSWORD,
  });
  return link.get('tenant');
}

// 1. SuperAdmin (mot de passe temporaire affiché par la CLI) puis premier parcours MFA
const adminEmail = `perf-${suffix}@platform.ghr.local`;
const out = execFileSync(
  'docker',
  [
    'compose',
    '-f',
    join(root, 'infra/compose/docker-compose.yml'),
    'exec',
    '-T',
    'api',
    'node',
    'dist/cli/platform-user.js',
    'create',
    '--email',
    adminEmail,
    '--name',
    'Préparation test de charge',
  ],
  { encoding: 'utf8' },
);
const temporary = out.match(/temporaire[^:]*:\s*(\S+)/)?.[1];
if (!temporary) throw new Error('Temporary password not found in CLI output');
const platform = new Session('ghr_csrf');
const login = await platform.send('POST', '/api/v1/platform/auth/login', {
  email: adminEmail,
  password: temporary,
});
const setup = await platform.send('POST', '/api/v1/platform/auth/mfa/setup', {
  challengeToken: login.challengeToken,
});
const activated = await platform.send('POST', '/api/v1/platform/auth/mfa/activate', {
  challengeToken: login.challengeToken,
  code: totp(setup.secret),
});
await platform.send('POST', '/api/v1/platform/auth/password', {
  challengeToken: activated.challengeToken,
  newPassword: PASSWORD,
});

// 2. Client de test et son administrateur (invitation par e-mail)
const client = await platform.send('POST', '/api/v1/platform/clients', {
  name: `Perf ${suffix}`,
  legalName: `Perf ${suffix} SA`,
  countryCode: 'MA',
});
const slug = `perf-${suffix}`;
const tenantAdmin = `admin@${slug}.ghr.local`;
await platform.send('POST', '/api/v1/platform/tenants', {
  clientId: client.id,
  slug,
  name: `Test de charge ${suffix}`,
  environment: 'PRODUCTION',
  modules: ['leave', 'contract'],
  license: {
    plan: 'ENTERPRISE',
    startsOn: today,
    endsOn: `${new Date().getUTCFullYear() + 1}-12-31`,
    maxEmployees: 5000,
    maxUsers: 50,
  },
  admin: { email: tenantAdmin, displayName: 'Administrateur test de charge' },
});
await accept(tenantAdmin);
const admin = new Session('ghr_tcsrf');
const tLogin = await admin.send('POST', '/api/v1/auth/login', {
  tenant: slug,
  email: tenantAdmin,
  password: PASSWORD,
});
if (tLogin.step === 'MFA_SETUP') {
  const s = await admin.send('POST', '/api/v1/auth/mfa/setup', {
    challengeToken: tLogin.challengeToken,
  });
  await admin.send('POST', '/api/v1/auth/mfa/activate', {
    challengeToken: tLogin.challengeToken,
    code: totp(s.secret),
  });
}

// 3. Société et collaborateurs
const company = await admin.send('POST', '/api/v1/organization/companies', {
  code: 'PERF',
  legalName: 'Performance SA',
  countryCode: 'MA',
  currencyCode: 'MAD',
  timezone: 'Africa/Casablanca',
  validFrom: '2020-01-01',
});
const people = Number(values.people);
for (let i = 0; i < people; i += 10) {
  await Promise.all(
    Array.from({ length: Math.min(10, people - i) }, (_, k) =>
      admin.send('POST', '/api/v1/employees', {
        firstName: `Prénom${i + k}`,
        lastName: `Charge${Math.floor(i / 10)}`,
        companyId: company.id,
        hireDate: `20${String(20 + ((i + k) % 6)).padStart(2, '0')}-0${1 + ((i + k) % 9)}-01`,
        gender: k % 2 ? 'FEMALE' : 'MALE',
      }),
    ),
  );
}

// 4. Rôle de lecture NON privilégié (sans MFA) et compte de test
const role = await admin.send('POST', '/api/v1/iam/roles', {
  code: `PERF_LECTURE_${suffix.toUpperCase()}`,
  labels: { fr: 'Test de charge (lecture)' },
  permissions: [
    'employee.record:read',
    'report.definition:manage',
    'report.shared:read',
    'analytics.dashboard:read',
  ],
});
const userEmail = `lecteur@${slug}.ghr.local`;
const invited = await admin.send('POST', '/api/v1/iam/users', {
  email: userEmail,
  displayName: 'Lecteur test de charge',
});
await accept(userEmail);
await admin.send('POST', `/api/v1/iam/users/${invited.userId}/assignments`, {
  roleId: role.id,
  validFrom: today,
  scopes: [{ type: 'TENANT' }],
});

const file = join(root, 'infra/secrets/perf-account.json');
mkdirSync(join(root, 'infra/secrets'), { recursive: true });
writeFileSync(
  file,
  JSON.stringify({ GHR_TENANT: slug, GHR_EMAIL: userEmail, GHR_PASSWORD: PASSWORD }, null, 2),
  { mode: 0o600 },
);
console.log(`Client « ${slug} » : ${people} collaborateurs ; compte de test dans ${file}`);
