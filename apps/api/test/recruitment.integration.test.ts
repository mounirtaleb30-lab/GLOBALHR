/**
 * Recrutement (ADR-072) avec les RÔLES SYSTÈME : manager demandeur (demande d'ouverture,
 * suivi du pipeline en lecture), DRH (validation, paramétrage, conversion), recruteur (offres,
 * CVthèque, pipeline, entretiens, propositions), intervenant sans rôle (évaluation), auditeur
 * (lecture des demandes). Page carrière publique (consentement, dépôt du CV à jeton), e-mails
 * aux candidats, protection des données (anonymisation, échéance), isolation et licence.
 */
import 'reflect-metadata';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ErrorCode } from '@ghr/contracts';
import { createPrismaClient, runInTenantContext } from '@ghr/database';
import type { NestExpressApplication } from '@nestjs/platform-express';
import {
  EICAR,
  type FakeClamd,
  type FakeS3,
  samplePdf,
  startFakeClamd,
  startFakeS3,
} from '@ghr/server-kit/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/bootstrap/create-app.js';
import { RecruitmentRunner } from '../src/modules/recruitment/recruitment-runner.js';
import { MailRunner } from '../src/modules/notifications/index.js';
import { fileMailbox, mailsTo } from './mail-helpers.js';
import { Browser, createPlatformAccount, enrollAndSignIn, platformDb } from './platform-helpers.js';
import {
  addDays,
  assign,
  inviteAndActivate,
  tenantSignIn,
  tenantWithAdmin,
  useMailbox,
} from './tenant-helpers.js';
import { testConfig } from './test-config.js';

const R = '/api/v1/recruitment';
const C = '/api/v1/careers';
const W = '/api/v1/workflow';
const E = '/api/v1/employees';
const fr = (v: string) => ({ fr: v });

let app: NestExpressApplication;
let superadmin: Browser;
let s3: FakeS3;
let clamd: FakeClamd;
const dir = mkdtempSync(join(tmpdir(), 'ghr-rec-mail-'));
const platform = platformDb();
const owner = createPrismaClient({
  connectionString: process.env['TEST_DATABASE_MIGRATION_URL'] ?? '',
  poolMax: 2,
});

const rule = (res: { body: { code?: string; errors?: { code: string }[] } }) =>
  res.body.code === ErrorCode.RECRUITMENT_VIOLATION ? res.body.errors?.[0]?.code : res.body.code;

/** Règle d'une réponse d'erreur reçue en binaire (Browser.binary) */
const binaryRule = (res: { body: Buffer }) =>
  rule({
    body: JSON.parse(res.body.toString('utf8')) as { code?: string; errors?: { code: string }[] },
  });

type Session = { session: Browser; userId: string };
let w: Awaited<ReturnType<typeof world>>;

async function approvalWorkflow(admin: Browser, subjectType: string, code: string) {
  const id = (
    await admin
      .send('post', `${W}/definitions`, { code, labels: fr(code), subjectType })
      .expect(201)
  ).body.id as string;
  await admin
    .send('put', `${W}/definitions/${id}/draft`, {
      graph: {
        nodes: [
          { key: 'start', type: 'start', labels: fr('Début') },
          {
            key: 'drh',
            type: 'approval',
            labels: fr('DRH'),
            approvers: [{ type: 'ROLE', roleCode: 'HR_DIRECTOR' }],
            mode: 'ANY',
          },
          { key: 'ok', type: 'end', result: 'APPROVED', labels: fr('OK') },
          { key: 'ko', type: 'end', result: 'REJECTED', labels: fr('KO') },
        ],
        transitions: [
          { from: 'start', to: 'drh' },
          { from: 'drh', to: 'ok', outcome: 'APPROVED' },
          { from: 'drh', to: 'ko', outcome: 'REJECTED' },
        ],
      },
    })
    .expect(200);
  await admin.send('post', `${W}/definitions/${id}/publish`).expect(200);
  await admin.send('patch', `${W}/definitions/${id}`, { isActive: true }).expect(200);
}

/** Décision du DRH sur la tâche ouverte dont le résumé contient `summary` */
async function decide(hr: Browser, summary: string, decision: 'APPROVE' | 'REJECT') {
  const tasks = (await hr.send('get', `${W}/tasks`).expect(200)).body.data as {
    id: string;
    status: string;
    subjectSummary: string;
  }[];
  const task = tasks.find((t) => t.status === 'OPEN' && t.subjectSummary.includes(summary));
  expect(task).toBeDefined();
  await hr.send('post', `${W}/tasks/${task!.id}/decision`, { decision }).expect(200);
}

async function world() {
  const t = await tenantWithAdmin(app, superadmin, { modules: ['recruitment'] });
  const company = (
    await t.browser
      .send('post', '/api/v1/organization/companies', {
        code: 'MA01',
        legalName: 'Atlas SA',
        countryCode: 'MA',
        currencyCode: 'MAD',
        timezone: 'UTC',
        validFrom: '2019-01-01',
      })
      .expect(201)
  ).body.id as string;
  const contractType = (
    await t.browser
      .send('post', '/api/v1/employee-settings/contract-types', {
        code: 'CDI',
        labels: fr('CDI'),
        isFixedTerm: false,
      })
      .expect(201)
  ).body.id as string;
  const sara = (
    await t.browser
      .send('post', E, {
        firstName: 'Sara',
        lastName: 'Manager',
        companyId: company,
        hireDate: '2020-01-01',
      })
      .expect(201)
  ).body as { id: string };
  const roles = (await t.browser.send('get', '/api/v1/iam/roles').expect(200)).body as {
    id: string;
    code: string;
  }[];
  const user = async (role: string | null, scopes: object[], linkTo?: string): Promise<Session> => {
    const account = await inviteAndActivate(app, t.browser, t.slug);
    if (role)
      await assign(t.browser, account.userId, roles.find((r) => r.code === role)!.id, scopes);
    if (linkTo)
      await t.browser.send('patch', `${E}/${linkTo}`, { userId: account.userId }).expect(200);
    const session = new Browser(app);
    await tenantSignIn(session, account);
    return { session, userId: account.userId };
  };
  const hr = await user('HR_DIRECTOR', [{ type: 'TENANT' }]);
  const recruiter = await user('RECRUITER', [{ type: 'TENANT' }]);
  const saraUser = await user('MANAGER', [{ type: 'MANAGED_DIRECT' }], sara.id);
  const interviewer = await user(null, []);
  const auditor = await user('AUDITOR', [{ type: 'TENANT' }]);
  return { t, company, contractType, hr, recruiter, saraUser, interviewer, auditor };
}

beforeAll(async () => {
  [s3, clamd] = await Promise.all([startFakeS3(), startFakeClamd()]);
  app = await createApp(
    testConfig({
      MAIL_TRANSPORT: 'file',
      MAIL_FILE_DIR: dir,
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
  useMailbox(fileMailbox(app, dir, platform));
  superadmin = new Browser(app);
  await enrollAndSignIn(superadmin, await createPlatformAccount(platform));
  w = await world();
}, 240_000);

afterAll(async () => {
  useMailbox(null);
  await app.close();
  await Promise.all([s3.close(), clamd.close(), platform.$disconnect(), owner.$disconnect()]);
});

// État partagé par les scénarios (exécutés dans l'ordre)
const s = {} as {
  requisition: string;
  opening: string;
  publicApp: string;
  manualApp: string;
  manualCandidate: string;
  publicCandidate: string;
  interview: string;
};
const anonymous = () => new Browser(app);
const sendMails = () => app.get(MailRunner).processTenant(w.t.tenantId);

describe('Recrutement', () => {
  it('demande d’ouverture : circuit exigé, validée par le DRH, jamais par le demandeur', async () => {
    const sara = w.saraUser.session;
    const input = {
      title: 'Développeur full stack',
      companyId: w.company,
      reason: 'CREATION',
      headcount: 2,
      contractTypeId: w.contractType,
      salaryMin: 12000,
      salaryMax: 18000,
      justification: 'Nouveau projet de paie',
    };
    expect(rule(await sara.send('post', `${R}/requisitions`, input).expect(422))).toBe(
      'APPROVAL_REQUIRED',
    );
    await approvalWorkflow(w.t.browser, 'JOB_REQUISITION', 'OUVERTURE');
    await approvalWorkflow(w.t.browser, 'JOB_OFFER', 'PROPOSITION');
    // Fourchette inversée ; l'auditeur ne dépose pas de demande
    await sara.send('post', `${R}/requisitions`, { ...input, salaryMin: 20000 }).expect(400);
    await w.auditor.session.send('post', `${R}/requisitions`, input).expect(403);

    const created = (await sara.send('post', `${R}/requisitions`, input).expect(201)).body;
    expect(created).toMatchObject({
      reference: expect.stringMatching(/^REQ-\d{4}-0001$/),
      status: 'PENDING_APPROVAL',
      company: { currencyCode: 'MAD' },
      canCancel: true,
      canOpen: false,
    });
    s.requisition = created.id;
    // Le recruteur ne peut pas ouvrir d'offre avant l'approbation
    expect(
      rule(
        await w.recruiter.session
          .send('post', `${R}/openings`, {
            requisitionId: s.requisition,
            title: 'Développeur',
            description: 'Rejoignez notre équipe produit.',
          })
          .expect(409),
      ),
    ).toBe('REQUISITION_NOT_APPROVED');
    // Une seconde demande, retirée par la demandeuse (circuit annulé)
    const other = (
      await sara.send('post', `${R}/requisitions`, { ...input, title: 'Stagiaire' }).expect(201)
    ).body;
    expect(other.reference).toMatch(/-0002$/);
    await w.recruiter.session.send('post', `${R}/requisitions/${other.id}/cancel`).expect(403);
    expect(
      (await sara.send('post', `${R}/requisitions/${other.id}/cancel`).expect(200)).body.status,
    ).toBe('CANCELLED');

    await decide(w.hr.session, created.reference, 'APPROVE');
    const mine = (await sara.send('get', `${R}/requisitions`).expect(200)).body as {
      id: string;
      status: string;
    }[];
    expect(mine.find((r) => r.id === s.requisition)?.status).toBe('APPROVED');
    const notices = (await sara.send('get', '/api/v1/account/notifications').expect(200)).body
      .data as { eventType: string }[];
    expect(notices.map((n) => n.eventType)).toContain('recruitment.requisition_decided');
    // Lecture de toutes les demandes : auditeur oui ; un salarié sans rôle ne voit rien
    expect(
      (await w.auditor.session.send('get', `${R}/requisitions?scope=all`).expect(200)).body,
    ).toHaveLength(2);
    expect(
      (await w.interviewer.session.send('get', `${R}/requisitions?scope=all`).expect(200)).body,
    ).toHaveLength(0);
    await w.interviewer.session.send('get', `${R}/requisitions/${s.requisition}`).expect(404);
  });

  it('offre publiée sur la page carrière ; candidature en ligne, consentement, CV à jeton', async () => {
    const rec = w.recruiter.session;
    const opening = (
      await rec
        .send('post', `${R}/openings`, {
          requisitionId: s.requisition,
          title: 'Développeur full stack',
          description: 'Rejoignez notre équipe produit à Casablanca.',
          location: 'Casablanca',
          contractLabel: 'CDI',
        })
        .expect(201)
    ).body;
    expect(opening).toMatchObject({ status: 'DRAFT', reference: expect.stringMatching(/^OFF-/) });
    expect(opening.stages.map((x: { code: string }) => x.code)).toEqual([
      'SCREENING',
      'HR_INTERVIEW',
      'MANAGER_INTERVIEW',
      'OFFER',
      'HIRED',
    ]);
    s.opening = opening.id;
    await w.saraUser.session.send('post', `${R}/openings/${s.opening}/publish`).expect(403);
    await rec.send('post', `${R}/openings/${s.opening}/publish`).expect(200);

    // Page carrière désactivée par défaut
    await anonymous().send('get', `${C}/${w.t.slug}`).expect(404);
    await w.recruiter.session.send('put', `${R}/settings`, { careersEnabled: true }).expect(403);
    // Pipeline invalide refusé
    await w.hr.session
      .send('put', `${R}/settings`, {
        stages: [{ code: 'ONLY', kind: 'SCREENING', labels: fr('Seule') }],
      })
      .expect(400);
    await w.hr.session
      .send('put', `${R}/settings`, { careersEnabled: true, careersIntro: fr('Bienvenue') })
      .expect(200);
    const page = (await anonymous().send('get', `${C}/${w.t.slug}`).expect(200)).body;
    expect(page).toMatchObject({ intro: { fr: 'Bienvenue' } });
    expect(page.openings).toEqual([
      expect.objectContaining({
        id: s.opening,
        title: 'Développeur full stack',
        company: 'Atlas SA',
      }),
    ]);
    // Aucune donnée interne exposée
    expect(JSON.stringify(page)).not.toMatch(/18000|requisition|Sara/);
    await anonymous().send('get', `${C}/${w.t.slug}/openings/${s.opening}`).expect(200);

    const apply = (body: object) =>
      anonymous().send('post', `${C}/${w.t.slug}/openings/${s.opening}/apply`, body);
    const candidate = {
      firstName: 'Yasmine',
      lastName: 'Alaoui',
      email: `yasmine.${Date.now()}@example.test`,
      coverLetter: 'Motivée par votre projet.',
      consent: true,
    };
    await apply({ ...candidate, consent: false }).expect(400);
    await apply({ ...candidate, website: 'http://spam' }).expect(400);
    const token = (await apply(candidate).expect(201)).body.uploadToken as string;
    expect(token).toMatch(/^[\w-]{40,}$/);
    // Candidature en double : même réponse (jeton sans effet), rien n'est révélé
    const dup = (await apply(candidate).expect(201)).body.uploadToken as string;
    const cv = (t: string, bytes: Buffer) =>
      anonymous().binary('put', `${C}/${w.t.slug}/cv`, bytes, {
        'X-Upload-Token': t,
        'X-File-Name': encodeURIComponent('cv yasmine.pdf'),
      });
    expect(binaryRule(await cv(dup, samplePdf()).expect(410))).toBe('UPLOAD_EXPIRED');
    // Contenu actif ou infecté refusé, rien n'est stocké (jeton conservé)
    await cv(token, samplePdf('/JavaScript (x)')).expect(422);
    await cv(token, Buffer.from(EICAR)).expect(422);
    await cv(token, samplePdf()).expect(204);
    expect(binaryRule(await cv(token, samplePdf()).expect(410))).toBe('UPLOAD_EXPIRED');

    // Accusé de réception envoyé au candidat
    await sendMails();
    expect(mailsTo(dir, candidate.email)).toHaveLength(1);

    const pipeline = (await rec.send('get', `${R}/openings/${s.opening}/pipeline`).expect(200))
      .body;
    expect(pipeline).toEqual([
      expect.objectContaining({
        candidate: expect.objectContaining({ name: 'Yasmine Alaoui' }),
        stage: 'SCREENING',
        source: 'CAREERS_PAGE',
        status: 'ACTIVE',
      }),
    ]);
    s.publicApp = pipeline[0].id;
    s.publicCandidate = pipeline[0].candidate.id;
    const detail = (await rec.send('get', `${R}/candidates/${s.publicCandidate}`).expect(200)).body;
    expect(detail).toMatchObject({
      hasCv: true,
      cvName: 'cv yasmine.pdf',
      consentAt: expect.any(String),
    });
    // Le CV est chiffré dans le stockage
    expect([...s3.objects.values()].some((o) => o.includes(Buffer.from('%PDF')))).toBe(false);
  });

  it('CVthèque : saisie RH dédoublonnée, pipeline, entretiens et évaluations définitives', async () => {
    const rec = w.recruiter.session;
    const input = {
      firstName: 'Omar',
      lastName: 'Bennani',
      email: `omar.${Date.now()}@example.test`,
      phone: '+212 600 000 000',
      source: 'JOB_BOARD',
      consent: true,
      openingId: s.opening,
    };
    expect(
      rule(await rec.send('post', `${R}/candidates`, { ...input, consent: false }).expect(422)),
    ).toBe('CONSENT_REQUIRED');
    const omar = (await rec.send('post', `${R}/candidates`, input).expect(201)).body;
    expect(omar.applications).toHaveLength(1);
    s.manualCandidate = omar.id;
    s.manualApp = omar.applications[0].id;
    // Même e-mail : candidat repris, candidature en double refusée
    expect(rule(await rec.send('post', `${R}/candidates`, input).expect(409))).toBe(
      'ALREADY_APPLIED',
    );
    const search = (await rec.send('get', `${R}/candidates?q=bennani`).expect(200)).body;
    expect(search.map((c: { id: string }) => c.id)).toEqual([omar.id]);
    await w.saraUser.session.send('get', `${R}/candidates`).expect(403);
    await rec.binary('put', `${R}/candidates/${omar.id}/cv`, samplePdf()).expect(200);

    // Étapes : « embauché » réservé à la conversion
    expect(
      rule(
        await rec
          .send('post', `${R}/applications/${s.manualApp}/move`, { stage: 'HIRED' })
          .expect(422),
      ),
    ).toBe('STAGE_UNKNOWN');
    await w.saraUser.session
      .send('post', `${R}/applications/${s.manualApp}/move`, { stage: 'HR_INTERVIEW' })
      .expect(403);
    const moved = (
      await rec
        .send('post', `${R}/applications/${s.manualApp}/move`, {
          stage: 'HR_INTERVIEW',
          comment: 'Bon profil',
        })
        .expect(200)
    ).body;
    expect(moved).toMatchObject({ stage: 'HR_INTERVIEW', canManage: true });
    expect(moved.events.map((e: { kind: string }) => e.kind)).toEqual(['APPLIED', 'MOVED']);

    // L'intervenant ne voit rien avant d'être convié
    await w.interviewer.session.send('get', `${R}/applications/${s.manualApp}`).expect(404);
    await w.interviewer.session.send('get', `${R}/candidates/${omar.id}/cv`).expect(404);
    const scheduled = (
      await rec
        .send('post', `${R}/applications/${s.manualApp}/interviews`, {
          stage: 'HR_INTERVIEW',
          scheduledAt: new Date(Date.now() + 86_400_000).toISOString(),
          durationMinutes: 45,
          location: 'Salle Atlas',
          interviewerUserIds: [w.interviewer.userId, w.saraUser.userId],
        })
        .expect(201)
    ).body;
    s.interview = scheduled.interviews[0].id;
    const notices = (
      await w.interviewer.session.send('get', '/api/v1/account/notifications').expect(200)
    ).body.data as { eventType: string; link: string }[];
    expect(notices[0]).toMatchObject({
      eventType: 'recruitment.interview_scheduled',
      link: `/app/recruitment/applications/${s.manualApp}`,
    });
    const mine = (await w.interviewer.session.send('get', `${R}/interviews/mine`).expect(200)).body;
    expect(mine).toEqual([
      expect.objectContaining({
        id: s.interview,
        candidateName: 'Omar Bennani',
        canEvaluate: true,
      }),
    ]);
    // L'intervenant consulte la candidature (sans proposition) et le CV ; il ne la modifie pas
    const seen = (
      await w.interviewer.session.send('get', `${R}/applications/${s.manualApp}`).expect(200)
    ).body;
    expect(seen).toMatchObject({ canManage: false, offer: null });
    const file = await w.interviewer.session
      .binary('get', `${R}/candidates/${omar.id}/cv`)
      .expect(200);
    expect(file.body.subarray(0, 4).toString()).toBe('%PDF');
    await w.interviewer.session
      .send('post', `${R}/applications/${s.manualApp}/move`, { stage: 'OFFER' })
      .expect(403);
    await w.auditor.session.send('get', `${R}/applications/${s.manualApp}`).expect(404);

    // Évaluation : toute la grille ; recruteur non convié refusé ; une seule fois
    const evaluation = {
      ratings: { skills: 4, experience: 3, motivation: 5, fit: 4 },
      recommendation: 'YES',
      comment: 'Solide',
    };
    expect(
      rule(
        await w.interviewer.session
          .send('post', `${R}/interviews/${s.interview}/evaluation`, {
            ...evaluation,
            ratings: { skills: 4 },
          })
          .expect(422),
      ),
    ).toBe('SETTINGS_INVALID');
    expect(
      rule(
        await rec.send('post', `${R}/interviews/${s.interview}/evaluation`, evaluation).expect(403),
      ),
    ).toBe('NOT_INTERVIEWER');
    await w.interviewer.session
      .send('post', `${R}/interviews/${s.interview}/evaluation`, evaluation)
      .expect(201);
    await w.interviewer.session
      .send('post', `${R}/interviews/${s.interview}/evaluation`, evaluation)
      .expect(409);
    const done = (
      await w.saraUser.session
        .send('post', `${R}/interviews/${s.interview}/evaluation`, {
          ratings: { skills: 5, experience: 4, motivation: 4, fit: 5 },
          recommendation: 'STRONG_YES',
        })
        .expect(201)
    ).body;
    expect(done.interviews[0].status).toBe('DONE');
    expect(done).toMatchObject({
      score: 4.3,
      evaluations: 2,
      recommendations: { YES: 1, STRONG_YES: 1 },
    });
    // La demandeuse suit le pipeline de son offre en lecture
    const board = (
      await w.saraUser.session.send('get', `${R}/openings/${s.opening}/pipeline`).expect(200)
    ).body as { id: string; score: number | null }[];
    expect(board.find((c) => c.id === s.manualApp)?.score).toBe(4.3);
  });

  it('proposition chiffrée validée, promesse PDF, acceptation puis conversion en collaborateur', async () => {
    const rec = w.recruiter.session;
    const offer = {
      salary: 19500,
      startDate: addDays(30),
      contractTypeId: w.contractType,
      probationEndDate: addDays(120),
      conditions: 'Télétravail deux jours par semaine.',
    };
    // Conversion impossible sans proposition acceptée
    expect(
      rule(
        await w.hr.session.send('post', `${R}/applications/${s.manualApp}/convert`, {}).expect(409),
      ),
    ).toBe('OFFER_NOT_ACCEPTED');
    await rec
      .send('post', `${R}/applications/${s.manualApp}/offer`, {
        ...offer,
        probationEndDate: addDays(10),
      })
      .expect(400);
    const proposed = (
      await rec.send('post', `${R}/applications/${s.manualApp}/offer`, offer).expect(201)
    ).body;
    expect(proposed).toMatchObject({
      stage: 'OFFER',
      offerStatus: 'PENDING_APPROVAL',
      offer: { salary: 19500, currencyCode: 'MAD', status: 'PENDING_APPROVAL' },
    });
    expect(
      rule(await rec.send('post', `${R}/applications/${s.manualApp}/offer`, offer).expect(409)),
    ).toBe('OFFER_EXISTS');
    await rec.binary('get', `${R}/applications/${s.manualApp}/offer/letter`).expect(409);
    // Salaire chiffré en base ; dépassement de la fourchette signalé au circuit
    const row = (
      await runInTenantContext(owner, { tenantId: w.t.tenantId }, (tx) =>
        tx.jobOffer.findMany({
          where: { applicationId: s.manualApp },
          select: { salaryEnc: true, aboveBudget: true },
        }),
      )
    )[0]!;
    expect(row.salaryEnc).not.toContain('19500');
    expect(row.aboveBudget).toBe(true);
    // La demandeuse ne voit pas le salaire proposé
    expect(
      (await w.saraUser.session.send('get', `${R}/applications/${s.manualApp}`).expect(200)).body,
    ).toMatchObject({ offer: null, offerStatus: 'PENDING_APPROVAL' });

    await decide(w.hr.session, 'Omar Bennani', 'APPROVE');
    const notices = (await rec.send('get', '/api/v1/account/notifications').expect(200)).body
      .data as { eventType: string }[];
    expect(notices.map((n) => n.eventType)).toContain('recruitment.offer_decided');
    const letter = await rec
      .binary('get', `${R}/applications/${s.manualApp}/offer/letter`)
      .expect(200);
    expect(letter.headers['content-type']).toBe('application/pdf');
    expect(letter.body.subarray(0, 5).toString()).toBe('%PDF-');

    expect(
      (
        await rec
          .send('post', `${R}/applications/${s.manualApp}/offer/response`, { accepted: true })
          .expect(200)
      ).body.offerStatus,
    ).toBe('ACCEPTED');
    // Un recruteur n'embauche pas (gestion des dossiers) ; le DRH convertit
    await rec.send('post', `${R}/applications/${s.manualApp}/convert`, {}).expect(403);
    const converted = (
      await w.hr.session.send('post', `${R}/applications/${s.manualApp}/convert`, {}).expect(200)
    ).body;
    expect(converted).toMatchObject({
      accountInvited: false, // le DRH n'invite pas de comptes
      invitationUrl: null,
      positionFilled: false,
      requisitionFilled: false, // 1 embauche sur 2
    });
    const employee = (await w.hr.session.send('get', `${E}/${converted.employeeId}`).expect(200))
      .body;
    expect(employee.personal).toMatchObject({ firstName: 'Omar', lastName: 'Bennani' });
    expect(employee.employments[0]).toMatchObject({ hireDate: offer.startDate });
    expect(employee.employments[0].contracts[0]).toMatchObject({
      type: expect.objectContaining({ id: w.contractType }),
    });
    const hired = (await rec.send('get', `${R}/applications/${s.manualApp}`).expect(200)).body;
    expect(hired).toMatchObject({
      status: 'HIRED',
      stage: 'HIRED',
      employeeId: converted.employeeId,
    });
    expect(
      rule(
        await w.hr.session.send('post', `${R}/applications/${s.manualApp}/convert`, {}).expect(409),
      ),
    ).toBe('ALREADY_HIRED');
    // Un candidat embauché n'est pas anonymisé depuis le recrutement
    expect(
      rule(await rec.send('post', `${R}/candidates/${s.manualCandidate}/anonymize`).expect(409)),
    ).toBe('ALREADY_HIRED');
  });

  it('refus motivé (e-mail au candidat) ; seconde embauche par l’administrateur : demande pourvue', async () => {
    const rec = w.recruiter.session;
    const rejected = (
      await rec
        .send('post', `${R}/applications/${s.publicApp}/reject`, { reason: 'Profil trop junior' })
        .expect(200)
    ).body;
    expect(rejected).toMatchObject({ status: 'REJECTED', rejectionReason: 'Profil trop junior' });
    expect(
      rule(
        await rec
          .send('post', `${R}/applications/${s.publicApp}/move`, { stage: 'HR_INTERVIEW' })
          .expect(409),
      ),
    ).toBe('APPLICATION_CLOSED');
    await sendMails();
    const email = (await rec.send('get', `${R}/candidates/${s.publicCandidate}`).expect(200)).body
      .email as string;
    expect(mailsTo(dir, email)).toHaveLength(2);

    // Candidat coopté embauché par l'administrateur (droit d'inviter un compte)
    const admin = w.t.browser;
    const lina = (
      await admin
        .send('post', `${R}/candidates`, {
          firstName: 'Lina',
          lastName: 'Tazi',
          email: `lina.${Date.now()}@${w.t.slug}.test`,
          referrerUserId: w.saraUser.userId,
          consent: true,
          openingId: s.opening,
        })
        .expect(201)
    ).body;
    expect(lina.source).toBe('REFERRAL');
    const app2 = lina.applications[0].id as string;
    await admin
      .send('post', `${R}/applications/${app2}/offer`, { salary: 15000, startDate: addDays(15) })
      .expect(201);
    await decide(w.hr.session, 'Lina Tazi', 'APPROVE');
    await admin
      .send('post', `${R}/applications/${app2}/offer/response`, { accepted: true })
      .expect(200);
    const converted = (
      await admin.send('post', `${R}/applications/${app2}/convert`, {}).expect(200)
    ).body;
    expect(converted).toMatchObject({
      accountInvited: true,
      requisitionFilled: true,
    });
    const employee = (await admin.send('get', `${E}/${converted.employeeId}`).expect(200)).body;
    expect(employee.user).toMatchObject({ email: lina.email });
    const requisition = (
      await w.hr.session.send('get', `${R}/requisitions/${s.requisition}`).expect(200)
    ).body;
    expect(requisition).toMatchObject({ status: 'FILLED', hired: 2 });
    expect((await rec.send('get', `${R}/openings/${s.opening}`).expect(200)).body.status).toBe(
      'CLOSED',
    );
    await anonymous().send('get', `${C}/${w.t.slug}/openings/${s.opening}`).expect(404);
  });

  it('protection des données : anonymisation sur demande et à l’échéance de conservation', async () => {
    const rec = w.recruiter.session;
    // Nouvelle demande et offre pour un candidat en cours
    const req = (
      await w.saraUser.session
        .send('post', `${R}/requisitions`, {
          title: 'Comptable',
          companyId: w.company,
          reason: 'REPLACEMENT',
          justification: 'Départ en retraite',
        })
        .expect(201)
    ).body;
    await decide(w.hr.session, req.reference, 'APPROVE');
    const opening = (
      await rec
        .send('post', `${R}/openings`, {
          requisitionId: req.id,
          title: 'Comptable',
          description: 'Poste de comptable confirmé.',
          isPublic: false,
        })
        .expect(201)
    ).body;
    const karim = (
      await rec
        .send('post', `${R}/candidates`, {
          firstName: 'Karim',
          lastName: 'Idrissi',
          email: `karim.${Date.now()}@example.test`,
          notes: 'Disponible rapidement',
          consent: true,
          openingId: opening.id,
        })
        .expect(201)
    ).body;
    await rec.binary('put', `${R}/candidates/${karim.id}/cv`, samplePdf()).expect(200);
    const objects = s3.objects.size;
    const anonymized = (await rec.send('post', `${R}/candidates/${karim.id}/anonymize`).expect(200))
      .body;
    expect(anonymized).toMatchObject({
      firstName: 'Anonyme',
      email: null,
      phone: null,
      notes: null,
      hasCv: false,
      anonymizedAt: expect.any(String),
      applications: [expect.objectContaining({ status: 'WITHDRAWN' })],
    });
    expect(s3.objects.size).toBe(objects - 1);
    expect(
      rule(
        await rec
          .send('post', `${R}/candidates/${karim.id}/applications`, { openingId: opening.id })
          .expect(409),
      ),
    ).toBe('CANDIDATE_ANONYMIZED');
    expect((await rec.send('get', `${R}/candidates?q=idrissi`).expect(200)).body).toHaveLength(0);

    // Échéance : le candidat refusé (sans candidature en cours) est anonymisé une fois par jour
    await runInTenantContext(owner, { tenantId: w.t.tenantId }, (tx) =>
      tx.candidate.update({
        where: { id: s.publicCandidate },
        data: { retentionUntil: new Date(`${addDays(-1)}T00:00:00.000Z`) },
      }),
    );
    const runner = app.get(RecruitmentRunner);
    expect(await runner.processTenant(w.t.tenantId)).toBe(1);
    expect(await runner.processTenant(w.t.tenantId)).toBe(0);
    const expired = (await rec.send('get', `${R}/candidates/${s.publicCandidate}`).expect(200))
      .body;
    expect(expired).toMatchObject({ email: null, hasCv: false, anonymizedAt: expect.any(String) });
    // L'historique reste (candidature refusée, sans lettre)
    const history = (await rec.send('get', `${R}/applications/${s.publicApp}`).expect(200)).body;
    expect(history).toMatchObject({
      status: 'REJECTED',
      coverLetter: null,
      candidate: { anonymized: true },
    });
  });

  it('indicateurs, droits de lecture, isolation entre clients et licence', async () => {
    const stats = (await w.hr.session.send('get', `${R}/stats`).expect(200)).body;
    expect(stats).toMatchObject({
      applications: 4,
      hires: 2,
      rejected: 1,
      openRequisitions: 1,
      bySource: { CAREERS_PAGE: 1, JOB_BOARD: 1, REFERRAL: 1, MANUAL: 1 },
    });
    expect(stats.averageDaysToHire).toBeGreaterThanOrEqual(0);
    expect(stats.funnel.map((f: { reached: number }) => f.reached)).toEqual([4, 2, 2, 2, 2]);
    await w.auditor.session.send('get', `${R}/stats`).expect(200);
    // Listes de choix : intervenants (recruteurs seulement), types de contrat (demandeurs)
    const users = (await w.recruiter.session.send('get', `${R}/users`).expect(200)).body as {
      id: string;
    }[];
    expect(users.map((u) => u.id)).toContain(w.interviewer.userId);
    expect(Object.keys((users[0] as object) ?? {}).sort()).toEqual(['displayName', 'id']);
    await w.saraUser.session.send('get', `${R}/users`).expect(403);
    expect(
      (await w.saraUser.session.send('get', `${R}/contract-types`).expect(200)).body,
    ).toEqual([expect.objectContaining({ id: w.contractType, code: 'CDI' })]);
    await w.interviewer.session.send('get', `${R}/contract-types`).expect(403);
    await w.interviewer.session.send('get', `${R}/stats`).expect(403);
    await w.auditor.session.send('get', `${R}/candidates`).expect(403);
    await w.auditor.session.send('put', `${R}/settings`, { retentionMonths: 6 }).expect(403);

    // Autre client (module actif) : rien n'est visible
    const other = await tenantWithAdmin(app, superadmin, { modules: ['recruitment'] });
    await other.browser.send('get', `${R}/applications/${s.manualApp}`).expect(404);
    await other.browser.send('get', `${R}/openings/${s.opening}`).expect(404);
    await other.browser.send('get', `${R}/candidates/${s.manualCandidate}/cv`).expect(404);
    expect((await other.browser.send('get', `${R}/candidates`).expect(200)).body).toHaveLength(0);
    // Client sans le module : API refusée, page carrière introuvable
    const unlicensed = await tenantWithAdmin(app, superadmin, { modules: [] });
    const denied = await unlicensed.browser.send('get', `${R}/openings`).expect(403);
    expect(denied.body.code).toBe(ErrorCode.MODULE_DISABLED);
    await anonymous().send('get', `${C}/${unlicensed.slug}`).expect(404);
    await anonymous().send('get', `${C}/inconnu-${Date.now()}`).expect(404);
  });
});
