/**
 * Documents RH et photo (T5-09, ADR-055) : types réels contrôlés, contenu actif refusé,
 * antivirus avant tout stockage, chiffrement côté application, lecture selon la
 * confidentialité du document (C1 / C2 / C3, ré-authentification pour C3), audit, échéances,
 * photo ré-encodée sans métadonnées, isolation entre clients, panne du stockage.
 */
import 'reflect-metadata';
import { ErrorCode, TENANT_COOKIES } from '@ghr/contracts';
import { type PrismaClient, createPrismaClient, runInTenantContext } from '@ghr/database';
import type { NestExpressApplication } from '@nestjs/platform-express';
import jpeg from 'jpeg-js';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/bootstrap/create-app.js';
import { AntivirusScanner } from '../src/core/files/antivirus.js';
import { AccessTokenService } from '../src/core/security/access-token.js';
import {
  EICAR,
  type FakeClamd,
  type FakeS3,
  samplePdf,
  startFakeClamd,
  startFakeS3,
} from '@ghr/server-kit/testing';
import { Browser, createPlatformAccount, enrollAndSignIn, platformDb } from './platform-helpers.js';
import {
  addDays,
  assign,
  createRole,
  inviteAndActivate,
  tenantSignIn,
  tenantWithAdmin,
} from './tenant-helpers.js';
import { testConfig } from './test-config.js';

let app: NestExpressApplication;
let superadmin: Browser;
let s3: FakeS3;
let clamd: FakeClamd;
let owner: PrismaClient;
const platform = platformDb();
const O = '/api/v1/organization';
const E = '/api/v1/employees';
const T = '/api/v1/employee-settings/document-types';
const L = (fr: string) => ({ fr });

const json = (res: request.Response) =>
  (Buffer.isBuffer(res.body) ? JSON.parse(res.body.toString('utf8')) : res.body) as {
    code?: string;
    documents: {
      id: string;
      title: string;
      confidentiality: string;
      file: { scanStatus: string };
    }[];
    photoId: string | null;
    errors?: { path: string }[];
  };
const upload = (
  b: Browser,
  employeeId: string,
  query: Record<string, string>,
  bytes: Buffer,
  name = 'contrat.pdf',
) =>
  b.binary('post', `${E}/${employeeId}/documents?${new URLSearchParams(query)}`, bytes, {
    'X-File-Name': encodeURIComponent(name),
  });

beforeAll(async () => {
  [s3, clamd] = await Promise.all([startFakeS3(), startFakeClamd()]);
  app = await createApp(
    testConfig({
      STORAGE_S3_ENDPOINT: s3.endpoint,
      STORAGE_S3_ACCESS_KEY: 'test-access',
      STORAGE_S3_SECRET_KEY: 'test-secret',
      STORAGE_S3_BUCKET: 'ghr-test',
      ANTIVIRUS_MODE: 'clamav',
      CLAMAV_PORT: String(clamd.port),
      FILE_MAX_SIZE_MB: '1',
    }),
  );
  await app.init();
  owner = createPrismaClient({
    connectionString: process.env['TEST_DATABASE_MIGRATION_URL'] ?? '',
    poolMax: 2,
  });
  superadmin = new Browser(app);
  await enrollAndSignIn(superadmin, await createPlatformAccount(platform));
});

afterAll(async () => {
  await app.close();
  await Promise.all([s3.close(), clamd.close(), owner.$disconnect(), platform.$disconnect()]);
});

/** Client avec une société, trois types de document (C1 / C2 / C3 à expiration) et un dossier */
async function world() {
  const t = await tenantWithAdmin(app, superadmin);
  const company = (
    await t.browser
      .send('post', `${O}/companies`, {
        code: 'MA01',
        legalName: 'MA01 SA',
        countryCode: 'MA',
        currencyCode: 'MAD',
        timezone: 'UTC',
        validFrom: addDays(-400),
      })
      .expect(201)
  ).body.id as string;
  const type = async (code: string, level: string, requiresExpiry = false) =>
    (
      await t.browser
        .send('post', T, { code, labels: L(code), defaultConfidentiality: level, requiresExpiry })
        .expect(201)
    ).body.id as string;
  const types = {
    contract: await type('CONTRAT', 'C1'),
    diploma: await type('DIPLOME', 'C2'),
    medical: await type('MEDICAL', 'C3', true),
  };
  const employee = (
    await t.browser
      .send('post', E, {
        firstName: 'Salma',
        lastName: 'Test',
        companyId: company,
        hireDate: addDays(-100),
      })
      .expect(201)
  ).body.id as string;
  return { t, types, employee };
}

async function user(t: Awaited<ReturnType<typeof tenantWithAdmin>>, permissions: string[]) {
  const account = await inviteAndActivate(app, t.browser, t.slug);
  const role = await createRole(t.browser, permissions);
  await assign(t.browser, account.userId, role.id, [{ type: 'TENANT' }]);
  const session = new Browser(app);
  await tenantSignIn(session, account);
  return session;
}

const storedObjects = () => [...s3.objects.entries()];

describe('Dépôt et lecture', () => {
  it('stocke chiffré, restitue à l’identique en pièce jointe, journalise selon le niveau', async () => {
    const { t, types, employee } = await world();
    const content = samplePdf();
    const before = s3.objects.size;
    const res = await upload(
      t.browser,
      employee,
      { documentTypeId: types.contract, title: 'Contrat signé' },
      content,
      'contrat signé.pdf',
    ).expect(201);
    const [doc] = json(res).documents;
    expect(doc).toMatchObject({
      title: 'Contrat signé',
      confidentiality: 'C1',
      file: { scanStatus: 'CLEAN' },
    });
    expect(s3.objects.size).toBe(before + 1);
    // Le stockage ne voit jamais le document en clair
    const [, stored] = storedObjects().at(-1)!;
    expect(stored.includes(Buffer.from('%PDF'))).toBe(false);

    const download = await t.browser
      .binary('get', `${E}/${employee}/documents/${doc!.id}/content`)
      .expect(200);
    expect(download.body).toEqual(content);
    expect(download.headers['content-type']).toBe('application/pdf');
    expect(download.headers['content-disposition']).toBe(
      'attachment; filename="contrat sign_.pdf"; filename*=UTF-8\'\'contrat%20sign%C3%A9.pdf',
    );
    expect(download.headers['x-content-type-options']).toBe('nosniff');
    expect(download.headers['content-security-policy']).toContain('sandbox');
    expect(download.headers['cache-control']).toBe('no-store');

    // C2 : téléchargement journalisé ; C1 : non
    const diploma = json(
      await upload(
        t.browser,
        employee,
        { documentTypeId: types.diploma, title: 'Master' },
        samplePdf(),
      ).expect(201),
    ).documents.find((d) => d.title === 'Master')!;
    expect(diploma.confidentiality).toBe('C2');
    await t.browser.binary('get', `${E}/${employee}/documents/${diploma.id}/content`).expect(200);
    const audit = await t.browser
      .send('get', '/api/v1/audit/logs?action=employee.document_downloaded&limit=10')
      .expect(200);
    expect(audit.body.data).toHaveLength(1);
    expect(audit.body.data[0].afterData).toMatchObject({
      documentId: diploma.id,
      confidentiality: 'C2',
    });
  });

  it('refuse un type non autorisé, un PDF actif, un fichier trop gros ou non binaire', async () => {
    const { t, types, employee } = await world();
    const q = { documentTypeId: types.contract, title: 'X' };
    const rejected = async (res: Promise<request.Response>, status: number, code: string) => {
      const r = await res;
      expect(r.status, JSON.stringify(json(r))).toBe(status);
      expect(json(r).code).toBe(code);
    };
    const before = s3.objects.size;
    await rejected(
      upload(t.browser, employee, q, Buffer.from('<svg onload="alert(1)"/>'), 'x.pdf'),
      422,
      ErrorCode.FILE_REJECTED,
    );
    await rejected(
      upload(t.browser, employee, q, samplePdf('/OpenAction << /S /JavaScript /JS (x) >> ')),
      422,
      ErrorCode.FILE_REJECTED,
    );
    await rejected(
      upload(t.browser, employee, q, Buffer.concat([samplePdf(), Buffer.alloc(1_100_000)])),
      413,
      ErrorCode.PAYLOAD_TOO_LARGE,
    );
    const notBinary = await t.browser.send(
      'post',
      `${E}/${employee}/documents?${new URLSearchParams(q)}`,
      { content: 'x' },
    );
    expect(json(notBinary).code).toBe(ErrorCode.FILE_REJECTED);
    // Type à expiration obligatoire
    const missing = await upload(
      t.browser,
      employee,
      { documentTypeId: types.medical, title: 'Aptitude' },
      samplePdf(),
    );
    expect(missing.status).toBe(400);
    expect(json(missing).errors?.[0]?.path).toBe('expiresOn');
    expect(s3.objects.size).toBe(before);
  });

  it('ne stocke jamais un fichier infecté et journalise l’alerte', async () => {
    const { t, types, employee } = await world();
    const before = s3.objects.size;
    const scans = clamd.scans;
    const res = await upload(
      t.browser,
      employee,
      { documentTypeId: types.contract, title: 'Piégé' },
      samplePdf(`/Title (${EICAR}) `),
    );
    expect(res.status).toBe(422);
    expect(json(res).code).toBe(ErrorCode.FILE_INFECTED);
    expect(clamd.scans).toBe(scans + 1);
    expect(s3.objects.size).toBe(before);
    const detail = await t.browser.send('get', `${E}/${employee}`).expect(200);
    expect(detail.body.documents).toEqual([]);
    const audit = await t.browser
      .send('get', '/api/v1/audit/logs?action=employee.document_rejected_infected')
      .expect(200);
    expect(audit.body.data[0].afterData).toEqual({ signature: 'Eicar-Test-Signature' });
  });

  it('supprime le document et son objet', async () => {
    const { t, types, employee } = await world();
    const doc = json(
      await upload(
        t.browser,
        employee,
        { documentTypeId: types.contract, title: 'A retirer' },
        samplePdf(),
      ).expect(201),
    ).documents[0]!;
    const count = s3.objects.size;
    const res = await t.browser.send('delete', `${E}/${employee}/documents/${doc.id}`).expect(200);
    expect(res.body.documents).toEqual([]);
    expect(s3.objects.size).toBe(count - 1);
    await t.browser.binary('get', `${E}/${employee}/documents/${doc.id}/content`).expect(404);
  });
});

describe('Confidentialité (C1 / C2 / C3)', () => {
  it('filtre la liste et le téléchargement selon le niveau ; C3 exige une authentification récente', async () => {
    const { t, types, employee } = await world();
    const add = async (typeId: string, title: string, extra: Record<string, string> = {}) =>
      json(
        await upload(
          t.browser,
          employee,
          { documentTypeId: typeId, title, ...extra },
          samplePdf(),
        ).expect(201),
      ).documents.find((d) => d.title === title)!;
    const c1 = await add(types.contract, 'Contrat');
    const c3 = await add(types.medical, 'Aptitude', { expiresOn: addDays(20) });

    const reader = await user(t, ['employee.record:read']);
    const seen = await reader.send('get', `${E}/${employee}`).expect(200);
    expect(seen.body.documents.map((d: { id: string }) => d.id)).toEqual([c1.id]);
    await reader.binary('get', `${E}/${employee}/documents/${c3.id}/content`).expect(404);
    await reader.binary('get', `${E}/${employee}/documents/${c1.id}/content`).expect(200);
    // Échéances : l'expiration d'un document C3 n'apparaît qu'à qui peut le lire
    const deadlines = (s: Browser) =>
      s
        .send('get', `${E}/deadlines?days=60`)
        .then((r) =>
          (r.body as { kind: string; refId: string }[])
            .filter((d) => d.kind === 'DOCUMENT_EXPIRY')
            .map((d) => d.refId),
        );
    expect(await deadlines(reader)).toEqual([]);
    expect(await deadlines(t.browser)).toContain(c3.id);

    // Gestionnaire sans droit C3 : ne dépose ni ne voit de document C3
    const manager = await user(t, ['employee.record:read', 'employee.record:manage']);
    const denied = await upload(
      manager,
      employee,
      { documentTypeId: types.medical, title: 'Autre', expiresOn: addDays(30) },
      samplePdf(),
    );
    expect(denied.status).toBe(403);
    await manager.send('delete', `${E}/${employee}/documents/${c3.id}`).expect(404);

    // Lecteur C3 : authentification de plus de 5 minutes → REAUTH_REQUIRED
    const restricted = await user(t, ['employee.record:read', 'employee.record:read_restricted']);
    const sid = (
      await app.get(AccessTokenService).verifyTenant(restricted.jar.get(TENANT_COOKIES.access)!)
    ).sid;
    await runInTenantContext(owner, { tenantId: t.tenantId }, (tx) =>
      tx.userSession.update({
        where: { id: sid },
        data: { reauthenticatedAt: new Date(Date.now() - 11 * 60_000) },
      }),
    );
    const stale = await restricted.binary('get', `${E}/${employee}/documents/${c3.id}/content`);
    expect(stale.status).toBe(403);
    expect(json(stale).code).toBe(ErrorCode.REAUTH_REQUIRED);
    // …mais un document C1 reste accessible sans ré-authentification
    await restricted.binary('get', `${E}/${employee}/documents/${c1.id}/content`).expect(200);
  });
});

/** JPEG portant des métadonnées EXIF (position GPS fictive) */
function photoWithExif(): Buffer {
  const data = Buffer.alloc(64 * 48 * 4, 120);
  const plain = Buffer.from(jpeg.encode({ width: 64, height: 48, data }, 90).data);
  const payload = Buffer.from('Exif\u0000\u0000GPSLatitude=33.57', 'latin1');
  const app1 = Buffer.alloc(4);
  app1.writeUInt16BE(0xffe1, 0);
  app1.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([plain.subarray(0, 2), app1, payload, plain.subarray(2)]);
}

describe('Photo', () => {
  it('ré-encode sans métadonnées, remplace l’ancienne et la supprime', async () => {
    const { t, employee } = await world();
    const first = json(
      await t.browser.binary('put', `${E}/${employee}/photo`, photoWithExif()).expect(200),
    );
    expect(first.photoId).toBeTruthy();
    const got = await t.browser.binary('get', `${E}/${employee}/photo`).expect(200);
    expect(got.headers['content-type']).toBe('image/jpeg');
    expect(got.headers['content-disposition']).toMatch(/^inline;/);
    expect((got.body as Buffer).includes(Buffer.from('GPSLatitude'))).toBe(false);
    expect(jpeg.decode(got.body as Buffer).width).toBe(64);

    const count = s3.objects.size;
    const second = json(
      await t.browser.binary('put', `${E}/${employee}/photo`, photoWithExif()).expect(200),
    );
    expect(second.photoId).not.toBe(first.photoId);
    expect(s3.objects.size).toBe(count); // l'ancienne est purgée
    await t.browser.binary('put', `${E}/${employee}/photo`, samplePdf()).expect(422);

    const reader = await user(t, ['employee.record:read']);
    await reader.binary('get', `${E}/${employee}/photo`).expect(200);
    await reader.binary('put', `${E}/${employee}/photo`, photoWithExif()).expect(403);

    const removed = await t.browser.send('delete', `${E}/${employee}/photo`).expect(200);
    expect(removed.body.photoId).toBeNull();
    expect(s3.objects.size).toBe(count - 1);
    await t.browser.binary('get', `${E}/${employee}/photo`).expect(404);
  });
});

describe('Pannes et isolation', () => {
  it('refuse proprement le dépôt si le stockage est indisponible, sans métadonnée orpheline', async () => {
    const { t, types, employee } = await world();
    s3.failing = true;
    try {
      const res = await upload(
        t.browser,
        employee,
        { documentTypeId: types.contract, title: 'X' },
        samplePdf(),
      );
      expect(res.status).toBe(503);
      expect(json(res).code).toBe(ErrorCode.SERVICE_UNAVAILABLE);
    } finally {
      s3.failing = false;
    }
    expect((await t.browser.send('get', `${E}/${employee}`).expect(200)).body.documents).toEqual(
      [],
    );
    const ready = await new Browser(app).send('get', '/api/health/ready');
    expect(ready.body.checks).toMatchObject({
      storage: { status: 'up' },
      antivirus: { status: 'up' },
    });
  });

  it('échoue fermé si l’antivirus est injoignable ; marque « non analysé » s’il est désactivé', async () => {
    const down = new AntivirusScanner({
      mode: 'clamav',
      host: '127.0.0.1',
      port: 1,
      timeoutMs: 2000,
    });
    await expect(down.scan(samplePdf())).rejects.toMatchObject({
      code: ErrorCode.SERVICE_UNAVAILABLE,
    });
    expect(await down.ping()).toBe(false);
    const disabled = new AntivirusScanner({ mode: 'disabled', host: '', port: 1, timeoutMs: 1000 });
    expect(await disabled.scan(Buffer.from(EICAR))).toBe('NOT_SCANNED');
  });

  it('une session d’un autre client ne lit ni ne modifie rien (ISO-05)', async () => {
    const A = await world();
    const B = await world();
    const doc = json(
      await upload(
        A.t.browser,
        A.employee,
        { documentTypeId: A.types.contract, title: 'Secret' },
        samplePdf(),
      ).expect(201),
    ).documents[0]!;
    await A.t.browser.binary('put', `${E}/${A.employee}/photo`, photoWithExif()).expect(200);
    for (const res of [
      B.t.browser.binary('get', `${E}/${A.employee}/documents/${doc.id}/content`),
      B.t.browser.binary('get', `${E}/${A.employee}/photo`),
      B.t.browser.send('delete', `${E}/${A.employee}/documents/${doc.id}`),
      B.t.browser.send('delete', `${E}/${A.employee}/photo`),
      B.t.browser.binary('put', `${E}/${A.employee}/photo`, photoWithExif()),
      upload(
        B.t.browser,
        A.employee,
        { documentTypeId: B.types.contract, title: 'Intrus' },
        samplePdf(),
      ),
      B.t.browser.send('patch', `${T}/${A.types.contract}`, { isActive: false }),
    ]) {
      expect((await res).status).toBe(404);
    }
    const bTypes = await B.t.browser.send('get', T).expect(200);
    expect(bTypes.body.map((x: { id: string }) => x.id)).not.toContain(A.types.contract);
    const detail = await A.t.browser.send('get', `${E}/${A.employee}`).expect(200);
    expect(detail.body.documents).toHaveLength(1);
    expect(detail.body.photoId).toBeTruthy();
  });
});
