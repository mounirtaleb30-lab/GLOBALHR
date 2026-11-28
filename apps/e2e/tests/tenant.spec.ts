/**
 * Parcours d'un client de bout en bout, dans un navigateur réel :
 * lien d'activation → mot de passe → connexion (espace + MFA imposée au rôle privilégié) →
 * invitation d'un collaborateur → rôle personnalisé et attribution → connexion du
 * collaborateur, navigation limitée à ses droits → CSP stricte → affichage RTL.
 *
 * Préalable (hors interface, mêmes appels que la console) : un SuperAdmin créé par le CLI
 * provisionne le tenant. Les appels passent par fetch DANS la page : cookies et jeton
 * anti-CSRF se comportent exactement comme dans l'application web.
 */
import { readFileSync } from 'node:fs';
import { type Locator, type Page, expect, test } from '@playwright/test';
import { EICAR, samplePdf } from '@ghr/server-kit/testing';
import { createPlatformAccount } from '../global-setup.js';
import { totpCode } from './totp.js';

const suffix = Date.now().toString(36);
const slug = `e2e-client-${suffix}`;
// Mode vitrine (E2E_SHOWCASE_DIR) : noms présentables (données fictives) dans les captures
const SHOWCASE = Boolean(process.env['E2E_SHOWCASE_DIR']);
const TENANT_NAME = SHOWCASE ? 'Groupe Atlas' : `Client E2E ${suffix}`;
const ADMIN_NAME = SHOWCASE ? 'Karim Bennani' : 'Admin Client E2E';
const ADMIN_EMAIL = `admin-${suffix}@client.test`;
const ADMIN_PASSWORD = 'Arganier-Medina-Sahara-2026!'; // ghr-allow-secret : mot de passe de test
const USER_EMAIL = `nadia-${suffix}@client.test`;
const USER_PASSWORD = 'Oasis-Tafraout-Cedre-2026!'; // ghr-allow-secret : mot de passe de test
const ROLE_CODE = `LECTEUR_${suffix.toUpperCase()}`;

test.describe.configure({ mode: 'serial' });

let page: Page;
let adminInvitation = '';
let userInvitation = '';
let adminSecret = '';

/** Requête JSON depuis la page (jeton anti-CSRF de l'espace visé, comme le client web) */
async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  return page.evaluate(
    async ({ method, path, body }) => {
      const cookie = path.startsWith('/api/v1/platform/') ? 'ghr_csrf' : 'ghr_tcsrf';
      const csrf = document.cookie
        .split('; ')
        .find((c) => c.startsWith(`${cookie}=`))
        ?.split('=')[1];
      const res = await fetch(path, {
        method,
        headers: {
          'Content-Type': 'application/json',
          ...(csrf && method !== 'GET' ? { 'x-csrf-token': decodeURIComponent(csrf) } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${await res.text()}`);
      return res.status === 204 ? null : res.json();
    },
    { method, path, body },
  ) as Promise<T>;
}

/** Lien du menu latéral (évite les liens homonymes du contenu) */
const nav = (name: string) => page.getByRole('navigation').getByRole('link', { name, exact: true });

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  await page.goto('/fr');

  // SuperAdmin : première connexion complète par l'API (MFA + nouveau mot de passe)
  const superadmin = createPlatformAccount(
    `e2e-provisioner-${suffix}@platform.test`,
    'E2E Provisioner',
  );
  const P = '/api/v1/platform';
  const login = await call<{ challengeToken: string }>('POST', `${P}/auth/login`, superadmin);
  const setup = await call<{ secret: string }>('POST', `${P}/auth/mfa/setup`, {
    challengeToken: login.challengeToken,
  });
  const activated = await call<{ challengeToken: string }>('POST', `${P}/auth/mfa/activate`, {
    challengeToken: login.challengeToken,
    code: totpCode(setup.secret),
  });
  await call('POST', `${P}/auth/password`, {
    challengeToken: activated.challengeToken,
    newPassword: 'Provisioner-Atlas-Cedre-2026!',
  });

  const client = await call<{ id: string }>('POST', `${P}/clients`, {
    name: TENANT_NAME,
    legalName: `${TENANT_NAME} SA`,
    countryCode: 'MA',
  });
  const year = new Date().getUTCFullYear();
  const provisioned = await call<{ invitation: { invitationUrl: string } }>(
    'POST',
    `${P}/tenants`,
    {
      clientId: client.id,
      slug,
      name: TENANT_NAME,
      environment: 'PRODUCTION',
      modules: [
        'leave',
        'builder',
        'contract',
        'payroll',
        'skill',
        'training',
        'performance',
        'talent',
        'time',
        'recruitment',
      ],
      license: {
        plan: 'ENTERPRISE',
        startsOn: new Date().toISOString().slice(0, 10),
        endsOn: `${year + 1}-12-31`,
        maxEmployees: 100,
        maxUsers: 10,
      },
      admin: { email: ADMIN_EMAIL, displayName: ADMIN_NAME },
    },
  );
  adminInvitation = provisioned.invitation.invitationUrl;
  await call('POST', `${P}/auth/logout`);
  await page.context().clearCookies();
});

test.afterAll(async () => {
  await page.close();
});

test('l’application client exige une connexion', async () => {
  await page.goto('/fr/app/users');
  await expect(page).toHaveURL(/\/fr\/login\?next=%2Fapp%2Fusers/);
  await expect(page.getByRole('heading', { name: 'Connexion' })).toBeVisible();
});

test('active le compte administrateur depuis le lien d’invitation', async () => {
  await page.goto(adminInvitation);
  await expect(page.getByRole('heading', { name: 'Activation de votre compte' })).toBeVisible();
  await expect(page.getByText(ADMIN_EMAIL)).toBeVisible();
  // Le jeton est retiré de la barre d'adresse (et de l'historique) dès sa lecture
  await expect(page).toHaveURL(/\/fr\/activation$/);

  await page.getByLabel('Mot de passe', { exact: true }).fill('court');
  await page.getByLabel('Confirmation').fill('court');
  await page.getByRole('button', { name: 'Activer mon compte' }).click();
  await expect(page.getByText('Au moins 12 caractères.')).toBeVisible();

  await page.getByLabel('Mot de passe', { exact: true }).fill(ADMIN_PASSWORD);
  await page.getByLabel('Confirmation').fill(ADMIN_PASSWORD);
  await page.getByRole('button', { name: 'Activer mon compte' }).click();
  await expect(page.getByRole('heading', { name: 'Compte activé' })).toBeVisible();
});

test('se connecte : espace + identifiants, puis enrôlement MFA imposé au rôle privilégié', async () => {
  await page.getByRole('link', { name: 'Se connecter' }).click();
  await expect(page.getByLabel("Identifiant de l'espace")).toHaveValue(slug);
  await page.getByLabel('Adresse e-mail').fill(ADMIN_EMAIL);
  await page.getByLabel('Mot de passe').fill(ADMIN_PASSWORD);
  await page.getByRole('button', { name: 'Se connecter' }).click();

  await expect(
    page.getByRole('heading', { name: "Activez l'authentification à deux facteurs" }),
  ).toBeVisible();
  await expect(page.getByRole('img', { name: /QR code/ })).toBeVisible();
  const secret = (await page.locator('code').first().innerText()).replace(/\s/g, '');
  adminSecret = secret;
  await page.getByLabel('Code à 6 chiffres').fill(totpCode(secret));
  await page.getByRole('button', { name: 'Activer' }).click();
  await expect(page.getByRole('heading', { name: 'Codes de secours' })).toBeVisible();
  await page.getByRole('button', { name: "J'ai conservé mes codes de secours" }).click();

  await expect(page).toHaveURL(/\/fr\/app$/);
  await expect(page.getByRole('heading', { name: `Bonjour ${ADMIN_NAME}` })).toBeVisible();
  for (const entry of [
    'Utilisateurs',
    'Rôles et permissions',
    'Sécurité',
    "Journal d'audit",
    'Sociétés',
    'Mon compte',
  ]) {
    await expect(nav(entry)).toBeVisible();
  }
});

test('protège la page par une CSP stricte à nonce', async () => {
  const response = await page.request.get('/fr/app');
  const csp = response.headers()['content-security-policy'] ?? '';
  expect(csp).toMatch(/script-src 'self' 'nonce-[A-Za-z0-9+/=]+' 'strict-dynamic'/);
  expect(csp).not.toMatch(/script-src[^;]*'unsafe-inline'/);
});

test('invite un collaborateur et obtient son lien d’activation', async () => {
  await nav('Utilisateurs').click();
  await page.getByRole('button', { name: 'Inviter' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Adresse e-mail').fill(USER_EMAIL);
  await dialog.getByLabel('Nom affiché').fill('Nadia Collaboratrice');
  await dialog.getByRole('button', { name: 'Inviter' }).click();

  const invitation = page.getByRole('dialog');
  await expect(invitation.getByRole('heading', { name: "Lien d'activation" })).toBeVisible();
  userInvitation = await invitation.locator('code').innerText();
  expect(userInvitation).toContain(`/fr/activation#tenant=${slug}&token=`);
  await invitation.getByRole('button', { name: "J'ai transmis le lien" }).click();
  await expect(page.getByRole('cell', { name: /Nadia Collaboratrice/ })).toBeVisible();
});

test('crée un rôle personnalisé (matrice de permissions) et l’attribue', async () => {
  await nav('Rôles et permissions').click();
  await expect(page.getByText('TENANT_ADMIN')).toBeVisible();
  await page.getByRole('button', { name: 'Nouveau rôle' }).click();
  const editor = page.getByRole('dialog');
  await editor.getByLabel('Code', { exact: true }).fill(ROLE_CODE);
  await editor.getByLabel('Libellé (français)').fill('Lecteur des sociétés');
  await editor.getByLabel(/Consulter les sociétés/).check();
  await editor.getByRole('button', { name: 'Créer' }).click();
  await expect(page.getByText('Lecteur des sociétés')).toBeVisible();

  await nav('Utilisateurs').click();
  await page.getByRole('cell', { name: /Nadia Collaboratrice/ }).click();
  await expect(page.getByRole('heading', { name: 'Nadia Collaboratrice' })).toBeVisible();
  await page.getByRole('button', { name: 'Attribuer un rôle' }).click();
  const assign = page.getByRole('dialog');
  await assign.getByLabel('Rôle').selectOption({ label: 'Lecteur des sociétés' });
  await assign.getByRole('button', { name: 'Attribuer' }).click();
  await expect(page.getByText('Rôle attribué.')).toBeVisible();
  await expect(page.locator('main').getByText('Lecteur des sociétés')).toBeVisible();
});

test('refuse d’agir sur son propre compte (séparation des tâches)', async () => {
  await nav('Utilisateurs').click();
  await page.getByRole('cell', { name: new RegExp(ADMIN_NAME) }).click();
  await expect(page.getByText(/Il s'agit de votre propre compte/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Désactiver' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Attribuer un rôle' })).toHaveCount(0);
});

test('le journal d’audit trace les actions de l’administrateur', async () => {
  await nav("Journal d'audit").click();
  await page.getByLabel('Action').fill('assignment.');
  await page.getByRole('button', { name: 'Filtrer' }).click();
  await expect(page.getByRole('cell', { name: 'assignment.created' }).first()).toBeVisible();
  await expect(page.getByRole('cell', { name: ADMIN_EMAIL }).first()).toBeVisible();

  // Intégrité du journal : sceaux chaînés et empreintes recalculées
  await page.getByRole('button', { name: "Vérifier l'intégrité" }).click();
  await expect(page.getByText('Intègre', { exact: true })).toBeVisible();
});

test('demande de confirmer son identité avant une action critique, puis la réalise', async () => {
  await nav('Sécurité').click();
  // Session « ancienne » simulée : l'API exige la ré-authentification au premier essai
  let intercepted = false;
  await page.route('**/api/v1/iam/security-policy', async (route) => {
    if (route.request().method() === 'PUT' && !intercepted) {
      intercepted = true;
      await route.fulfill({
        status: 403,
        contentType: 'application/problem+json',
        body: JSON.stringify({ code: 'REAUTH_REQUIRED', status: 403 }),
      });
    } else {
      await route.continue();
    }
  });
  await page.getByLabel('Longueur minimale').fill('14');
  await page.getByRole('button', { name: 'Enregistrer' }).click();

  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'Confirmez votre identité' })).toBeVisible();
  await dialog.getByLabel('Mot de passe').fill(ADMIN_PASSWORD);
  // Pas suivant : celui de l'enrôlement a déjà été consommé (anti-rejeu)
  await dialog
    .getByLabel("Code de votre application d'authentification")
    .fill(totpCode(adminSecret, 1));
  await dialog.getByRole('button', { name: 'Confirmer' }).click();
  await expect(page.getByText('Politique enregistrée.')).toBeVisible();
  await page.unroute('**/api/v1/iam/security-policy');
  expect(intercepted).toBe(true);
});

test('conçoit, publie et active un workflow de double validation', async () => {
  await nav('Workflows').click();
  await page.getByRole('button', { name: 'Nouveau workflow' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Code').fill('VALIDATION_ROLES');
  await dialog.getByLabel('Libellé').fill('Validation des rôles');
  await dialog.getByRole('button', { name: 'Créer' }).click();

  // Circuit de départ valide ; une étape ajoutée non reliée est signalée EN DIRECT
  await expect(page.getByRole('heading', { name: 'Validation des rôles' })).toBeVisible();
  await expect(page.getByText('Aucune anomalie : le workflow peut être publié.')).toBeVisible();
  await page.getByRole('button', { name: 'Condition', exact: true }).click();
  await expect(page.getByText(/étape inaccessible depuis le début/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Publier' })).toBeDisabled();
  await page.getByRole('button', { name: "Supprimer l'étape" }).click();
  await expect(page.getByText('Aucune anomalie : le workflow peut être publié.')).toBeVisible();
  // Retour à l'identique : rien à enregistrer
  await expect(page.getByRole('button', { name: 'Enregistrer' })).toBeDisabled();

  // Vraie modification : libellé de l'étape d'approbation
  await page.locator('.react-flow__node').filter({ hasText: 'Validation' }).click();
  await page.getByLabel('Libellé (français)').fill('Validation administrateur');
  await expect(
    page.locator('.react-flow__node').filter({ hasText: 'Validation administrateur' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(page.getByText('Brouillon enregistré.')).toBeVisible();
  await page.getByRole('button', { name: 'Publier' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Publier' }).click();
  await expect(page.getByText('Version publiée.')).toBeVisible();
  await page.getByRole('button', { name: 'Activer' }).click();
  await expect(page.getByText(/Workflow activé/)).toBeVisible();
});

test('refuse une attribution privilégiée faute de validateur autre que le demandeur', async () => {
  await nav('Utilisateurs').click();
  await page.getByRole('cell', { name: /Nadia Collaboratrice/ }).click();
  await page.getByRole('button', { name: 'Attribuer un rôle' }).click();
  const assign = page.getByRole('dialog');
  await assign.getByLabel('Rôle').selectOption({ label: 'Auditeur — Privilégié' });
  await assign.getByRole('button', { name: 'Attribuer' }).click();
  // Seul administrateur = demandeur, exclu de la validation : refus, jamais d'attribution arbitraire
  await expect(page.getByText(/Attribution refusée : aucun validateur/)).toBeVisible();
  await expect(page.locator('main').getByText('Refusée', { exact: true })).toBeVisible();

  await nav('Mes tâches').click();
  await expect(page.getByText('Aucune tâche en attente.')).toBeVisible();
  await nav('Workflows').click();
  await page.getByRole('tab', { name: 'Suivi' }).click();
  await expect(page.locator('main ul').getByText('En erreur')).toBeVisible();
});

test('paramètre des champs personnalisés, publie le formulaire et saisit une fiche', async () => {
  await nav('Paramétrage').click();
  await expect(page.getByRole('heading', { name: 'Paramétrage' })).toBeVisible();

  const createField = async (
    key: string,
    type: string,
    label: string,
    fill?: () => Promise<void>,
  ) => {
    await page.getByRole('button', { name: 'Nouveau champ' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Clé technique').fill(key);
    await dialog.getByLabel('Type', { exact: true }).selectOption({ label: type });
    await dialog.getByLabel('Libellé (français)', { exact: true }).fill(label);
    await fill?.();
    await dialog.getByRole('button', { name: 'Créer' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    // Notifications empilées d'une création à l'autre : on vérifie la liste elle-même
    await expect(
      page
        .getByRole('list', { name: 'Champs actifs' })
        .getByRole('listitem')
        .filter({ hasText: label }),
    ).toHaveCount(1);
  };
  await createField('cadre', 'Oui / non', 'Cadre');
  await createField('anciennete', 'Nombre', 'Ancienneté (années)', () =>
    page.getByRole('dialog').getByLabel('Minimum').fill('0'),
  );
  await createField('niveau', 'Liste à choix unique', 'Niveau', async () => {
    const dialog = page.getByRole('dialog');
    for (const [n, value] of [
      [1, 'A'],
      [2, 'B'],
    ] as const) {
      await dialog.getByRole('button', { name: 'Ajouter un choix' }).click();
      await dialog.getByLabel(`Choix ${n} : Valeur`).fill(value);
      await dialog.getByLabel(`Choix ${n} : Libellé (français)`).fill(`Niveau ${value}`);
    }
  });
  // Champ calculé : l'expression est vérifiée EN DIRECT contre les champs existants
  await createField('anciennete_mois', 'Calculé', 'Ancienneté (mois)', async () => {
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Calcul', { exact: true }).fill('anciennete *');
    await expect(dialog.getByText(/Syntaxe invalide/)).toBeVisible();
    await dialog.getByLabel('Calcul', { exact: true }).fill('anciennete * 12');
    await expect(dialog.getByText('Calcul valide.')).toBeVisible();
  });

  // Formulaire : section conditionnelle, aperçu réactif, publication versionnée
  await page.getByRole('tab', { name: 'Formulaire' }).click();
  await page.getByRole('button', { name: 'Ajouter une section' }).click();
  const second = page.getByRole('region', { name: 'Section 2' });
  await second.getByLabel('Afficher seulement si').fill('cadre == true');
  await page
    .getByRole('region', { name: 'Section 1' })
    .getByRole('listitem')
    .filter({ hasText: 'Niveau' })
    .getByLabel('Déplacer vers…')
    .selectOption({ label: 'Nouvelle section' });
  const preview = page.getByRole('region', { name: 'Aperçu' });
  await expect(preview.getByLabel('Niveau')).toHaveCount(0);
  await preview.getByLabel('Cadre', { exact: true }).check();
  await expect(preview.getByLabel('Niveau')).toBeVisible();

  await page.getByRole('button', { name: 'Enregistrer le brouillon' }).click();
  await expect(page.getByText('Brouillon enregistré.')).toBeVisible();
  await expect(page.getByText('Aucune anomalie.')).toBeVisible();
  await page.getByRole('button', { name: 'Publier' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Publier' }).click();
  await expect(page.getByText('Mise en page publiée.')).toBeVisible();
  await expect(page.getByText('Version 1 en vigueur')).toBeVisible();

  // Fiche utilisateur : saisie validée, section conditionnelle, calcul serveur
  await nav('Utilisateurs').click();
  await page.getByRole('cell', { name: /Nadia Collaboratrice/ }).click();
  const card = page.getByRole('region', { name: 'Informations complémentaires' });
  await card.getByRole('button', { name: 'Modifier' }).click();
  await card.getByLabel('Ancienneté (années)').fill('-1');
  await card.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(card.getByText('Valeur hors des limites autorisées.')).toBeVisible();
  await card.getByLabel('Ancienneté (années)').fill('3');
  await expect(card.getByLabel('Niveau')).toHaveCount(0);
  await card.getByLabel('Cadre', { exact: true }).check();
  await card.getByLabel('Niveau').selectOption({ label: 'Niveau B' });
  await card.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(page.getByText('Informations enregistrées.')).toBeVisible();
  await expect(card.getByText('Niveau B')).toBeVisible();
  await expect(card.getByText('36', { exact: true })).toBeVisible();
});

test('personnalise le menu : groupe, lien externe HTTPS, page retirée', async () => {
  await nav('Paramétrage').click();
  await page.getByRole('tab', { name: 'Menu' }).click();
  await expect(page.getByText(/^Menu standard/)).toBeVisible();

  await page.getByRole('button', { name: 'Groupe', exact: true }).click();
  await page
    .getByRole('region', { name: 'Groupe Nouveau groupe' })
    .getByLabel('Libellé (français)')
    .fill('Administration');
  await page.getByLabel('Emplacement de Utilisateurs').selectOption({ label: 'Administration' });
  await page.getByRole('button', { name: "Retirer Journal d'audit" }).click();

  await page.getByRole('button', { name: 'Lien externe', exact: true }).click();
  const link = page
    .getByRole('list', { name: 'Entrées du menu' })
    .getByRole('listitem')
    .filter({ hasText: 'Nouveau lien' });
  await link.getByRole('button', { name: 'Réglages' }).click();
  await link.getByLabel('Adresse').fill('http://intranet.example.com');
  await page.getByRole('button', { name: 'Enregistrer le menu' }).click();
  await expect(
    page.getByText('Adresse invalide : HTTPS uniquement, sans identifiants.'),
  ).toBeVisible();
  await link.getByLabel('Adresse').fill('https://intranet.example.com/rh');
  await link.getByLabel('Libellé (français)').fill('Intranet RH');
  await page.getByRole('button', { name: 'Enregistrer le menu' }).click();
  await expect(page.getByText('Menu enregistré.')).toBeVisible();

  // La navigation suit immédiatement ; Accueil et Mon compte restent présents
  const sidebar = page.getByRole('navigation');
  const group = sidebar.getByRole('group', { name: 'Administration' });
  await expect(group.getByRole('link', { name: 'Utilisateurs', exact: true })).toBeVisible();
  await expect(sidebar.getByRole('link', { name: "Journal d'audit" })).toHaveCount(0);
  const external = sidebar.getByRole('link', { name: /Intranet RH/ });
  await expect(external).toHaveAttribute('href', 'https://intranet.example.com/rh');
  await expect(external).toHaveAttribute('rel', 'noopener noreferrer');
  await expect(nav('Accueil')).toBeVisible();
  await expect(nav('Mon compte')).toBeVisible();
});

test('crée une société et sa structure datée ; refuse un cycle', async () => {
  // Société et établissement
  await nav('Sociétés').click();
  await page.getByRole('button', { name: 'Nouvelle société' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Code', { exact: true }).fill('MA01');
  await dialog.getByLabel('En vigueur à partir du').fill('2025-01-01');
  await dialog.getByLabel('Raison sociale').fill('Atlas Maroc SA');
  await dialog.getByLabel('Pays').selectOption('MA');
  await dialog.getByLabel('Devise').selectOption('MAD');
  await dialog.getByLabel('Fuseau horaire').fill('Africa/Casablanca');
  await dialog.getByRole('button', { name: 'Créer' }).click();
  await expect(page.getByRole('heading', { name: 'Atlas Maroc SA' })).toBeVisible();
  await page.getByRole('button', { name: 'Nouvel établissement' }).click();
  const est = page.getByRole('dialog');
  await est.getByLabel('Code', { exact: true }).fill('CASA');
  await est.getByLabel('Ouvert le').fill('2025-01-01');
  await est.getByLabel('Nom', { exact: true }).fill('Siège Casablanca');
  await est.getByRole('button', { name: 'Créer' }).click();
  await expect(page.getByText('Établissement créé.')).toBeVisible();
  await expect(page.locator('main').getByText('Siège Casablanca')).toBeVisible();

  // Types d'unités
  await nav('Organisation').click();
  await page.getByRole('tab', { name: "Types d'unités" }).click();
  for (const [code, name, rank] of [
    ['DIR', 'Direction', '1'],
    ['DEP', 'Département', '2'],
  ] as const) {
    await page.getByRole('button', { name: 'Nouveau type' }).click();
    const d = page.getByRole('dialog');
    await d.getByLabel('Code', { exact: true }).fill(code);
    await d.getByLabel('Rang').fill(rank);
    await d.getByLabel('Libellé (français)').fill(name);
    await d.getByRole('button', { name: 'Créer' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  }

  // Structure : DG → { DRH, FIN }
  await page.getByRole('tab', { name: 'Structure', exact: true }).click();
  const createUnit = async (code: string, name: string, type: string) => {
    const d = page.getByRole('dialog');
    await d.getByLabel('Code', { exact: true }).fill(code);
    await d.getByLabel('Créée le').fill('2025-01-01');
    await d.getByLabel('Libellé (français)').fill(name);
    await d.getByLabel('Type', { exact: true }).selectOption({ label: type });
    await d.getByRole('button', { name: 'Créer' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  };
  await page.getByRole('button', { name: 'Nouvelle unité' }).click();
  await createUnit('DG', 'Direction générale', 'Direction (niveau 1)');
  const panel = page.getByRole('region', { name: 'Unité sélectionnée' });
  await expect(panel.getByRole('heading', { name: 'Direction générale' })).toBeVisible();
  for (const [code, name] of [
    ['DRH', 'Ressources humaines'],
    ['FIN', 'Finances'],
  ] as const) {
    await panel.getByRole('button', { name: 'Sous-unité' }).click();
    await createUnit(code, name, 'Département (niveau 2)');
    // la sous-unité créée devient la sélection : revenir à la DG pour la suivante
    await page.getByRole('tab', { name: 'Arborescence' }).click();
    await page
      .getByRole('tree')
      .getByRole('button', { name: /Direction générale/ })
      .click();
  }
  const tree = page.getByRole('tree', { name: 'Arborescence des unités' });
  await expect(tree.getByRole('treeitem')).toHaveCount(3);

  // Changement daté au 01/01/2026 : la structure reste consultable avant / après
  await tree.getByRole('button', { name: /Ressources humaines/ }).click();
  await panel.getByRole('button', { name: 'Modifier à une date' }).click();
  const change = page.getByRole('dialog');
  await change.getByLabel("Date d'effet").fill('2026-01-01');
  await change.getByLabel('Libellé (français)').fill('Capital humain');
  await change.getByRole('button', { name: 'Appliquer' }).click();
  await expect(page.getByText('Changement enregistré.')).toBeVisible();
  await expect(panel.getByRole('listitem')).toHaveCount(2); // historique : 2 versions
  await page.getByLabel('Structure au').fill('2025-06-01');
  await expect(tree.getByRole('button', { name: /Ressources humaines/ })).toBeVisible();
  await page.getByRole('button', { name: "Aujourd'hui" }).click();
  await expect(tree.getByRole('button', { name: /Capital humain/ })).toBeVisible();

  // Cycle : la DG ne peut pas passer sous l'une de ses sous-unités
  await tree.getByRole('button', { name: /Direction générale/ }).click();
  await panel.getByRole('button', { name: 'Modifier à une date' }).click();
  const cycle = page.getByRole('dialog');
  const parentSelect = cycle.getByLabel('Unité parente');
  const target = await parentSelect
    .locator('option', { hasText: 'Capital humain' })
    .getAttribute('value');
  await parentSelect.selectOption(target!);
  await cycle.getByRole('button', { name: 'Appliquer' }).click();
  await expect(page.getByText(/l'unité deviendrait sa propre unité parente/)).toBeVisible();
  await cycle.getByRole('button', { name: 'Annuler' }).click();

  // Fermeture refusée tant que des sous-unités sont rattachées
  await panel.getByRole('button', { name: 'Fermer', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: "Fermer l'unité" }).click();
  await expect(page.getByText(/Des sous-unités y sont encore rattachées/)).toBeVisible();
  // La boîte reste ouverte après un refus (rien n'est perdu) : on l'abandonne
  await page.getByRole('dialog').getByRole('button', { name: 'Annuler' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('embauche un collaborateur, protège ses données C3 et l’affecte à date', async () => {
  await nav('Collaborateurs').click();
  await page.getByRole('button', { name: 'Embaucher' }).click();
  const hire = page.getByRole('dialog');
  await hire.getByLabel('Prénom').fill('Yasmine');
  await hire.getByLabel('Nom', { exact: true }).fill('Idrissi');
  await hire.getByLabel('Date de naissance').fill('1992-03-08');
  await hire.getByLabel("Date d'entrée").fill('2026-01-15');
  const unit = hire.getByLabel('Unité', { exact: true });
  await unit.selectOption(
    (await unit.locator('option', { hasText: 'Capital humain' }).getAttribute('value'))!,
  );
  await hire.getByRole('button', { name: 'Embaucher' }).click();
  await expect(page.getByRole('heading', { name: 'Yasmine Idrissi' })).toBeVisible();
  await expect(page.getByText('Atlas Maroc SA · 000001')).toBeVisible();
  // Administrateur : droit C2 → date de naissance visible
  await expect(
    page.getByRole('region', { name: 'Identité' }).getByText('8 mars 1992'),
  ).toBeVisible();

  // Pièce d'identité (C3) : chiffrée, masquée ; affichage complet journalisé
  const docs = page.getByRole('region', { name: "Pièces d'identité" });
  await docs.getByRole('button', { name: 'Ajouter' }).click();
  const doc = page.getByRole('dialog');
  await doc.getByLabel('Numéro').fill('BK123456');
  await doc.getByRole('button', { name: 'Ajouter' }).click();
  await expect(docs.getByText('•••• 3456')).toBeVisible();
  await docs.getByRole('button', { name: 'Afficher' }).click();
  const reauth = page.getByRole('heading', { name: 'Confirmez votre identité' });
  await expect(docs.getByText('BK123456').or(reauth)).toBeVisible();
  if (await reauth.isVisible()) {
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Mot de passe').fill(ADMIN_PASSWORD);
    await dialog
      .getByLabel("Code de votre application d'authentification")
      .fill(totpCode(adminSecret));
    await dialog.getByRole('button', { name: 'Confirmer' }).click();
  }
  await expect(docs.getByText('BK123456')).toBeVisible();

  // Mutation datée vers Finances au 01/06/2026 : historique conservé
  const employment = page.getByRole('region', { name: 'Emploi — Atlas Maroc SA' });
  await employment.getByRole('button', { name: "Changer l'affectation" }).click();
  const change = page.getByRole('dialog');
  await change.getByLabel("Date d'effet").fill('2026-06-01');
  const target = change.getByLabel('Unité', { exact: true });
  await target.selectOption(
    (await target.locator('option', { hasText: 'Finances' }).getAttribute('value'))!,
  );
  await change.getByRole('button', { name: 'Appliquer' }).click();
  await expect(page.getByText('Affectation mise à jour.')).toBeVisible();
  await expect(employment.getByRole('listitem')).toHaveCount(2);

  // Organigramme des personnes : Yasmine apparaît dans Finances aujourd'hui
  await nav('Organisation').click();
  await page.getByRole('tab', { name: 'Arborescence' }).click();
  await page
    .getByRole('tree')
    .getByRole('button', { name: /Finances/ })
    .click();
  await expect(
    page
      .getByRole('region', { name: 'Unité sélectionnée' })
      .getByRole('link', { name: 'Yasmine Idrissi' }),
  ).toBeVisible();
});

test('paramètre les référentiels puis gère contrat, avenant, mouvement et départ', async () => {
  // Référentiels : type à durée déterminée et motif de départ
  await nav('Collaborateurs').click();
  await page.getByRole('link', { name: 'Référentiels' }).click();
  const types = page.getByRole('region', { name: 'Types de contrat' });
  await types.getByRole('button', { name: 'Nouveau type' }).click();
  let dialog = page.getByRole('dialog');
  await dialog.getByLabel('Code', { exact: true }).fill('CDD');
  await dialog.getByLabel('Libellé (français)').fill('Contrat à durée déterminée');
  await dialog.getByLabel('À durée déterminée (date de fin obligatoire)').check();
  await dialog.getByRole('button', { name: 'Créer' }).click();
  await expect(types.getByText('Contrat à durée déterminée')).toBeVisible();
  const reasons = page.getByRole('region', { name: 'Motifs de départ' });
  await reasons.getByRole('button', { name: 'Nouveau motif' }).click();
  dialog = page.getByRole('dialog');
  await dialog.getByLabel('Code', { exact: true }).fill('DEMISSION');
  await dialog.getByLabel('Libellé (français)').fill('Démission');
  await dialog.getByRole('button', { name: 'Créer' }).click();
  await expect(reasons.getByText('Démission')).toBeVisible();

  // Contrat CDD jusqu'au 31/12/2026 : il apparaît dans les échéances
  await nav('Collaborateurs').click();
  await page.getByRole('cell', { name: 'Yasmine Idrissi' }).click();
  const employment = page.getByRole('region', { name: 'Emploi — Atlas Maroc SA' });
  const contracts = employment.getByRole('region', { name: 'Contrats' });
  await contracts.getByRole('button', { name: 'Nouveau contrat' }).click();
  dialog = page.getByRole('dialog');
  await dialog.getByLabel('Date de fin').fill('2026-12-31');
  await dialog.getByLabel("Fin de période d'essai").fill('2026-03-15');
  await dialog.getByRole('button', { name: 'Nouveau contrat' }).click();
  await expect(page.getByText('Contrat enregistré.')).toBeVisible();
  await expect(contracts.getByText('En cours')).toBeVisible();
  // Règle serveur traduite : un second contrat sur la même période est refusé
  await contracts.getByRole('button', { name: 'Nouveau contrat' }).click();
  dialog = page.getByRole('dialog');
  await dialog.getByLabel('Date de début').fill('2026-06-01');
  await dialog.getByLabel('Date de fin').fill('2026-09-01');
  await dialog.getByRole('button', { name: 'Nouveau contrat' }).click();
  await expect(
    page.getByText('Un autre contrat couvre déjà une partie de cette période.'),
  ).toBeVisible();
  await dialog.getByRole('button', { name: 'Annuler' }).click();

  await nav('Collaborateurs').click();
  await expect(
    page.getByRole('region', { name: /Échéances/ }).getByText(/fin de contrat le 31 déc\. 2026/),
  ).toBeVisible();
  await page.getByRole('cell', { name: 'Yasmine Idrissi' }).click();

  // Avenant de prolongation : tracé avec l'ancienne et la nouvelle date
  await contracts.getByRole('button', { name: 'Avenant' }).click();
  dialog = page.getByRole('dialog');
  await dialog.getByLabel('Nouvelle date de fin').fill('2027-06-30');
  await dialog.getByLabel('Description').fill('Prolongation pour surcroît d’activité');
  await dialog.getByRole('button', { name: 'Avenant' }).click();
  await expect(page.getByText('Avenant enregistré.')).toBeVisible();
  await contracts.getByText('Avenants (1)').click();
  await expect(contracts.getByText('Prolongation pour surcroît d’activité')).toBeVisible();

  // Mouvement sans circuit actif : appliqué directement par l'administrateur
  const movements = employment.getByRole('region', { name: 'Mouvements' });
  await movements.getByRole('button', { name: 'Demander un mouvement' }).click();
  dialog = page.getByRole('dialog');
  await dialog.getByLabel('Nature').selectOption({ label: 'Temps de travail' });
  await dialog.getByLabel("Date d'effet").fill('2026-12-01');
  await dialog.getByLabel('Temps de travail').fill('0.8');
  await dialog.getByRole('button', { name: 'Envoyer' }).click();
  await expect(page.getByText('Demande enregistrée.')).toBeVisible();
  await expect(movements.getByText('Appliqué')).toBeVisible();

  // Départ planifié : contrat écourté, tâches de départ, puis annulation qui rétablit tout
  const departure = employment.getByRole('region', { name: 'Départ' });
  await departure.getByRole('button', { name: 'Enregistrer un départ' }).click();
  dialog = page.getByRole('dialog');
  await dialog.getByLabel('Dernier jour travaillé').fill('2027-03-31');
  await dialog.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(page.getByText('Départ enregistré.')).toBeVisible();
  await expect(departure.getByText('Planifié')).toBeVisible();
  await expect(departure.getByText(/L'accès sera désactivé automatiquement/)).toBeVisible();
  // Case pilotée par le serveur : cochée une fois l'enregistrement confirmé
  await departure.getByLabel('Restitution du matériel').click();
  await expect(page.getByText('Tâche mise à jour.')).toBeVisible();
  await expect(departure.getByLabel('Restitution du matériel')).toBeChecked();
  await expect(departure.getByText(new RegExp(`faite par ${ADMIN_NAME}`))).toBeVisible();
  await departure.getByRole('button', { name: 'Annuler le départ' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Annuler le départ' }).click();
  await expect(departure.getByText('Aucun départ enregistré.')).toBeVisible();
  await expect(contracts.getByText(/Du 15 janv\. 2026 au 30 juin 2027/)).toBeVisible();
});

test('dépose un document chiffré, le télécharge, refuse un fichier infecté, ajoute une photo', async () => {
  // Référentiel : type de document C1
  await nav('Collaborateurs').click();
  await page.getByRole('link', { name: 'Référentiels' }).click();
  const types = page.getByRole('region', { name: 'Types de document' });
  await types.getByRole('button', { name: 'Nouveau type' }).click();
  let dialog = page.getByRole('dialog');
  await dialog.getByLabel('Code', { exact: true }).fill('CONTRAT_SIGNE');
  await dialog.getByLabel('Libellé (français)').fill('Contrat signé');
  await dialog.getByRole('button', { name: 'Créer' }).click();
  await expect(types.getByText('Contrat signé')).toBeVisible();

  // Dépôt d'un PDF : contrôlé, analysé, chiffré ; titre proposé depuis le nom du fichier
  await nav('Collaborateurs').click();
  await page.getByRole('cell', { name: 'Yasmine Idrissi' }).click();
  const documents = page.getByRole('region', { name: 'Documents', exact: true });
  const content = samplePdf();
  await documents.getByRole('button', { name: 'Ajouter un document' }).click();
  dialog = page.getByRole('dialog');
  await dialog.getByLabel('Fichier').setInputFiles({
    name: 'contrat-yasmine.pdf',
    mimeType: 'application/pdf',
    buffer: content,
  });
  await expect(dialog.getByLabel('Titre')).toHaveValue('contrat-yasmine');
  await dialog.getByRole('button', { name: 'Déposer' }).click();
  await expect(page.getByText('Document déposé.')).toBeVisible();
  await expect(documents.getByText('contrat-yasmine', { exact: true })).toBeVisible();

  // Téléchargement : contenu restitué à l'identique, sous son nom
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    documents.getByRole('button', { name: /Télécharger/ }).click(),
  ]);
  expect(download.suggestedFilename()).toBe('contrat-yasmine.pdf');
  expect(readFileSync(await download.path())).toEqual(content);

  // Fichier infecté (signature de test EICAR) : refusé, rien n'est conservé
  await documents.getByRole('button', { name: 'Ajouter un document' }).click();
  dialog = page.getByRole('dialog');
  await dialog.getByLabel('Fichier').setInputFiles({
    name: 'piege.pdf',
    mimeType: 'application/pdf',
    buffer: samplePdf(`/Title (${EICAR}) `),
  });
  await dialog.getByRole('button', { name: 'Déposer' }).click();
  await expect(page.getByText(/L'antivirus a détecté une menace/)).toBeVisible();
  await dialog.getByRole('button', { name: 'Annuler' }).click();
  await expect(documents.getByRole('listitem')).toHaveCount(1);

  // Photo : ré-encodée par le serveur, affichée depuis l'API
  await page.getByLabel('Changer la photo').setInputFiles({
    name: 'photo.png',
    mimeType: 'image/png',
    buffer: Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==',
      'base64',
    ),
  });
  await expect(page.getByText('Photo mise à jour.')).toBeVisible();
  await expect(page.getByRole('img', { name: 'Photo de Yasmine Idrissi' })).toBeVisible();

  // Suppression du document (et de son contenu stocké) ; la pièce d'identité reste en place
  await documents.getByRole('button', { name: 'Supprimer le document — contrat-yasmine' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Supprimer le document' }).click();
  await expect(documents.getByText('Aucun document.')).toBeVisible();
  await expect(
    page.getByRole('region', { name: "Pièces d'identité" }).getByText('•••• 3456'),
  ).toBeVisible();
});

test('importe des intitulés de poste : modèle, refus de fichier, simulation, exécution', async () => {
  await nav('Imports').click();
  await page.getByLabel("Type d'import").selectOption({ label: 'Intitulés de poste' });
  const [template] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Télécharger le modèle' }).click(),
  ]);
  expect(template.suggestedFilename()).toBe('modele-jobs.csv');
  expect(readFileSync(await template.path(), 'utf8')).toContain('code;label_fr;label_en;label_ar');

  // Fichier inexploitable : refus global, colonnes en cause listées
  await page.getByLabel('Fichier').setInputFiles({
    name: 'postes.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('code;libelle\r\nA;B\r\n'),
  });
  await page.getByRole('button', { name: 'Déposer et simuler' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'colonne inconnue' })).toBeVisible();
  await expect(
    page.getByRole('alert').filter({ hasText: 'colonne obligatoire absente' }),
  ).toBeVisible();

  // Fichier correct : simulation (une ligne en anomalie), puis exécution de la ligne valide
  await page.getByLabel('Fichier').setInputFiles({
    name: 'postes.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(
      'code;label_fr\r\nGESTIONNAIRE_PAIE;Gestionnaire de paie\r\nSANS_LIBELLE;\r\n',
    ),
  });
  await page.getByRole('button', { name: 'Déposer et simuler' }).click();
  const summary = page.getByRole('region', { name: 'Synthèse' });
  await expect(summary.getByText('Simulé', { exact: true })).toBeVisible();
  const rowsRegion = page.getByRole('region', { name: 'Lignes et anomalies' });
  await expect(rowsRegion.getByText('valeur invalide')).toBeVisible();
  await page.getByRole('button', { name: 'Exécuter (1 ligne valide)' }).click();
  await expect(summary.getByText('Terminé', { exact: true })).toBeVisible();
  await expect(
    rowsRegion
      .getByRole('listitem')
      .filter({ hasText: 'GESTIONNAIRE_PAIE' })
      .getByText('Appliquées', { exact: true }),
  ).toBeVisible();

  // L'intitulé importé est disponible dans l'organisation
  await nav('Organisation').click();
  await page.getByRole('tab', { name: 'Intitulés de poste' }).click();
  await expect(page.getByText('Gestionnaire de paie')).toBeVisible();
});

test('congés : paramétrage, droits acquis, saisie RH calculée par le serveur, annulation', async () => {
  // Semaine future du lundi au vendredi, dans une même année ; mercredi férié
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  const today = new Date(`${iso(new Date())}T00:00:00Z`);
  const monday = new Date(today);
  monday.setUTCDate(today.getUTCDate() + ((8 - today.getUTCDay()) % 7 || 7));
  if (new Date(monday.getTime() + 4 * 86_400_000).getUTCFullYear() !== monday.getUTCFullYear()) {
    monday.setUTCDate(monday.getUTCDate() + 7);
  }
  const day = (offset: number) => iso(new Date(monday.getTime() + offset * 86_400_000));
  const year = monday.getUTCFullYear();

  // Paramétrage : type décompté d'un solde, horaire par défaut, calendrier férié du pays
  await nav('Congés').click();
  await expect(page.getByRole('heading', { name: 'Congés', exact: true })).toBeVisible();
  await page.locator('main').getByRole('link', { name: 'Paramétrage' }).click();
  const types = page.getByRole('region', { name: 'Types de congé' });
  await types.getByRole('button', { name: 'Nouveau type' }).click();
  let dialog = page.getByRole('dialog');
  await dialog.getByLabel('Code', { exact: true }).fill('CP');
  await dialog.getByLabel('Libellé (français)').fill('Congé payé');
  await expect(dialog.getByLabel("Décompté d'un solde annuel")).toBeChecked();
  await dialog.getByRole('button', { name: 'Créer' }).click();
  await expect(types.getByText('Congé payé')).toBeVisible();

  const schedules = page.getByRole('region', { name: 'Horaires de travail' });
  await schedules.getByRole('button', { name: 'Nouvel horaire' }).click();
  dialog = page.getByRole('dialog');
  await dialog.getByLabel('Code', { exact: true }).fill('STD');
  await dialog.getByLabel('Libellé (français)').fill('Semaine standard');
  await dialog.getByLabel('Horaire par défaut').check();
  await dialog.getByRole('button', { name: 'Créer' }).click();
  await expect(schedules.getByText('Semaine standard')).toBeVisible();
  await expect(schedules.getByText('Par défaut', { exact: true })).toBeVisible();

  const calendars = page.getByRole('region', { name: 'Jours fériés', exact: true });
  await calendars.getByRole('button', { name: 'Nouveau calendrier' }).click();
  dialog = page.getByRole('dialog');
  await dialog.getByLabel('Code', { exact: true }).fill('FERIES_MA');
  await dialog.getByLabel('Libellé (français)').fill('Fériés Maroc');
  await dialog.getByLabel('Pays', { exact: true }).fill('MA');
  await dialog.getByRole('button', { name: 'Créer' }).click();
  await expect(calendars.getByText('Fériés Maroc')).toBeVisible();
  await calendars.getByRole('button', { name: 'Jours fériés', exact: true }).click();
  dialog = page.getByRole('dialog');
  await dialog.getByLabel('Date', { exact: true }).fill(day(2));
  await dialog.getByLabel('Libellé (français)').fill('Fête E2E');
  await dialog.getByRole('button', { name: 'Ajouter' }).click();
  await expect(page.getByText('Jour férié ajouté.')).toBeVisible();
  await expect(dialog.getByText('Fête E2E')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(
    page.getByRole('region', { name: 'Établissements' }).getByText('Siège Casablanca'),
  ).toBeVisible();

  // Gestion RH : 10 jours acquis pour Yasmine (écriture justifiée du grand livre)
  await nav('Congés').click();
  await page.getByRole('tab', { name: 'Équipe' }).click();
  const desk = page.getByRole('region', { name: 'Gestion RH' });
  await desk.getByLabel('Rechercher un collaborateur').fill('Yasmine');
  await desk.getByRole('button', { name: /Yasmine Idrissi/ }).click();
  await desk.getByRole('button', { name: 'Soldes', exact: true }).click();
  dialog = page.getByRole('dialog');
  await dialog.getByLabel('Année du solde').fill(String(year));
  await dialog.getByLabel('Jours', { exact: true }).fill('10');
  await dialog.getByLabel("Date d'effet").fill(`${year}-01-01`);
  await dialog.getByLabel('Justification').fill('Droits acquis E2E');
  await dialog.getByRole('button', { name: "Enregistrer l'écriture" }).click();
  await expect(page.getByText('Écriture enregistrée.')).toBeVisible();
  await expect(dialog.getByText('10 jours disponibles')).toBeVisible();
  await page.keyboard.press('Escape');

  // Saisie RH : la durée vient du serveur (week-end refusé, mercredi férié non décompté)
  await desk.getByRole('button', { name: 'Saisir une absence' }).click();
  dialog = page.getByRole('dialog');
  await dialog.getByLabel('Du', { exact: true }).fill(day(5));
  await dialog.getByLabel('Au', { exact: true }).fill(day(5));
  await expect(
    dialog.getByText('La période ne comporte aucun jour travaillé (repos ou jours fériés).'),
  ).toBeVisible();
  await dialog.getByLabel('Du', { exact: true }).fill(day(0));
  await dialog.getByLabel('Au', { exact: true }).fill(day(4));
  await expect(dialog.getByText('4 jours', { exact: true })).toBeVisible();
  await expect(dialog.getByText(/Non décomptés : .*\(férié\)/)).toBeVisible();
  await expect(dialog.getByText('Disponible : 10 — après cette demande : 6')).toBeVisible();
  await dialog.getByRole('button', { name: 'Envoyer' }).click();
  await expect(page.getByText('Absence enregistrée.')).toBeVisible();

  const team = page.getByRole('region', { name: "Demandes de l'équipe" });
  const request = team.getByRole('listitem').filter({ hasText: 'Yasmine Idrissi' });
  await expect(request.getByText('Validée', { exact: true })).toBeVisible();
  await expect(request.getByText('Saisie RH', { exact: true })).toBeVisible();

  // Calendrier d'équipe du mois concerné : absence visible avec son type (droit de gestion)
  const calendar = page.getByRole('region', { name: "Calendrier de l'équipe" });
  const months =
    (monday.getUTCFullYear() - today.getUTCFullYear()) * 12 +
    monday.getUTCMonth() -
    today.getUTCMonth();
  for (let i = 0; i < months; i++) {
    await calendar.getByRole('button', { name: 'Mois suivant' }).click();
  }
  await expect(calendar.getByRole('rowheader', { name: 'Yasmine Idrissi' })).toBeVisible();
  await expect(calendar.getByText(`${day(0)} : Congé payé · journée`)).toBeAttached();
  await expect(calendar.getByText(`${day(2)} :`)).toHaveCount(0);

  // Annulation : jours restitués au solde (écriture de restitution)
  await request.getByRole('button', { name: "Annuler l'absence" }).click();
  await page.getByRole('dialog').getByRole('button', { name: "Annuler l'absence" }).click();
  await expect(page.getByText('Absence annulée.')).toBeVisible();
  await expect(request.getByText('Annulée', { exact: true })).toBeVisible();
  await desk.getByRole('button', { name: 'Soldes', exact: true }).click();
  dialog = page.getByRole('dialog');
  await expect(dialog.getByText('10 jours disponibles')).toBeVisible();
  await dialog.getByText('3 écritures').click();
  await expect(dialog.getByText(/Restitution/)).toBeVisible();
  await page.keyboard.press('Escape');
});

test('congés : arrêt maladie avec justificatif C3, calcul des droits, fiche collaborateur', async () => {
  const iso = (offset: number) =>
    new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

  // Type de document C3 pour les certificats médicaux
  await nav('Collaborateurs').click();
  await page.getByRole('link', { name: 'Référentiels' }).click();
  const docTypes = page.getByRole('region', { name: 'Types de document' });
  await docTypes.getByRole('button', { name: 'Nouveau type' }).click();
  let dialog = page.getByRole('dialog');
  await dialog.getByLabel('Code', { exact: true }).fill('CERTIF');
  await dialog.getByLabel('Libellé (français)').fill('Certificat médical');
  await dialog.getByLabel('Confidentialité par défaut').selectOption('C3');
  await dialog.getByRole('button', { name: 'Créer' }).click();
  await expect(docTypes.getByText('Certificat médical')).toBeVisible();

  // Type « Arrêt maladie » : jours calendaires, non décompté, justificatif exigé
  await nav('Congés').click();
  await page.locator('main').getByRole('link', { name: 'Paramétrage' }).click();
  const types = page.getByRole('region', { name: 'Types de congé' });
  await types.getByRole('button', { name: 'Nouveau type' }).click();
  dialog = page.getByRole('dialog');
  await dialog.getByLabel('Code', { exact: true }).fill('MAL');
  await dialog.getByLabel('Libellé (français)').fill('Arrêt maladie');
  await dialog.getByLabel('Catégorie', { exact: true }).selectOption('SICK');
  await dialog.getByLabel('Décompte', { exact: true }).selectOption('CALENDAR_DAYS');
  await dialog.getByLabel("Décompté d'un solde annuel").uncheck();
  await dialog.getByLabel('Type de document').selectOption({ label: 'Certificat médical (C3)' });
  await dialog.getByLabel('Justificatif exigé').check();
  await dialog.getByRole('button', { name: 'Créer' }).click();
  await expect(types.getByText('Arrêt maladie')).toBeVisible();
  await expect(types.getByText('Justificatif exigé', { exact: true })).toBeVisible();

  // Calcul des droits à la demande : aucun type n'a de règle d'acquisition
  await page
    .getByRole('region', { name: 'Calcul des droits' })
    .getByRole('button', { name: 'Calculer maintenant' })
    .click();
  await expect(page.getByText(/Droits déjà à jour/)).toBeVisible();

  // Saisie RH d'un arrêt de 2 jours (calendaires) pour Yasmine, puis dépôt du certificat
  await nav('Congés').click();
  await page.getByRole('tab', { name: 'Équipe' }).click();
  const desk = page.getByRole('region', { name: 'Gestion RH' });
  await desk.getByLabel('Rechercher un collaborateur').fill('Yasmine');
  await desk.getByRole('button', { name: /Yasmine Idrissi/ }).click();
  await desk.getByRole('button', { name: 'Saisir une absence' }).click();
  dialog = page.getByRole('dialog');
  await dialog.getByLabel('Type de congé').selectOption({ label: 'Arrêt maladie' });
  await dialog.getByLabel('Du', { exact: true }).fill(iso(40));
  await dialog.getByLabel('Au', { exact: true }).fill(iso(41));
  await expect(dialog.getByText('2 jours', { exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: 'Envoyer' }).click();
  await expect(page.getByText('Absence enregistrée.')).toBeVisible();
  const team = page.getByRole('region', { name: "Demandes de l'équipe" });
  const sick = team.getByRole('listitem').filter({ hasText: 'Arrêt maladie' });
  await expect(sick.getByText('Justificatif manquant', { exact: true })).toBeVisible();
  await sick.getByLabel('Joindre le justificatif').setInputFiles({
    name: 'certificat.pdf',
    mimeType: 'application/pdf',
    buffer: samplePdf(),
  });
  await expect(page.getByText('Justificatif enregistré (confidentiel, au dossier).')).toBeVisible();
  await expect(sick.getByText('Justificatif fourni', { exact: true })).toBeVisible();

  // Fiche collaborateur : soldes et absences ; le certificat est au dossier (C3)
  await nav('Collaborateurs').click();
  await page.getByRole('cell', { name: 'Yasmine Idrissi' }).click();
  const leave = page.getByRole('region', { name: 'Congés', exact: true });
  await expect(leave.getByText('10 jours disponibles')).toBeVisible();
  await expect(
    leave
      .getByRole('listitem')
      .filter({ hasText: 'Arrêt maladie' })
      .getByText('Justificatif fourni', { exact: true }),
  ).toBeVisible();
  await expect(
    page
      .getByRole('region', { name: 'Documents', exact: true })
      .getByText(`Justificatif MAL — ${iso(40)} → ${iso(41)}`, { exact: true }),
  ).toBeVisible();
});

/** Action critique : confirme son identité si l'API la demande, puis attend le résultat */
async function confirmIdentityIfAsked(expected: Locator) {
  const reauth = page.getByRole('heading', { name: 'Confirmez votre identité' });
  await expect(expected.or(reauth)).toBeVisible();
  if (await reauth.isVisible()) {
    const dialog = page.getByRole('dialog').filter({ has: reauth });
    await dialog.getByLabel('Mot de passe').fill(ADMIN_PASSWORD);
    await dialog
      .getByLabel("Code de votre application d'authentification")
      .fill(totpCode(adminSecret));
    await dialog.getByRole('button', { name: 'Confirmer' }).click();
  }
  await expect(expected).toBeVisible();
}

test('paie : pack Maroc à valider, séparation des tâches, éléments de paie, simulation expliquée', async () => {
  await nav('Paie').click();
  await expect(page.getByRole('heading', { name: 'Paie', exact: true })).toBeVisible();
  // Onglet par défaut d'un gestionnaire de paie : les périodes ; les règles se paramètrent à côté
  await page.getByRole('tab', { name: 'Règles de paie' }).click();
  await page.getByRole('button', { name: 'Installer' }).click();
  await expect(page.getByText('Pack installé : un brouillon a été créé.')).toBeVisible();
  const version = page.getByRole('region', { name: 'Version 1' });
  await expect(version.getByText(/validation facultative/)).toBeVisible();
  await version.getByRole('tab', { name: /Constantes/ }).click();
  await expect(version.getByLabel('Valeur de CNSS_CEILING')).toHaveValue('6000');
  await version.getByRole('button', { name: 'Publier' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Publier' }).click();
  await expect(page.getByText('Version publiée.')).toBeVisible();

  // L'administrateur a publié la version : il ne peut pas la valider (expert distinct)
  await version.getByRole('button', { name: 'Valider (expert paie)' }).click();
  const validation = page.getByRole('dialog').filter({ hasText: 'Valider les règles de paie' });
  await validation.getByLabel('Attestation').fill('Taux CNSS, AMO et barème IR 2025 vérifiés.');
  await validation.getByRole('button', { name: 'Valider (expert paie)' }).click();
  await confirmIdentityIfAsked(page.getByText(/Séparation des tâches/));
  await validation.getByRole('button', { name: 'Annuler' }).click();

  // Nouvelle version : rubrique créée avec l'assistant, rubrique désactivée (brouillon daté)
  await page.getByRole('button', { name: 'Nouvelle version' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Créer le brouillon' }).click();
  const draft = page.getByRole('region', { name: 'Version 2' });
  await draft.getByRole('button', { name: 'Nouvelle rubrique (assistant)' }).click();
  const wizard = page.getByRole('dialog');
  await wizard.getByLabel('Code', { exact: true }).fill('SALISSURE');
  await wizard.getByLabel('Libellé (français)').fill('Prime de salissure');
  await expect(wizard.getByText('SALISSURE_AMOUNT * EMPLOYED_DAYS / PERIOD_DAYS')).toBeVisible();
  await wizard.getByRole('button', { name: 'Ajouter au brouillon' }).click();
  await draft.getByRole('switch', { name: 'Rubrique MEAL_EXEMPT active' }).uncheck();
  await draft.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(page.getByText('Brouillon enregistré.')).toBeVisible();
  await expect(draft.getByRole('cell', { name: 'SALISSURE', exact: true })).toBeVisible();
  await expect(
    draft.getByRole('row').filter({ hasText: 'MEAL_EXEMPT' }).getByText('Désactivée'),
  ).toBeVisible();

  // Jeu de règles créé par le client, sans pack : Côte d'Ivoire à partir d'un socle vide
  await page.getByRole('button', { name: 'Nouveau jeu de règles' }).click();
  const createSet = page.getByRole('dialog');
  await createSet.getByLabel('Pays', { exact: true }).selectOption('CI');
  await createSet.getByLabel('Nom (français)').fill('Côte d’Ivoire');
  await createSet.getByRole('button', { name: 'Créer le brouillon' }).click();
  await expect(
    page.getByText('Jeu de règles créé : complétez le brouillon puis publiez-le.'),
  ).toBeVisible();
  const ivorian = page.getByRole('region', { name: 'Version 1' });
  await expect(ivorian.getByRole('cell', { name: 'SALARY_BASE', exact: true })).toBeVisible();
  await ivorian.getByRole('tab', { name: /Barèmes/ }).click();
  await ivorian.getByRole('button', { name: 'Ajouter un barème' }).click();
  const scaleDialog = page.getByRole('dialog');
  await scaleDialog.getByLabel('Code', { exact: true }).fill('ITS');
  await scaleDialog.getByLabel('Libellé (français)').fill('Impôt sur les traitements');
  await scaleDialog.getByRole('button', { name: 'Appliquer' }).click();
  await ivorian.getByRole('button', { name: 'Enregistrer' }).click();
  // La notification du brouillon précédent peut encore être affichée : la plus récente
  await expect(page.getByText('Brouillon enregistré.').last()).toBeVisible();
  const download = page.waitForEvent('download');
  await ivorian.getByRole('button', { name: 'Exporter' }).click();
  expect((await download).suggestedFilename()).toBe('regles-paie-CI-v1.json');

  // Éléments de paie du dossier (C3) : lecture après authentification récente
  await nav('Collaborateurs').click();
  await page.getByRole('cell', { name: 'Yasmine Idrissi' }).click();
  const pay = page.getByRole('region', { name: 'Éléments de paie' });
  await pay.getByRole('button', { name: 'Afficher les éléments de paie' }).click();
  await confirmIdentityIfAsked(pay.getByText('Aucun élément de paie pour ce contrat.'));
  await pay.getByRole('button', { name: 'Nouvelle situation' }).click();
  const situation = page.getByRole('dialog');
  await situation.getByLabel('Salaire de base mensuel').fill('8000');
  await situation.getByLabel('Personnes à charge').fill('2');
  await situation.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(page.getByText('Éléments de paie enregistrés.')).toBeVisible();
  await expect(pay.getByText(/8\s000,00\sMAD/)).toBeVisible();

  // Simulation depuis le dossier : salaire, ancienneté et charges de famille viennent du dossier
  await nav('Paie').click();
  await page.getByRole('tab', { name: 'Simulation' }).click();
  const employee = page.getByLabel('Collaborateur', { exact: true });
  await expect(employee.locator('option', { hasText: 'Yasmine Idrissi' })).toBeAttached();
  await employee.selectOption(
    (await employee.locator('option', { hasText: 'Yasmine Idrissi' }).getAttribute('value'))!,
  );
  await page.getByRole('button', { name: 'Calculer' }).click();
  const payslip = page.getByRole('region', { name: 'Bulletin simulé' });
  // 8 000 brut, 2 personnes à charge, moins de 2 ans : net 7 356,99 (calcul détaillé : docs/payroll)
  await expect(payslip.getByText(/7\s356,99\sMAD/)).toBeVisible();
  await payslip.getByText('CNSS — prestations sociales').click();
  await expect(payslip.getByText(/Plafond appliqué/)).toBeVisible();
  await shot('payroll-simulation');

  // Paie réelle : période du mois, calcul par lots en arrière-plan, résultats (C3)
  await page.getByRole('tab', { name: 'Périodes de paie' }).click();
  await page.getByRole('button', { name: 'Nouvelle période' }).click();
  const create = page.getByRole('dialog');
  const company = create.getByLabel('Société');
  await company.selectOption(
    (await company.locator('option', { hasText: 'Atlas Maroc SA' }).getAttribute('value'))!,
  );
  await create.getByRole('button', { name: 'Nouvelle période' }).click();
  await expect(page.getByText('Période ouverte.')).toBeVisible();
  await expect(
    page.getByRole('heading', { name: /^Paie \d{4}-\d{2} — Atlas Maroc SA$/ }),
  ).toBeVisible();
  const contracts = page.getByRole('region', { name: 'Contrats de la période' });
  await expect(contracts.getByText('Yasmine Idrissi')).toBeVisible();
  await page.getByRole('button', { name: 'Calculer la paie' }).click();
  await expect(page.getByText('Calcul lancé : il se poursuit en arrière-plan.')).toBeVisible();
  // Suivi en direct jusqu'à la fin du calcul
  await expect(page.getByText(/^Calcul (terminé|avec erreurs) :/)).toBeVisible({ timeout: 30_000 });
  const yasmine = contracts.getByRole('row').filter({ hasText: 'Yasmine Idrissi' });
  await expect(yasmine.getByText('Calculé', { exact: true })).toBeVisible();
  const results = page.getByRole('region', { name: 'Résultats du calcul' });
  await results.getByRole('button', { name: 'Afficher les montants' }).click();
  await confirmIdentityIfAsked(results.getByRole('row').filter({ hasText: 'Yasmine Idrissi' }));
  await expect(
    results
      .getByRole('row')
      .filter({ hasText: 'Yasmine Idrissi' })
      .getByText(/7\s356,99/),
  ).toBeVisible();
  await results
    .getByRole('row')
    .filter({ hasText: 'Yasmine Idrissi' })
    .getByRole('button', { name: 'Bulletin' })
    .click();
  const slip = page.getByRole('dialog');
  await expect(
    slip.getByRole('heading', { name: 'Bulletin — Yasmine Idrissi' }).first(),
  ).toBeVisible();
  await expect(slip.getByText('Dossier', { exact: true }).first()).toBeVisible();
  await shot('payroll-period');
  await slip.getByRole('button', { name: 'Fermer' }).click();
  // Bulletin PDF (provisoire : période non clôturée)
  const pdf = page.waitForEvent('download');
  await results
    .getByRole('row')
    .filter({ hasText: 'Yasmine Idrissi' })
    .getByRole('button', { name: /^PDF/ })
    .click();
  expect((await pdf).suggestedFilename()).toMatch(/\.pdf$/);
  // Fichiers de paie (virements, comptabilité, déclarations) : après clôture seulement
  await expect(
    page
      .getByRole('region', { name: 'Fichiers de paie' })
      .getByText(/se produisent une fois la période clôturée/),
  ).toBeVisible();

  // Modèle de bulletin du pays : réglages guidés, aperçu avec des données fictives
  await nav('Paie').click();
  await page.getByRole('tab', { name: 'Modèles de bulletin' }).click();
  const templates = page.getByRole('region', { name: 'Modèles de bulletin' });
  await expect(
    templates.getByText("Aucun modèle : les réglages par défaut s'appliquent."),
  ).toBeVisible();
  await templates.getByRole('button', { name: 'Nouveau modèle' }).click();
  const editor = page.getByRole('dialog');
  await editor.getByLabel('Nom', { exact: true }).fill('Bulletin Maroc');
  await editor.getByRole('button', { name: 'Ajouter un identifiant' }).click();
  await editor.getByLabel('Libellé', { exact: true }).fill('N° CNSS');
  await editor.getByLabel('Valeur', { exact: true }).fill('1234567');
  await editor.getByLabel('Cotisations patronales', { exact: true }).uncheck();
  const preview = page.waitForResponse((r) => r.url().includes('/payslip-templates/preview'));
  await editor.getByRole('button', { name: 'Aperçu' }).click();
  expect((await preview).status()).toBe(200);
  await editor.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(page.getByText('Modèle enregistré.')).toBeVisible();
  await expect(
    templates
      .getByRole('row')
      .filter({ hasText: 'Bulletin Maroc' })
      .getByText('Pays', { exact: true }),
  ).toBeVisible();
  // Espace personnel : aucun bulletin tant qu'aucun mois n'est clôturé
  await nav('Mes bulletins').click();
  await expect(page.getByText("Aucun bulletin disponible pour l'instant.")).toBeVisible();

  // Élément récurrent propre au collaborateur : prime de transport sur sa fiche
  await nav('Collaborateurs').click();
  await expect(page).toHaveURL(/\/fr\/app\/employees$/);
  await page.getByRole('cell', { name: 'Yasmine Idrissi' }).click();
  const payCard = page.getByRole('region', { name: 'Éléments de paie' });
  await payCard.getByRole('button', { name: 'Afficher les éléments de paie' }).click();
  const recurring = payCard.getByRole('region', { name: 'Éléments récurrents' });
  await confirmIdentityIfAsked(recurring.getByText('Aucun élément récurrent pour ce contrat.'));
  await recurring.getByRole('button', { name: 'Ajouter un élément' }).click();
  const itemDialog = page.getByRole('dialog');
  await itemDialog.getByLabel('Élément').selectOption({ label: 'Prime de transport' });
  await itemDialog.getByLabel('Montant mensuel').fill('300');
  await itemDialog.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(
    page.getByText('Élément enregistré : il sera repris par les prochains calculs de paie.'),
  ).toBeVisible();
  await expect(
    recurring.getByRole('row').filter({ hasText: 'Prime de transport' }).getByText('300,00'),
  ).toBeVisible();

  // Coordonnées bancaires : une demande, validée par une AUTRE personne avant tout virement
  const bankSection = payCard.getByRole('region', { name: 'Coordonnées bancaires' });
  await bankSection.getByRole('button', { name: 'Nouvelles coordonnées' }).click();
  const bankDialog = page.getByRole('dialog');
  await bankDialog.getByLabel('Titulaire du compte').fill('Yasmine Idrissi');
  await bankDialog.getByLabel('IBAN', { exact: true }).fill('MA64 0115 1900 0001 2050 0053 4920');
  await expect(bankDialog.getByText('IBAN invalide (longueur ou clé de contrôle).')).toBeVisible();
  await bankDialog.getByLabel('IBAN', { exact: true }).fill('MA64 0115 1900 0001 2050 0053 4921');
  await bankDialog.getByRole('button', { name: 'Envoyer pour validation' }).click();
  await expect(
    page.getByText('Demande enregistrée : elle doit être validée par une autre personne.'),
  ).toBeVisible();
  const bankRow = bankSection.getByRole('row').filter({ hasText: 'Yasmine Idrissi' });
  await expect(bankRow.getByText('À valider')).toBeVisible();
  await expect(bankRow.getByText('•••• 4921')).toBeVisible();
  // Son auteur ne peut pas la valider ; il peut la retirer
  await expect(bankRow.getByRole('button', { name: 'Valider' })).toHaveCount(0);
  await expect(bankRow.getByRole('button', { name: 'Retirer' })).toBeVisible();

  // Modèle d'export depuis la bibliothèque (à vérifier), aperçu sur données fictives
  await nav('Paie').click();
  await page.getByRole('tab', { name: 'Exports' }).click();
  const exportsCard = page.getByRole('region', { name: "Modèles d'export" });
  await exportsCard.getByRole('button', { name: 'Depuis la bibliothèque' }).click();
  const libraryDialog = page.getByRole('dialog');
  await libraryDialog.getByText('Virements de salaires — CSV générique').click();
  await libraryDialog.getByRole('button', { name: 'Installer' }).click();
  await expect(page.getByText("Modèle installé : vérifiez-le avant de l'utiliser.")).toBeVisible();
  const exportEditor = page.getByRole('dialog');
  await exportEditor.getByRole('tab', { name: 'Aperçu' }).click();
  await exportEditor.getByRole('button', { name: "Générer l'aperçu" }).click();
  await expect(exportEditor.getByLabel("Contenu de l'aperçu")).toContainText(
    'Matricule;Bénéficiaire;Compte;BIC;Montant;Devise;Libellé',
  );
  await shot('payroll-export-preview');
  await exportEditor.getByRole('button', { name: 'Annuler' }).click();
  await expect(
    exportsCard
      .getByRole('row')
      .filter({ hasText: 'Virements de salaires' })
      .getByText('À vérifier'),
  ).toBeVisible();
});

/** Captures d'écran facultatives (revue visuelle) : E2E_SCREENSHOTS_DIR=<dossier> */
const shot = async (name: string) => {
  const dir = process.env['E2E_SCREENSHOTS_DIR'];
  if (dir) await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true });
};

test('identité visuelle : couleur et logo du client, thème sombre retenu', async () => {
  // Page absente du menu personnalisé enregistré avant sa création : accès direct
  await page.goto('/fr/app/branding');
  await expect(page.getByRole('heading', { name: 'Identité visuelle', level: 1 })).toBeVisible();
  await shot('home-light-before');

  const color = page.getByRole('region', { name: 'Couleur principale' });
  await color.getByLabel('Couleur (#rrggbb)').fill('#0f766e');
  await color.getByRole('button', { name: 'Enregistrer la couleur' }).click();
  await expect(page.getByText('Couleur enregistrée.')).toBeVisible();
  // Appliquée à toute l'interface (variables du thème)
  await expect
    .poll(() =>
      page.evaluate(() =>
        getComputedStyle(document.documentElement).getPropertyValue('--brand-primary').trim(),
      ),
    )
    .toBe('#0f766e');

  const logo = page.getByRole('region', { name: 'Logo', exact: true });
  await logo.getByLabel('Choisir un logo').setInputFiles({
    name: 'logo.png',
    mimeType: 'image/png',
    buffer: Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      'base64',
    ),
  });
  await expect(page.getByText('Logo enregistré.')).toBeVisible();
  await expect(
    page.getByRole('img', { name: new RegExp(`^Logo de ${TENANT_NAME}`) }),
  ).toBeVisible();
  await shot('branding-light');

  // Thème sombre : appliqué aussitôt, retenu après rechargement (cookie + compte)
  await page.getByRole('radio', { name: 'Sombre' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  // Couleurs réellement rendues (et pas seulement l'attribut) : luminance du fond, quelle que
  // soit la syntaxe de couleur (le fond est teinté par la couleur du client, ADR-073)
  const background = () =>
    page.evaluate(() => {
      const ctx = document.createElement('canvas').getContext('2d')!;
      ctx.fillStyle = getComputedStyle(document.body).backgroundColor;
      ctx.fillRect(0, 0, 1, 1);
      const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
      return Math.round((0.2126 * r! + 0.7152 * g! + 0.0722 * b!) / 2.55);
    });
  await expect.poll(background).toBeLessThan(12);
  await shot('branding-dark');
  await nav('Accueil').click();
  await expect(page.getByRole('heading', { name: /^Bonjour/ })).toBeVisible();
  await shot('home-dark');
  await page.getByRole('radio', { name: 'Clair' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect.poll(background).toBeGreaterThan(92);
  await shot('home-light');
});

test('paie : profondeur des rappels paramétrable', async () => {
  await page.goto('/fr/app/payroll');
  const depth = page.getByLabel('Profondeur des rappels (mois)');
  await expect(depth).toHaveValue('12');
  await depth.fill('6');
  await page.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(page.getByText('Enregistré.').first()).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('Profondeur des rappels (mois)')).toHaveValue('6');
});

test('mise à niveau : éléments fixes, saisie en masse, import du dossier complet', async () => {
  // Catalogue des éléments fixes : élément du pack (avancé) et nouvel élément dans le brouillon
  await page.goto('/fr/app/payroll');
  await page.getByRole('tab', { name: 'Éléments fixes' }).click();
  await page
    .getByLabel('Règles du pays')
    .selectOption({ label: 'Maroc — secteur privé, paie mensuelle (MA)' });
  await expect(
    page
      .getByRole('article', { name: 'Prime de transport' })
      .getByText('Traitement défini par les règles'),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Ajouter un élément' }).click();
  const element = page.getByRole('dialog', { name: 'Nouvel élément fixe' });
  await element.getByLabel('Libellé (français)').fill('Prime d’assiduité');
  await expect(element.getByLabel('Code', { exact: true })).toHaveValue('PRIME_D_ASSIDUITE');
  await element.getByRole('button', { name: 'Enregistrer dans le brouillon' }).click();
  await expect(page.getByText('Enregistré dans le brouillon des règles.')).toBeVisible();
  await expect(page.getByText(/Modifications en brouillon/)).toBeVisible();

  // Saisie en masse des montants (C3 : authentification récente)
  await page
    .getByRole('article', { name: 'Prime d’assiduité' })
    .getByRole('button', { name: 'Saisir les montants' })
    .click();
  const amounts = page.getByRole('dialog', { name: 'Montants : Prime d’assiduité' });
  await confirmIdentityIfAsked(amounts.getByText('Yasmine Idrissi'));
  await amounts.getByLabel('Nouveau montant pour Yasmine Idrissi').fill('150');
  await amounts.getByRole('button', { name: 'Enregistrer 1 modification' }).click();
  await expect(page.getByText('1 nouveau montant, aucun arrêt.')).toBeVisible();
  await expect(amounts.getByText('150.00')).toBeVisible();
  await amounts.getByRole('button', { name: 'Fermer' }).last().click();

  // Import du dossier complet : modèle avec les éléments fixes du client, mise à jour datée
  await nav('Imports').click();
  await page.getByLabel("Type d'import").selectOption('EMPLOYEE_RECORDS');
  await expect(page.getByText(/Une ligne par personne/)).toBeVisible();
  const [template] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Télécharger le modèle' }).click(),
  ]);
  expect(template.suggestedFilename()).toBe('modele-employee_records.csv');
  const header = readFileSync(await template.path(), 'utf8');
  expect(header).toContain('item_transport_allowance');
  expect(header).toContain('item_prime_d_assiduite_amount');
  const today = new Date().toISOString().slice(0, 10);
  await page.getByLabel('Fichier').setInputFiles({
    name: 'dossiers.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(
      `company_code;employee_number;effective_date;personal_phone\r\nMA01;000001;${today};+212611223344\r\n`,
    ),
  });
  await page.getByRole('button', { name: 'Déposer et simuler' }).click();
  const summary = page.getByRole('region', { name: 'Synthèse' });
  await expect(summary.getByText('Simulé', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Exécuter (1 ligne valide)' }).click();
  await expect(summary.getByText('Terminé', { exact: true })).toBeVisible();
});

test('attestations : modèles standard, délivrance d’une attestation de travail, registre', async () => {
  await page.goto('/fr/app/attestations?tab=templates');
  await expect(
    page.getByRole('heading', { name: 'Attestations et documents RH', level: 1 }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Ajouter les modèles standard' }).click();
  await expect(page.getByText('Modèles standard disponibles.')).toBeVisible();
  await expect(page.getByText('WORK_CERTIFICATE · v1')).toBeVisible();

  await page.getByRole('tab', { name: 'Délivrer' }).click();
  await page.getByLabel('Rechercher un collaborateur').fill('Yasmine');
  await page
    .getByRole('button', { name: /Yasmine/ })
    .first()
    .click();
  await page.locator('#ai-template').selectOption({ label: 'Attestation de travail' });
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Délivrer', exact: true }).click();
  expect((await download).suggestedFilename()).toMatch(/^ATT-\d{4}-\d{5}\.pdf$/);

  await page.getByRole('tab', { name: 'Registre' }).click();
  await expect(page.getByRole('cell', { name: /Yasmine/ })).toBeVisible();
});

test('tableau de bord RH : onglets des modules, analyses, détail, vue enregistrée, objectif, export', async () => {
  await page.goto('/fr/app/analytics');
  await expect(page.getByRole('heading', { name: 'Tableau de bord RH', level: 1 })).toBeVisible();

  // Onglet du module : indicateurs, analyses (pyramide des âges, départs par motif)
  await page.getByRole('tab', { name: 'Effectifs et mouvements' }).click();
  await expect(
    page.getByRole('heading', { name: 'Effectifs et mouvements', level: 2 }),
  ).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Pyramide des âges' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Départs par motif' })).toBeVisible();
  await expect(
    page.getByRole('button', { name: "Taux d'encadrement : voir le détail" }),
  ).toBeVisible();

  // Comparatif par société, puis détail de l'effectif
  await page.getByLabel('Répartir par').selectOption({ label: 'Société' });
  await page.getByRole('button', { name: 'Effectif : voir le détail' }).click();
  const detail = page.getByRole('dialog', { name: 'Effectif' });
  await expect(detail.getByRole('heading', { name: 'Répartition par Société' })).toBeVisible();
  await expect(detail.getByRole('link', { name: /Yasmine/ })).toBeVisible();
  await detail.getByRole('button', { name: 'Fermer' }).first().click();

  // Vue enregistrée, ouverte par défaut
  await page.getByRole('button', { name: 'Enregistrer la vue' }).click();
  const save = page.getByRole('dialog', { name: 'Enregistrer la vue' });
  await save.getByLabel('Nom').fill('Groupe par société');
  await save.getByLabel('Ouvrir le tableau de bord sur cette vue').check();
  await save.getByRole('button', { name: 'Enregistrer la vue' }).click();
  await expect(page.getByText('Vue enregistrée.')).toBeVisible();
  await expect(page.getByLabel('Vue enregistrée')).toHaveValue(/.+/);

  // Objectif sur l'effectif (toutes sociétés)
  await page.getByRole('tab', { name: 'Objectifs et alertes' }).click();
  await page.getByRole('button', { name: 'Nouvel objectif' }).click();
  const target = page.getByRole('dialog', { name: 'Nouvel objectif' });
  await target.getByLabel('Indicateur').selectOption({ label: 'Effectif' });
  await target.getByLabel('Sens').selectOption({ label: 'Au moins (plancher)' });
  await target.getByLabel('Objectif', { exact: true }).fill('1');
  await target.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(page.getByText('Objectif enregistré.')).toBeVisible();
  await page.getByRole('tab', { name: 'Effectifs et mouvements' }).click();
  await expect(page.getByText('Objectif tenu').first()).toBeVisible();

  // Autres modules : absences
  await page.getByRole('tab', { name: 'Absences' }).click();
  await expect(page.getByRole('heading', { name: "Jours d'absence par type" })).toBeVisible();

  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Excel' }).click();
  expect((await download).suggestedFilename()).toMatch(/^tableau-de-bord-rh_.+\.xlsx$/);
});

test('rapports : modèle de la bibliothèque, résultat, Excel, envoi programmé, concepteur', async () => {
  await page.goto('/fr/app/reports');
  await expect(page.getByRole('heading', { name: 'Rapports', level: 1 })).toBeVisible();
  await page.getByRole('tab', { name: 'Bibliothèque de modèles' }).click();

  await page
    .getByRole('article')
    .filter({ hasText: 'Liste du personnel' })
    .getByRole('button', { name: 'Utiliser ce modèle' })
    .click();
  await expect(page.getByRole('heading', { name: 'Liste du personnel', level: 1 })).toBeVisible();
  await expect(page.getByRole('cell', { name: /Yasmine/ }).first()).toBeVisible();

  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Excel' }).click();
  expect((await download).suggestedFilename()).toMatch(/\.xlsx$/);

  await page.getByRole('button', { name: 'Programmer' }).click();
  const schedule = page.getByRole('dialog', { name: 'Envoi programmé' });
  await schedule.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(page.getByText('Envoi programmé.')).toBeVisible();

  // Concepteur : synthèse de l'effectif par société, aperçu immédiat
  await page.goto('/fr/app/reports/new');
  await expect(page.getByRole('heading', { name: 'Nouveau rapport', level: 1 })).toBeVisible();
  await page.getByRole('radio', { name: 'Synthèse' }).click();
  await page.getByLabel('Regrouper par').selectOption({ label: 'Société' });
  await page.getByLabel('Nom du rapport').fill('Effectif par société (E2E)');
  await expect(page.getByText(/lignes? dans la source/)).toBeVisible();

  await page.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(
    page.getByRole('heading', { name: 'Effectif par société (E2E)', level: 1 }),
  ).toBeVisible();
});

test('notifications : cloche, texte personnalisé contrôlé avec aperçu, relances, préférences', async () => {
  // Cloche : l'enrôlement MFA de l'administrateur a produit un avis de sécurité
  await page.goto('/fr/app');
  await page.getByRole('button', { name: /^Notifications/ }).click();
  const panel = page
    .getByRole('dialog')
    .filter({ has: page.getByRole('heading', { name: 'Notifications' }) });
  await expect(panel.getByText('Double authentification activée')).toBeVisible();
  await panel.getByRole('button', { name: 'Tout marquer comme lu' }).click();
  await expect(page.getByRole('button', { name: 'Notifications', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');

  // Page absente du menu personnalisé enregistré avant sa création : accès direct
  await page.goto('/fr/app/notifications');
  await expect(page.getByRole('heading', { name: 'Notifications', level: 1 })).toBeVisible();
  await expect(page.getByText(/Aucun envoi d'e-mail n'est configuré/)).toBeVisible();
  await page
    .getByRole('listitem')
    .filter({ has: page.getByText(/^Demande à valider$/) })
    .getByRole('button', { name: 'Modifier' })
    .click();
  const editor = page.getByRole('dialog', { name: 'Demande à valider' });
  const title = editor.getByLabel("Titre (objet de l'e-mail)");
  await title.fill('À valider : {{summary}} {{salaire}}');
  await expect(editor.getByText(/la variable « salaire » n'existe pas/)).toBeVisible();
  await expect(editor.getByRole('button', { name: 'Enregistrer' })).toBeDisabled();
  await title.fill('À valider : ');
  await editor.getByRole('button', { name: 'Objet de la demande' }).click();
  await expect(title).toHaveValue(/{{summary}}/);
  await editor.getByRole('button', { name: 'Aperçu' }).click();
  await expect(
    editor.frameLocator('iframe').getByRole('heading', { name: /^À valider : Sara Alami/ }),
  ).toBeVisible();
  await editor.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(page.getByText('Texte enregistré.')).toBeVisible();
  await editor.getByRole('button', { name: 'Revenir au texte standard' }).click();
  await expect(page.getByText('Texte standard rétabli.')).toBeVisible();
  await page.keyboard.press('Escape');

  await page.getByRole('tab', { name: 'Relances' }).click();
  await page.getByLabel('Première relance après (jours)').fill('3');
  await page.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(page.getByText('Réglage des relances enregistré.')).toBeVisible();
  await page.getByRole('tab', { name: 'Journal des envois' }).click();
  await expect(page.getByText('Aucun e-mail.')).toBeVisible();

  // Préférences : e-mail par catégorie ; la sécurité ne se désactive pas
  await page.goto('/fr/app/account');
  const tasks = page.getByRole('checkbox', { name: /Validations à traiter/ });
  await expect(tasks).toBeChecked();
  await tasks.uncheck();
  await expect(page.getByText('Préférence enregistrée.')).toBeVisible();
  await expect(page.getByRole('checkbox', { name: /Sécurité du compte/ })).toBeDisabled();
});

test('entretiens : grille, campagne, lancement, évaluateur désigné, évaluation terminée', async () => {
  await page.goto('/fr/app/performance');
  await expect(page.getByRole('heading', { name: 'Évaluation', level: 1 })).toBeVisible();
  // Grille : une question notée par le manager et l'appréciation globale
  await page.getByRole('tab', { name: 'Grilles' }).click();
  // Assistant en trois étapes : aucun code ni clé à saisir (ADR-079)
  await page.getByRole('button', { name: 'Nouvelle grille' }).click();
  const grid = page.getByRole('dialog', { name: 'Nouvelle grille' });
  await grid.getByLabel('Libellé (français)').fill('Grille E2E');
  await expect(grid.getByText('GRILLE_E2E')).toBeVisible();
  await grid.getByRole('button', { name: 'Suivant', exact: true }).click();
  await grid.getByRole('button', { name: 'Questions', exact: true }).click();
  await grid.getByLabel('Répondent').selectOption('MANAGER');
  await grid.getByLabel('Libellé de la question 1').fill('Qualité du travail');
  await grid.getByRole('button', { name: 'Appréciation globale', exact: true }).click();
  await grid.getByRole('button', { name: 'Suivant', exact: true }).click();
  await expect(grid.getByText('Qualité du travail')).toBeVisible();
  await expect(grid.getByText('Au-delà des attentes')).toBeVisible();
  await grid.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(page.getByText('Grille E2E')).toBeVisible();
  // Campagne sans auto-évaluation, revue RH ni signature : l'entretien se termine à l'envoi
  await page.getByRole('tab', { name: 'Campagnes' }).click();
  await page.getByRole('button', { name: 'Nouvelle campagne' }).click();
  const campaign = page.getByRole('dialog', { name: 'Nouvelle campagne' });
  await campaign.getByLabel('Libellé (français)').fill('Entretiens E2E');
  await campaign.getByRole('checkbox').first().check();
  await campaign.getByLabel('Grille par défaut').selectOption({ label: 'Grille E2E' });
  await campaign
    .getByLabel('Objectifs fixés par le collaborateur, validés par le manager')
    .uncheck();
  await campaign.getByLabel('Auto-évaluation du collaborateur').uncheck();
  await campaign.getByLabel('Signature du collaborateur et du manager').uncheck();
  await campaign.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(page).toHaveURL(/\/fr\/app\/performance\/campaigns\//);
  await expect(page.getByText(/collaborateurs? concernés?/)).toBeVisible();
  await page.getByRole('button', { name: 'Lancer' }).click();
  await page
    .getByRole('dialog', { name: 'Lancer la campagne' })
    .getByRole('button', { name: 'Lancer' })
    .click();
  await expect(page.getByText('Lancée')).toBeVisible();
  // Entretien de Yasmine : l'administrateur se désigne évaluateur, évalue, envoie
  await page.getByRole('row').filter({ hasText: 'Yasmine' }).click();
  await expect(page).toHaveURL(/\/fr\/app\/performance\/reviews\//);
  await page.getByLabel('Évaluateur', { exact: true }).selectOption({ label: ADMIN_NAME });
  await page.getByRole('button', { name: 'Désigner' }).click();
  await expect(
    page
      .getByText('Conduisez l’évaluation', { exact: false })
      .or(page.getByText("Conduisez l'évaluation", { exact: false })),
  ).toBeVisible();
  await page.getByRole('radio', { name: '4' }).click();
  await page.getByLabel('Appréciation globale *').selectOption({ label: 'Au-delà des attentes' });
  await page.getByLabel('Commentaire du manager').fill('Très bonne année.');
  await page.getByRole('button', { name: "Envoyer l'évaluation" }).click();
  await expect(page.getByText('Terminé').first()).toBeVisible();
  await expect(page.getByText('Très bonne année.')).toBeVisible();
});

test('talents : revue par comité, matrice 9 cases, clôture, poste clé et risque', async () => {
  await page.goto('/fr/app/talent');
  await expect(page.getByRole('heading', { name: 'Carrière et talents', level: 1 })).toBeVisible();
  await page.getByRole('button', { name: 'Nouvelle revue' }).click();
  const create = page.getByRole('dialog', { name: 'Nouvelle revue' });
  await create.getByLabel('Nom', { exact: true }).fill('Revue E2E');
  for (const company of await create.getByRole('checkbox').all()) await company.check();
  await create.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(page).toHaveURL(/\/fr\/app\/talent\/sessions\//);
  await page.getByRole('button', { name: 'Lancer' }).click();
  await page
    .getByRole('dialog', { name: 'Lancer la revue des talents ?' })
    .getByRole('button', { name: 'Lancer' })
    .click();
  // Yasmine : performance reprise de son entretien terminé (4/5), potentiel élevé proposé
  const yasmine = page.getByRole('row').filter({ hasText: 'Yasmine' });
  await yasmine.getByRole('button', { name: 'Proposer' }).click();
  const propose = page.getByRole('dialog', { name: /Positionner Yasmine/ });
  await expect(propose.getByText(/appréciation 4\/5/)).toBeVisible();
  for (const high of await propose.getByRole('radio', { name: 'Élevé' }).all()) await high.check();
  await propose.getByLabel('Risque de départ').selectOption('HIGH');
  await propose.getByRole('button', { name: 'Proposer' }).click();
  await expect(yasmine.getByText('9 · Étoile')).toBeVisible();
  await expect(page.getByRole('button', { name: /Case 9, Étoile : 1 personne/ })).toBeVisible();
  // Calibrage par le comité, puis clôture : le positionnement est retenu et figé
  await page.getByRole('button', { name: 'Passer au calibrage' }).click();
  await page
    .getByRole('dialog', { name: 'Clore les propositions ?' })
    .getByRole('button', { name: 'Passer au calibrage' })
    .click();
  await page.getByRole('button', { name: 'Clôturer' }).click();
  await page
    .getByRole('dialog', { name: 'Clôturer la revue ?' })
    .getByRole('button', { name: 'Clôturer' })
    .click();
  await expect(yasmine.getByText('Retenu')).toBeVisible();

  // Poste clé tenu par une étoile à fort risque de départ, sans successeur : risque élevé
  await page.goto('/fr/app/talent?tab=positions');
  await page.getByRole('button', { name: 'Nouveau poste' }).click();
  const position = page.getByRole('dialog', { name: 'Nouveau poste' });
  await position.getByLabel('Code', { exact: true }).fill('DIR-E2E');
  await position.getByLabel('Société').selectOption({ label: 'MA01 — Atlas Maroc SA' });
  await position.getByLabel('Libellé (français)').fill('Direction E2E');
  await position.getByLabel('Rechercher un collaborateur').fill('Yasmine');
  const holder = position.getByLabel('Collaborateur', { exact: true });
  await expect(holder.locator('option', { hasText: 'Yasmine' })).toHaveCount(1);
  await holder.selectOption({ index: 1 });
  await position.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(page).toHaveURL(/\/fr\/app\/talent\/positions\//);
  await expect(page.getByText('9 · Étoile')).toBeVisible();
  await expect(page.getByText('Risque : élevé')).toBeVisible();
});

test('temps : horaire, planning, connecteur de pointeuse et envoi signé', async () => {
  await page.goto('/fr/app/time?tab=settings');
  await expect(page.getByRole('heading', { name: 'Temps et présences', level: 1 })).toBeVisible();
  await page.getByRole('button', { name: 'Nouvel horaire' }).click();
  const schedule = page.getByRole('dialog', { name: 'Nouvel horaire' });
  await schedule.getByLabel('Code', { exact: true }).fill('BUREAU');
  await schedule.getByLabel('Libellé (français)').fill('Bureau E2E');
  await schedule.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(page.getByRole('listitem').filter({ hasText: 'Bureau E2E' })).toBeVisible();

  // Planning : l'administrateur attribue l'horaire à Yasmine, qui apparaît 08:30–17:30
  await page.getByRole('tab', { name: 'Planning' }).click();
  const row = page.getByRole('row').filter({ hasText: 'Yasmine' });
  await row.getByRole('button', { name: 'Attribuer un horaire' }).click();
  const assign = page.getByRole('dialog', { name: /Horaire de Yasmine/ });
  await assign.getByLabel('Horaire', { exact: true }).selectOption({ index: 1 });
  // Attribution datée du lundi de la semaine affichée (sinon : horaire à partir d'aujourd'hui)
  const monday = new Date();
  monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7));
  await assign.getByLabel('À partir du').fill(monday.toISOString().slice(0, 10));
  await assign.getByRole('button', { name: 'Attribuer un horaire' }).click();
  await expect(row.getByText('08:30–17:30').first()).toBeVisible();

  // Connecteur à envoi + badge de Yasmine
  await page.getByRole('tab', { name: 'Connecteurs' }).click();
  await page.getByLabel('Rechercher un collaborateur').fill('Yasmine');
  const employee = page.getByLabel('Collaborateur', { exact: true });
  await expect(employee.locator('option', { hasText: 'Yasmine' })).toHaveCount(1);
  await employee.selectOption({ index: 1 });
  await page.getByLabel('Numéro de badge').fill('E2E-42');
  await page.getByRole('button', { name: 'Ajouter', exact: true }).click();
  await expect(page.getByText('E2E-42')).toBeVisible();
  await page.getByRole('button', { name: 'Nouveau connecteur' }).click();
  const connector = page.getByRole('dialog', { name: 'Nouveau connecteur' });
  await connector.getByLabel('Code', { exact: true }).fill('HALL');
  await connector.getByLabel('Libellé (français)').fill('Badgeuse du hall');
  await connector.getByLabel('Fuseau horaire').fill('Africa/Casablanca');
  await connector.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(page).toHaveURL(/\/fr\/app\/time\/connectors\//);
  await page.getByRole('button', { name: 'Émettre la clé' }).click();
  const key = await page.getByTestId('ingest-key').innerText();

  // Envoi signé par « la pointeuse » (HMAC calculé dans le navigateur)
  const result = await page.evaluate(async (key) => {
    const body = JSON.stringify({
      punches: [
        {
          externalId: 'x1',
          badge: 'E2E-42',
          at: new Date(Date.now() - 3_600_000).toISOString(),
          direction: 'IN',
        },
      ],
    });
    const ts = Math.floor(Date.now() / 1000);
    const k = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(key),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign'],
    );
    const sig = new Uint8Array(
      await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(`${ts}.${body}`)),
    );
    const hex = [...sig].map((b) => b.toString(16).padStart(2, '0')).join('');
    const res = await fetch('/api/v1/time/ingest', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${key}`,
        'X-GHR-Timestamp': String(ts),
        'X-GHR-Signature': `sha256=${hex}`,
      },
      body,
    });
    return { status: res.status, body: await res.json() };
  }, key);
  expect(result).toMatchObject({ status: 200, body: { accepted: 1, rejected: [] } });
  await page.reload();
  await expect(page.getByText('Envoi').first()).toBeVisible();
  await expect(page.getByText('Réussi').first()).toBeVisible();
});

test('heures supplémentaires : paramètres, autorisation pour une collaboratrice, compteurs', async () => {
  await page.goto('/fr/app/time?tab=settings');
  // Paramètres par défaut (Maroc) : 44 h par semaine, contingent de 80 h ; contingent porté à 100 h
  await expect(page.getByLabel('Seuil hebdomadaire (h)')).toHaveValue('44');
  await expect(page.getByLabel('Variable de paie — Jour')).toHaveValue('OVERTIME_HOURS_25');
  await page.getByLabel('Contingent annuel (h)').fill('100');
  await page.getByRole('button', { name: 'Enregistrer' }).last().click();
  await expect(page.getByText('Enregistré.').first()).toBeVisible();

  // Autorisation donnée d'avance à Yasmine : validée d'emblée
  await page.getByRole('tab', { name: 'Heures supplémentaires' }).click();
  await page.getByRole('tab', { name: 'Demandes' }).click();
  await page.getByRole('button', { name: 'Autoriser des heures' }).click();
  const dialog = page.getByRole('dialog', { name: 'Autoriser des heures' });
  const person = dialog.getByLabel('Personne');
  await expect(person.locator('option', { hasText: 'Yasmine' })).toHaveCount(1);
  await person.selectOption({
    label: (await person.locator('option', { hasText: 'Yasmine' }).innerText()).trim(),
  });
  await dialog.getByLabel('Heures').fill('2');
  await dialog.getByLabel('Motif').fill('Inventaire E2E');
  await dialog.getByRole('button', { name: 'Autoriser' }).click();
  await expect(page.getByText('Heures autorisées.')).toBeVisible();
  await page.getByLabel('Statut').selectOption('');
  const item = page.getByRole('listitem').filter({ hasText: 'Inventaire E2E' });
  await expect(item.getByText('Autorisée')).toBeVisible();
  await expect(item.getByText('2 h 00')).toBeVisible();

  // Compteurs de l'année
  await page.getByRole('tab', { name: 'Compteurs' }).click();
  await expect(page.getByRole('button', { name: 'Exporter (CSV)' })).toBeVisible();
  await expect(page.getByText('Par mois (validées et en attente)')).toBeVisible();
});

test('recrutement : demande, offre publiée, candidature en ligne, proposition et embauche', async ({
  browser,
}) => {
  // Circuits « validés d'emblée » (début → approuvé) : la démonstration reste mono-utilisateur
  for (const [subjectType, code] of [
    ['JOB_REQUISITION', 'OUVERTURE_E2E'],
    ['JOB_OFFER', 'PROPOSITION_E2E'],
  ] as const) {
    const created = await call<{ id: string }>('POST', '/api/v1/workflow/definitions', {
      code,
      labels: { fr: code },
      subjectType,
    });
    await call('PUT', `/api/v1/workflow/definitions/${created.id}/draft`, {
      graph: {
        nodes: [
          { key: 'start', type: 'start', labels: { fr: 'Début' } },
          { key: 'ok', type: 'end', result: 'APPROVED', labels: { fr: 'Approuvé' } },
        ],
        transitions: [{ from: 'start', to: 'ok' }],
      },
    });
    await call('POST', `/api/v1/workflow/definitions/${created.id}/publish`);
    await call('PATCH', `/api/v1/workflow/definitions/${created.id}`, { isActive: true });
  }

  // Paramètres : page carrière publique activée
  await page.goto('/fr/app/recruitment?tab=settings');
  await expect(page.getByRole('heading', { name: 'Recrutement', level: 1 })).toBeVisible();
  await page.getByLabel('Activer la page carrière publique').check();
  await page.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(page.getByText('Enregistré.').first()).toBeVisible();

  // Demande d'ouverture (approuvée par le circuit), puis offre publiée
  await page.getByRole('tab', { name: 'Demandes' }).click();
  await page.getByRole('button', { name: 'Nouvelle demande' }).click();
  const requisition = page.getByRole('dialog', { name: 'Nouvelle demande' });
  await requisition.getByLabel('Intitulé du poste').fill('Développeur E2E');
  await requisition.getByLabel('Société').selectOption({ label: 'MA01 — Atlas Maroc SA' });
  await requisition.getByLabel('Justification').fill('Renfort de l’équipe produit');
  await requisition.getByRole('button', { name: 'Soumettre' }).click();
  const card = page.getByRole('listitem').filter({ hasText: 'Développeur E2E' });
  await expect(card.getByText('Approuvée')).toBeVisible();
  await card.getByRole('button', { name: "Créer l'offre" }).click();
  const opening = page.getByRole('dialog', { name: "Créer l'offre" });
  await opening
    .getByLabel('Description du poste')
    .fill('Rejoignez notre équipe produit à Casablanca.');
  await opening.getByLabel('Lieu').fill('Casablanca');
  await opening.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(page).toHaveURL(/\/fr\/app\/recruitment\/openings\//);
  const openingUrl = page.url();
  await page.getByRole('button', { name: 'Publier' }).click();
  await expect(page.getByText('Publiée', { exact: true })).toBeVisible();

  // Candidature en ligne sur la page carrière (visiteur anonyme), avec CV
  const origin = new URL(page.url()).origin;
  const visitor = await (await browser.newContext()).newPage();
  await visitor.goto(`${origin}/fr/careers/${slug}`);
  const shots = process.env['E2E_SCREENSHOTS_DIR'];
  await expect(visitor.getByRole('link', { name: /Développeur E2E/ })).toBeVisible();
  if (shots) await visitor.screenshot({ path: shots + '/careers-list.png', fullPage: true });
  await visitor.getByRole('link', { name: /Développeur E2E/ }).click();
  await visitor.getByLabel('Prénom').fill('Salma');
  await visitor.getByLabel('Nom', { exact: true }).fill('Berrada');
  await visitor.getByLabel('E-mail').fill(`salma.${slug}@example.test`);
  await visitor.getByLabel('CV (facultatif)').setInputFiles({
    name: 'cv-salma.pdf',
    mimeType: 'application/pdf',
    buffer: samplePdf(),
  });
  await visitor.getByRole('checkbox').check();
  await visitor.getByRole('button', { name: 'Envoyer ma candidature' }).click();
  await expect(visitor.getByText('Merci, votre candidature a bien été reçue.')).toBeVisible();
  await visitor.context().close();

  // Pipeline : la candidature arrive en présélection ; proposition validée, acceptée, embauche
  await page.goto(openingUrl);
  const screening = page.getByRole('region', { name: 'Présélection' });
  await expect(screening.getByRole('link', { name: /Salma Berrada/ })).toBeVisible();
  await shot('recruitment-pipeline');
  await screening.getByRole('link', { name: /Salma Berrada/ }).click();
  await expect(page.getByRole('heading', { name: 'Salma Berrada', level: 1 })).toBeVisible();
  await expect(page.getByRole('button', { name: 'CV' })).toBeVisible();
  await page.getByRole('button', { name: 'Faire une proposition' }).click();
  const offer = page.getByRole('dialog', { name: 'Faire une proposition' });
  await offer.getByLabel('Salaire brut mensuel').fill('15000');
  const start = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
  await offer.getByLabel("Date d'entrée").fill(start);
  await offer.getByRole('button', { name: 'Soumettre à validation' }).click();
  await expect(page.getByText('Approuvée').first()).toBeVisible();
  await shot('recruitment-application');
  await page.getByRole('button', { name: 'Le candidat accepte' }).click();
  await page.getByRole('button', { name: 'Convertir en collaborateur' }).click();
  const convert = page.getByRole('dialog', { name: 'Convertir en collaborateur' });
  await convert.getByLabel('Inviter le candidat à activer son compte').uncheck();
  await convert.getByRole('button', { name: 'Créer le collaborateur' }).click();
  await expect(convert.getByText('Collaborateur créé.')).toBeVisible();
  await convert.getByRole('link', { name: 'Ouvrir le dossier du collaborateur' }).click();
  await expect(page.getByRole('heading', { name: /Salma Berrada/ })).toBeVisible();
});

test('formation : catalogue, demande RH, session, présence, clôture et attestation', async () => {
  await page.goto('/fr/app/training');
  await expect(page.getByRole('heading', { name: 'Formation', level: 1 })).toBeVisible();
  // Paramétrage : motifs standard
  await page.getByRole('tab', { name: 'Paramétrage' }).click();
  await page.getByRole('button', { name: 'Ajouter les motifs standard' }).click();
  await expect(page.getByText('Adaptation au poste')).toBeVisible();
  // Catalogue : nouvelle formation
  await page.getByRole('tab', { name: 'Catalogue' }).click();
  await page.getByRole('button', { name: 'Nouvelle formation' }).click();
  const course = page.getByRole('dialog', { name: 'Nouvelle formation' });
  await course.getByLabel('Code', { exact: true }).fill('SECU01');
  await course.getByLabel('Intitulé', { exact: true }).fill('Sécurité au travail');
  await course.getByLabel('Durée (heures)').fill('7');
  await course.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(page.getByText('Sécurité au travail')).toBeVisible();
  // Demande saisie par les RH : approuvée d'emblée (aucun circuit n'est requis)
  await page.getByRole('tab', { name: 'Demandes' }).click();
  await page.getByRole('button', { name: 'Nouvelle demande' }).click();
  const request = page.getByRole('dialog', { name: 'Nouvelle demande' });
  const who = request.getByLabel('Collaborateur', { exact: true });
  await expect(who.locator('option', { hasText: 'Yasmine' })).toHaveCount(1);
  await who.selectOption(
    (await who.locator('option', { hasText: 'Yasmine' }).getAttribute('value'))!,
  );
  await request
    .getByLabel('Formation du catalogue')
    .selectOption({ label: 'Sécurité au travail (SECU01)' });
  await request.getByLabel('Motif').selectOption({ label: 'Adaptation au poste' });
  await request.getByRole('button', { name: 'Envoyer la demande' }).click();
  await expect(page.getByText('Demande enregistrée et approuvée.')).toBeVisible();
  // Session (hier), inscription au titre de la demande, présence, clôture
  const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
  await page.getByRole('tab', { name: 'Sessions' }).click();
  await page.getByRole('button', { name: 'Nouvelle session' }).click();
  const session = page.getByRole('dialog', { name: 'Nouvelle session' });
  await session
    .getByLabel('Formation', { exact: true })
    .selectOption({ label: 'Sécurité au travail (SECU01)' });
  await session.getByLabel('Société').selectOption({ index: 1 });
  await session.getByLabel('Début').fill(yesterday);
  await session.getByLabel('Fin', { exact: true }).fill(yesterday);
  await session.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(page).toHaveURL(/\/fr\/app\/training\/sessions\//);
  await page.getByRole('button', { name: 'Inscrire' }).click();
  const enroll = page.getByRole('dialog', { name: 'Inscrire' });
  await enroll.getByLabel('Demande approuvée').selectOption({ index: 1 });
  await enroll.getByRole('button', { name: 'Inscrire' }).click();
  await expect(
    page.getByText('Inscription enregistrée ; le collaborateur est prévenu.'),
  ).toBeVisible();
  await expect(page.getByText('Sur demande')).toBeVisible();
  await page.getByRole('button', { name: 'Présence' }).click();
  const attendance = page.getByRole('dialog', { name: /^Présence/ });
  await attendance.getByLabel('Résultat').selectOption('PASSED');
  await attendance.getByRole('button', { name: 'Enregistrer' }).click();
  await expect(page.getByText('Réussite')).toBeVisible();
  await page.getByRole('button', { name: 'Clôturer' }).click();
  await page
    .getByRole('dialog', { name: 'Clôturer la session' })
    .getByRole('button', { name: 'Clôturer' })
    .click();
  await expect(page.getByText('Réalisée')).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Attestation' }).click();
  expect((await download).suggestedFilename()).toMatch(/^attestation-SECU01/);
});

test('le collaborateur ne voit que ce que son rôle permet', async ({ browser }) => {
  const context = await browser.newContext();
  const user = await context.newPage();
  await user.goto(userInvitation);
  await expect(user.getByText(USER_EMAIL)).toBeVisible();
  await user.getByLabel('Mot de passe', { exact: true }).fill(USER_PASSWORD);
  await user.getByLabel('Confirmation').fill(USER_PASSWORD);
  await user.getByRole('button', { name: 'Activer mon compte' }).click();
  await user.getByRole('link', { name: 'Se connecter' }).click();
  // Page de connexion aux couleurs de l'espace (logo et couleur publics)
  await expect(user.getByRole('img', { name: 'Logo de votre espace' })).toBeVisible();
  const dir = process.env['E2E_SCREENSHOTS_DIR'];
  if (dir) await user.screenshot({ path: `${dir}/tenant-login.png`, fullPage: true });
  await user.getByLabel('Adresse e-mail').fill(USER_EMAIL);
  await user.getByLabel('Mot de passe').fill(USER_PASSWORD);
  await user.getByRole('button', { name: 'Se connecter' }).click();

  // Rôle non privilégié : pas de MFA imposée ; navigation réduite à ses droits
  await expect(user.getByRole('heading', { name: 'Bonjour Nadia Collaboratrice' })).toBeVisible();
  const userNav = user.getByRole('navigation');
  await expect(userNav.getByRole('link', { name: 'Sociétés', exact: true })).toBeVisible();
  await expect(userNav.getByRole('link', { name: 'Utilisateurs', exact: true })).toHaveCount(0);
  // Menu personnalisé filtré par le serveur : groupe sans entrée autorisée masqué
  await expect(userNav.getByRole('group', { name: 'Administration' })).toHaveCount(0);
  await expect(userNav.getByRole('link', { name: /Intranet RH/ })).toBeVisible();
  await expect(user.getByText(/Protégez votre compte/)).toBeVisible();

  // Accès direct à une page non autorisée : message explicite (et l'API refuse)
  await user.goto('/fr/app/users');
  await expect(user.locator('main').getByRole('alert')).toHaveText(
    /Vous n'avez pas accès à cette page/,
  );

  await user.getByRole('button', { name: 'Se déconnecter' }).click();
  await expect(user.getByRole('heading', { name: 'Connexion' })).toBeVisible();
  await context.close();
});

test('délègue ses validations pendant une absence, puis révoque la délégation', async () => {
  await nav('Mon compte').click();
  const card = page.getByRole('region', { name: 'Délégations', exact: true });
  await card.getByRole('button', { name: 'Déléguer' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Rechercher — Délégataire').fill('Nadia');
  const delegate = dialog.getByLabel('Délégataire', { exact: true });
  await expect(delegate.locator('option', { hasText: 'Nadia Collaboratrice' })).toHaveCount(1);
  await delegate.selectOption({ label: 'Nadia Collaboratrice' });
  await dialog.getByLabel('Motif').fill('Congés');
  await dialog.getByRole('button', { name: 'Déléguer' }).click();
  await expect(page.getByText('Délégation enregistrée.')).toBeVisible();
  const given = card.getByRole('region', { name: 'Données' });
  await expect(given.getByText('Active')).toBeVisible();
  await given.getByRole('button', { name: 'Révoquer' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Révoquer' }).click();
  await expect(given.getByText('Révoquée')).toBeVisible();
});

test('réinitialise le mot de passe oublié d’un collaborateur par un lien', async ({ browser }) => {
  await nav('Utilisateurs').click();
  await page.getByRole('cell', { name: /Nadia Collaboratrice/ }).click();
  await page.getByRole('button', { name: 'Lien de réinitialisation du mot de passe' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Émettre le lien' }).click();
  // Action sensible : l'API redemande l'identité si la dernière confirmation a plus de 5 min
  // (cas d'un passage lent de la suite) — même traitement que les autres actions critiques
  const linkCode = page.getByRole('dialog').locator('code');
  await confirmIdentityIfAsked(linkCode);
  const linkDialog = page.getByRole('dialog');
  await expect(
    linkDialog.getByRole('heading', { name: 'Lien de réinitialisation du mot de passe' }),
  ).toBeVisible();
  const resetLink = await linkDialog.locator('code').innerText();
  expect(resetLink).toContain(`/fr/reset-password#tenant=${slug}&token=`);
  await linkDialog.getByRole('button', { name: "J'ai transmis le lien" }).click();

  const context = await browser.newContext();
  const user = await context.newPage();
  await user.goto(resetLink);
  await expect(user.getByRole('heading', { name: 'Nouveau mot de passe' })).toBeVisible();
  await expect(user).toHaveURL(/\/fr\/reset-password$/);
  const NEW_PASSWORD = 'Ifrane-Cedraie-Neige-2026!'; // ghr-allow-secret : mot de passe de test
  await user.getByLabel('Nouveau mot de passe').fill(NEW_PASSWORD);
  await user.getByLabel('Confirmation').fill(NEW_PASSWORD);
  await user.getByRole('button', { name: 'Enregistrer le mot de passe' }).click();
  await expect(user.getByRole('heading', { name: 'Mot de passe modifié' })).toBeVisible();

  await user.getByRole('link', { name: 'Se connecter' }).click();
  await user.getByLabel('Adresse e-mail').fill(USER_EMAIL);
  await user.getByLabel('Mot de passe').fill(NEW_PASSWORD);
  await user.getByRole('button', { name: 'Se connecter' }).click();
  await expect(user.getByRole('heading', { name: 'Bonjour Nadia Collaboratrice' })).toBeVisible();
  await context.close();
});

test('fixe un mot de passe provisoire, que le collaborateur remplace à la connexion', async ({
  browser,
}) => {
  await nav('Utilisateurs').click();
  await page.getByRole('cell', { name: /Nadia Collaboratrice/ }).click();
  await page.getByRole('button', { name: 'Mot de passe provisoire' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('Le générer (recommandé)')).toBeChecked();
  await dialog.getByRole('button', { name: 'Fixer le mot de passe' }).click();
  await confirmIdentityIfAsked(page.getByRole('heading', { name: 'Mot de passe provisoire fixé' }));
  const temporary = await page.getByTestId('temporary-password').innerText();
  expect(temporary).toMatch(/^[a-km-zA-HJ-NP-Z2-9]{4}(-[a-km-zA-HJ-NP-Z2-9]{4}){3}$/);
  await page.getByRole('button', { name: "J'ai noté le mot de passe" }).click();
  await expect(
    page.getByText(/Mot de passe provisoire à changer à la prochaine connexion/),
  ).toBeVisible();

  const context = await browser.newContext();
  const user = await context.newPage();
  await user.goto(`/fr/login?tenant=${slug}`);
  await user.getByLabel('Adresse e-mail').fill(USER_EMAIL);
  await user.getByLabel('Mot de passe').fill(temporary);
  await user.getByRole('button', { name: 'Se connecter' }).click();
  // Aucune session avant d'avoir choisi son propre mot de passe
  await expect(user.getByRole('heading', { name: 'Choisissez votre mot de passe' })).toBeVisible();
  await expect(user.getByText(/mot de passe provisoire/)).toBeVisible();
  const OWN_PASSWORD = 'Erfoud-Dunes-Palmeraie-2026!'; // ghr-allow-secret : mot de passe de test
  await user.getByLabel('Nouveau mot de passe').fill(OWN_PASSWORD);
  await user.getByLabel('Confirmation').fill(OWN_PASSWORD);
  await user.getByRole('button', { name: 'Enregistrer et se connecter' }).click();
  await expect(user.getByRole('heading', { name: 'Bonjour Nadia Collaboratrice' })).toBeVisible();
  await context.close();

  await page.reload();
  await expect(page.getByText(/Mot de passe provisoire à changer/)).toHaveCount(0);
});

/**
 * Captures du site vitrine (facultatif) : E2E_SHOWCASE_DIR=<dossier>. Le client de test
 * (données fictives, base de test locale) reçoit 40 collaborateurs supplémentaires répartis dans
 * ses unités, puis les écrans représentatifs sont capturés en 1440 × 900.
 */
test('vitrine : données fictives et captures des écrans clés', async () => {
  const dir = process.env['E2E_SHOWCASE_DIR'];
  test.skip(!dir, 'E2E_SHOWCASE_DIR non défini');
  test.setTimeout(15 * 60_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/fr/app');

  // Appels de l'API depuis la page (cookie de session + jeton CSRF double soumission)
  const api = <T>(method: string, path: string, body?: unknown) =>
    page.evaluate(
      async ({ method, path, body }) => {
        const csrf = () => {
          const v = /(?:^|; )ghr_tcsrf=([^;]+)/.exec(document.cookie)?.[1];
          return v ? decodeURIComponent(v) : undefined;
        };
        const send = () =>
          fetch(path, {
            method,
            credentials: 'same-origin',
            headers: {
              Accept: 'application/json',
              ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
              ...(method !== 'GET' && csrf() ? { 'x-csrf-token': csrf()! } : {}),
            },
            body: body !== undefined ? JSON.stringify(body) : undefined,
          });
        let res = await send();
        if (res.status === 401) {
          // Jeton d'accès expiré (10 min) : renouvellement, comme le client web
          await fetch('/api/v1/auth/refresh', {
            method: 'POST',
            credentials: 'same-origin',
            headers: csrf() ? { 'x-csrf-token': csrf()! } : {},
          });
          res = await send();
        }
        return { status: res.status, body: (await res.json().catch(() => null)) as unknown };
      },
      { method, path, body },
    ) as Promise<{ status: number; body: T }>;

  type Page<T> = { items?: T[]; data?: T[] } | T[];
  const list = <T>(r: { body: Page<T> }) =>
    Array.isArray(r.body) ? r.body : (r.body.items ?? r.body.data ?? []);

  const companies = list(await api<Page<{ id: string }>>('GET', '/api/v1/organization/companies'));
  expect(companies.length).toBeGreaterThan(0);
  const company = companies[0]!.id;
  const tree = await api<{ nodes?: { id: string }[] } | { id: string }[]>(
    'GET',
    `/api/v1/organization/units/tree?companyId=${company}`,
  );
  const units = (Array.isArray(tree.body) ? tree.body : (tree.body.nodes ?? [])).map((u) => u.id);
  const jobs = list(await api<Page<{ id: string }>>('GET', '/api/v1/organization/jobs')).map(
    (j) => j.id,
  );
  // Contrats à durée indéterminée seulement (un CDD exigerait une date de fin)
  const contractTypes = list(
    await api<Page<{ id: string; isFixedTerm?: boolean; active?: boolean }>>(
      'GET',
      '/api/v1/employee-settings/contract-types',
    ),
  )
    .filter((c) => c.isFixedTerm !== true && c.active !== false)
    .map((c) => c.id);

  // Noms FICTIFS (combinaisons inventées), genres, âges et anciennetés variés
  const women = [
    'Salma',
    'Imane',
    'Nadia',
    'Kenza',
    'Sara',
    'Leila',
    'Meryem',
    'Ghita',
    'Houda',
    'Zineb',
  ];
  const men = [
    'Youssef',
    'Hamza',
    'Omar',
    'Mehdi',
    'Rachid',
    'Anas',
    'Karim',
    'Amine',
    'Ilyas',
    'Tarik',
  ];
  const lastNames = [
    'Benali',
    'El Amrani',
    'Tazi',
    'Berrada',
    'Chraibi',
    'Alaoui',
    'Bennani',
    'Idrissi',
    'Lahlou',
    'Kettani',
    'Sefrioui',
    'Ouazzani',
  ];
  const managerOf = new Map<string, string>();
  let created = 0;
  let firstError = '';
  const day = (offset: number) =>
    new Date(Date.now() - offset * 86_400_000).toISOString().slice(0, 10);
  for (let i = 0; i < 40; i++) {
    const female = i % 2 === 0;
    const first = (female ? women : men)[(i * 3) % 10]!;
    const last = lastNames[(i * 7) % lastNames.length]!;
    const unit = units.length ? units[i % units.length]! : null;
    // Entrée récente (après la création des unités du client de test) ; ancienneté reprise variée
    const person = {
      firstName: first,
      lastName: last,
      companyId: company,
      hireDate: day(5 + ((i * 11) % 40)),
      seniorityDate: `${2008 + ((i * 5) % 17)}-${String(1 + (i % 12)).padStart(2, '0')}-01`,
      gender: female ? 'FEMALE' : 'MALE',
      birthDate: `${1966 + ((i * 7) % 36)}-${String(1 + ((i * 5) % 12)).padStart(2, '0')}-15`,
      nationalityCode: 'MA',
    };
    type Hired = { employments?: { id: string }[]; employment?: { id: string } };
    let res = await api<Hired>('POST', '/api/v1/employees', {
      ...person,
      assignment: {
        ...(unit ? { orgUnitId: unit } : {}),
        ...(unit && managerOf.has(unit) ? { managerEmploymentId: managerOf.get(unit)! } : {}),
        ...(jobs.length ? { jobId: jobs[i % jobs.length]! } : {}),
        fte: i % 9 === 0 ? 0.8 : 1,
      },
      ...(contractTypes.length
        ? { contract: { contractTypeId: contractTypes[i % contractTypes.length]! } }
        : {}),
    });
    if (res.status !== 201) {
      firstError ||= `${res.status} ${JSON.stringify(res.body).slice(0, 300)}`;
      res = await api<Hired>('POST', '/api/v1/employees', person);
    }
    if (res.status === 201) {
      created += 1;
      const employment = res.body.employments?.[0]?.id ?? res.body.employment?.id;
      if (unit && employment && !managerOf.has(unit)) managerOf.set(unit, employment);
    } else firstError ||= `${res.status} ${JSON.stringify(res.body).slice(0, 300)}`;
  }
  expect(created, `embauches refusées, première erreur : ${firstError}`).toBeGreaterThan(30);

  // Captures (JPEG, fenêtre 1440 × 900) : chaque page est laissée se stabiliser
  const capture = async (name: string, path: string, ready?: () => Promise<void>) => {
    await page.goto(path);
    await page.waitForLoadState('networkidle').catch(() => undefined);
    if (ready) await ready().catch(() => undefined);
    await page.waitForTimeout(1500);
    await page.screenshot({ path: `${dir}/${name}.jpg`, type: 'jpeg', quality: 82 });
  };
  const clickTab = (name: string) => () => page.getByRole('tab', { name }).first().click();

  // Défilement jusqu'à un repère (texte visible), quelques pixels au-dessus
  const scrollTo = (text: string | RegExp) => async () => {
    await page.getByText(text).first().scrollIntoViewIfNeeded();
    await page.evaluate(() => window.scrollBy(0, -120));
  };

  await capture('01-accueil', '/fr/app');
  await capture('02-effectifs', '/fr/app/analytics', clickTab('Effectifs et mouvements'));
  await capture('03-analyses', '/fr/app/analytics', async () => {
    await clickTab('Effectifs et mouvements')();
    await page.waitForTimeout(1500);
    await scrollTo(/Pyramide des âges/)();
  });
  await capture('04-collaborateurs', '/fr/app/employees');
  await capture('05-fiche', '/fr/app/employees', async () => {
    await page.getByRole('cell', { name: 'Sara Tazi' }).first().click();
    await page.waitForURL(/\/app\/employees\/[0-9a-f-]{36}/);
  });
  await capture('06-organisation', '/fr/app/organization');
  await capture('07-paie', '/fr/app/payroll', async () => {
    await page.getByRole('link', { name: 'Ouvrir' }).first().click();
    await page.waitForURL(/\/app\/payroll\/periods\//);
  });
  await capture('08-workflow', '/fr/app/workflows', async () => {
    await page.getByText('Validation des rôles').first().click();
    await page.waitForURL(/\/app\/workflows\/[0-9a-f-]{36}/);
  });
  await capture('09-rapports', '/fr/app/reports', clickTab('Bibliothèque de modèles'));
  await capture('10-arabe', '/ar/app/analytics', clickTab('المستخدمون والحركات'));
  // Thème sombre : bouton de l'en-tête (la préférence du compte prime sur le système)
  await capture('11-sombre', '/fr/app/analytics', async () => {
    await page
      .getByRole('button', { name: /sombre/i })
      .first()
      .click();
    await page.waitForTimeout(800);
    await clickTab('Effectifs et mouvements')();
  });
  await page
    .getByRole('button', { name: /clair/i })
    .first()
    .click()
    .catch(() => undefined);
});

test('la connexion client s’affiche de droite à gauche en arabe', async () => {
  await page.goto('/ar/login');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.getByRole('heading', { name: 'تسجيل الدخول' })).toBeVisible();
});
