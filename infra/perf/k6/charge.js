// Test de charge k6 (ADR-080) sur la pile complète (Caddy → web / API → PostgreSQL, Redis).
//
//   docker run --rm -i --network global-hr-platform_internal \
//     -e GHR_BASE_URL=http://api:4000 -e GHR_TENANT=perf -e GHR_EMAIL=… -e GHR_PASSWORD=… \
//     [-e GHR_TOTP_SECRET=…] [-e GHR_PROFILE=charge|pointe|endurance] \
//     grafana/k6:1.2.0 run - < infra/perf/k6/charge.js
//
// Compte dédié au test (lecture des dossiers, rapports, tableau de bord), d'un client de test
// (infra/perf/prepare.mjs). Passer par Caddy en HTTPS : les cookies de session sont « Secure ».
// Seuils BLOQUANTS : le test échoue si un objectif de temps de réponse ou d'erreurs est dépassé.
import { check, group, sleep } from 'k6';
import crypto from 'k6/crypto';
import encoding from 'k6/encoding';
import http from 'k6/http';

const BASE = __ENV.GHR_BASE_URL || 'https://hr.localhost';
const PROFILES = {
  // Utilisation normale : 20 utilisateurs simultanés pendant 3 minutes
  charge: {
    stages: [
      { duration: '30s', target: 20 },
      { duration: '3m', target: 20 },
      { duration: '30s', target: 0 },
    ],
  },
  // Pointe (clôture de paie, campagne d'entretiens) : 60 utilisateurs
  pointe: {
    stages: [
      { duration: '30s', target: 60 },
      { duration: '2m', target: 60 },
      { duration: '30s', target: 0 },
    ],
  },
  // Endurance : fuites mémoire, connexions qui ne se libèrent pas
  endurance: { stages: [{ duration: '30m', target: 15 }] },
};

export const options = {
  ...PROFILES[__ENV.GHR_PROFILE || 'charge'],
  insecureSkipTLSVerify: true,
  // Session gardée d'une itération à l'autre (connexion une fois par utilisateur virtuel)
  noCookiesReset: true,
  thresholds: {
    http_req_failed: ['rate<0.01'],
    'http_req_duration{name:employees}': ['p(95)<500'],
    'http_req_duration{name:employee}': ['p(95)<400'],
    'http_req_duration{name:report}': ['p(95)<1000'],
    'http_req_duration{name:analytics}': ['p(95)<3000'],
    checks: ['rate>0.99'],
  },
};

/** Code TOTP (RFC 6238, SHA-1, 30 s, 6 chiffres) à partir d'un secret base32 */
function totp(secretBase32) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const c of secretBase32.replace(/=+$/, '').toUpperCase()) {
    bits += alphabet.indexOf(c).toString(2).padStart(5, '0');
  }
  const key = new Uint8Array(Math.floor(bits.length / 8));
  for (let i = 0; i < key.length; i++) key[i] = parseInt(bits.slice(i * 8, i * 8 + 8), 2);
  const counter = new Uint8Array(8);
  let t = Math.floor(Date.now() / 1000 / 30);
  for (let i = 7; i >= 0; i--) {
    counter[i] = t & 0xff;
    t = Math.floor(t / 256);
  }
  const mac = new Uint8Array(
    encoding.b64decode(crypto.hmac('sha1', key.buffer, counter.buffer, 'base64'), 'std'),
  );
  const offset = mac[mac.length - 1] & 0x0f;
  const code =
    (((mac[offset] & 0x7f) << 24) |
      (mac[offset + 1] << 16) |
      (mac[offset + 2] << 8) |
      mac[offset + 3]) %
    1_000_000;
  return String(code).padStart(6, '0');
}

/** Connexion (une par utilisateur virtuel) : cookies de session gardés par k6 */
function signIn() {
  const login = http.post(
    `${BASE}/api/v1/auth/login`,
    JSON.stringify({
      tenant: __ENV.GHR_TENANT,
      email: __ENV.GHR_EMAIL,
      password: __ENV.GHR_PASSWORD,
    }),
    { headers: { 'Content-Type': 'application/json' }, tags: { name: 'login' } },
  );
  check(login, { 'connexion acceptée': (r) => r.status === 200 });
  if (login.json('step') === 'MFA_VERIFY') {
    const verify = http.post(
      `${BASE}/api/v1/auth/mfa/verify`,
      JSON.stringify({
        challengeToken: login.json('challengeToken'),
        code: totp(__ENV.GHR_TOTP_SECRET),
      }),
      { headers: { 'Content-Type': 'application/json' }, tags: { name: 'login' } },
    );
    check(verify, { 'MFA acceptée': (r) => r.status === 200 });
  }
  const csrf = http.cookieJar().cookiesForURL(`${BASE}/api/`)['ghr_tcsrf']?.[0];
  return { 'X-CSRF-Token': csrf ?? '' };
}

let headers;
export default function () {
  if (!headers) headers = signIn();
  const month = new Date().toISOString().slice(0, 7);
  const from = new Date(Date.now() - 330 * 86_400_000).toISOString().slice(0, 7);

  group('Dossiers', () => {
    const list = http.get(`${BASE}/api/v1/employees?limit=50`, { tags: { name: 'employees' } });
    check(list, { 'liste 200': (r) => r.status === 200 });
    const ids = (list.json('data') || []).map((e) => e.id);
    if (ids.length) {
      const one = ids[Math.floor(Math.random() * ids.length)];
      const detail = http.get(`${BASE}/api/v1/employees/${one}`, { tags: { name: 'employee' } });
      check(detail, { 'fiche 200': (r) => r.status === 200 });
    }
  });
  sleep(1);

  group('Rapport', () => {
    const res = http.post(
      `${BASE}/api/v1/reports/preview`,
      JSON.stringify({
        definition: {
          dataset: 'EMPLOYEES',
          mode: 'SUMMARY',
          groupBy: ['COMPANY', 'CONTRACT_TYPE'],
          measures: [{ field: '*', fn: 'COUNT' }],
        },
      }),
      { headers: { ...headers, 'Content-Type': 'application/json' }, tags: { name: 'report' } },
    );
    check(res, { 'rapport 200': (r) => r.status === 200 });
  });
  sleep(1);

  if (Math.random() < 0.3) {
    group('Tableau de bord', () => {
      const res = http.post(
        `${BASE}/api/v1/analytics/module`,
        JSON.stringify({ tab: 'PEOPLE', range: { from, to: month } }),
        {
          headers: { ...headers, 'Content-Type': 'application/json' },
          tags: { name: 'analytics' },
        },
      );
      check(res, { 'tableau 200': (r) => r.status === 200 });
    });
  }
  sleep(2);
}
