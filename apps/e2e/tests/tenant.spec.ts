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
import { type Page, expect, test } from '@playwright/test';
import { EICAR, samplePdf } from '@ghr/server-kit/testing';
import { createPlatformAccount } from '../global-setup.js';
import { totpCode } from './totp.js';

const suffix = Date.now().toString(36);
const slug = `e2e-client-${suffix}`;
const ADMIN_EMAIL = `admin-${suffix}@client.test`;
const ADMIN_PASSWORD = 'Arganier-Medina-Sahara-2026!';
const USER_EMAIL = `nadia-${suffix}@client.test`;
const USER_PASSWORD = 'Oasis-Tafraout-Cedre-2026!';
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
    name: `Client E2E ${suffix}`,
    legalName: `Client E2E ${suffix} SA`,
    countryCode: 'MA',
  });
  const year = new Date().getUTCFullYear();
  const provisioned = await call<{ invitation: { invitationUrl: string } }>(
    'POST',
    `${P}/tenants`,
    {
      clientId: client.id,
      slug,
      name: `Client E2E ${suffix}`,
      environment: 'PRODUCTION',
      modules: ['leave', 'builder'],
      license: {
        plan: 'ENTERPRISE',
        startsOn: new Date().toISOString().slice(0, 10),
        endsOn: `${year + 1}-12-31`,
        maxEmployees: 100,
        maxUsers: 10,
      },
      admin: { email: ADMIN_EMAIL, displayName: 'Admin Client E2E' },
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
  await expect(page.getByRole('heading', { name: 'Bonjour Admin Client E2E' })).toBeVisible();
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
  await page.getByRole('cell', { name: /Admin Client E2E/ }).click();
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
  await expect(departure.getByText(/faite par Admin Client E2E/)).toBeVisible();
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

test('le collaborateur ne voit que ce que son rôle permet', async ({ browser }) => {
  const context = await browser.newContext();
  const user = await context.newPage();
  await user.goto(userInvitation);
  await expect(user.getByText(USER_EMAIL)).toBeVisible();
  await user.getByLabel('Mot de passe', { exact: true }).fill(USER_PASSWORD);
  await user.getByLabel('Confirmation').fill(USER_PASSWORD);
  await user.getByRole('button', { name: 'Activer mon compte' }).click();
  await user.getByRole('link', { name: 'Se connecter' }).click();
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
  const NEW_PASSWORD = 'Ifrane-Cedraie-Neige-2026!';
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

test('la connexion client s’affiche de droite à gauche en arabe', async () => {
  await page.goto('/ar/login');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.getByRole('heading', { name: 'تسجيل الدخول' })).toBeVisible();
});
