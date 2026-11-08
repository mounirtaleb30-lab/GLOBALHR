/**
 * Parcours SuperAdmin de bout en bout, dans un navigateur réel :
 * première connexion (MFA + mot de passe) → client → provisioning → invitation →
 * modules → suspension → journal → déconnexion → reconnexion (TOTP).
 *
 * Une seule page partagée (tests en série) : l'anti-rejeu TOTP n'accepte qu'un usage par
 * pas de 30 s, on ne se reconnecte donc qu'une fois, après la déconnexion.
 */
import { readFileSync } from 'node:fs';
import { type Page, expect, test } from '@playwright/test';
import { ACCOUNT_FILE } from '../global-setup.js';
import { totpCode } from './totp.js';

const account = () =>
  JSON.parse(readFileSync(ACCOUNT_FILE, 'utf8')) as { email: string; password: string };
const NEW_PASSWORD = 'Cèdre-Atlas-Horizon-E2E-2026!';
const suffix = Date.now().toString(36);

test.describe.configure({ mode: 'serial' });

let page: Page;
let mfaSecret = '';

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
});

test.afterAll(async () => {
  await page.close();
});

/** Lien du menu latéral (évite les liens homonymes du contenu, ex. « retour ») */
const nav = (name: string) => page.getByRole('navigation').getByRole('link', { name, exact: true });

async function signInWithCredentials(password: string) {
  await page.goto('/fr/platform/login');
  await page.getByLabel('Adresse e-mail').fill(account().email);
  await page.getByLabel('Mot de passe').fill(password);
  await page.getByRole('button', { name: 'Continuer' }).click();
}

async function openTenant() {
  await nav('Tenants').click();
  await page.getByPlaceholder('Nom ou identifiant').fill(`e2e-${suffix}`);
  await page.getByRole('button', { name: 'Rechercher' }).click();
  await page.getByText(`Tenant E2E ${suffix}`).click();
  await expect(page.getByRole('heading', { name: `Tenant E2E ${suffix}` })).toBeVisible();
}

test('la console exige une connexion', async () => {
  await page.goto('/fr/platform/tenants');
  await expect(page).toHaveURL(/\/fr\/platform\/login\?next=%2Fplatform%2Ftenants/);
  await expect(page.getByRole('heading', { name: 'Connexion SuperAdmin' })).toBeVisible();
});

test('refuse des identifiants invalides avec un message générique', async () => {
  await signInWithCredentials('mauvais-mot-de-passe');
  // (Next.js ajoute son propre annonceur de navigation, lui aussi role="alert")
  await expect(page.locator('main').getByRole('alert')).toHaveText(
    'Adresse e-mail ou mot de passe incorrect.',
  );
});

test('première connexion : enrôlement MFA, codes de secours, nouveau mot de passe', async () => {
  await signInWithCredentials(account().password);

  await expect(
    page.getByRole('heading', { name: "Activez l'authentification à deux facteurs" }),
  ).toBeVisible();
  await expect(page.getByRole('img', { name: /QR code/ })).toBeVisible();
  mfaSecret = (await page.locator('code').first().innerText()).replace(/\s/g, '');
  expect(mfaSecret).toMatch(/^[A-Z2-7]{32}$/);

  await page.getByLabel('Code à 6 chiffres').fill(totpCode(mfaSecret));
  await page.getByRole('button', { name: 'Activer' }).click();

  await expect(page.getByRole('heading', { name: 'Codes de secours' })).toBeVisible();
  await expect(page.locator('ul[dir="ltr"] li')).toHaveCount(10);
  await page.getByRole('button', { name: "J'ai conservé mes codes de secours" }).click();

  await expect(page.getByRole('heading', { name: 'Choisissez votre mot de passe' })).toBeVisible();
  await page.getByLabel('Nouveau mot de passe').fill(NEW_PASSWORD);
  await page.getByLabel('Confirmation').fill(NEW_PASSWORD);
  await page.getByRole('button', { name: 'Enregistrer et se connecter' }).click();

  await expect(page).toHaveURL(/\/fr\/platform$/);
  await expect(page.getByRole('heading', { name: 'Tableau de bord' })).toBeVisible();
  await expect(page.getByText('E2E SuperAdmin')).toBeVisible();
});

test('crée un client, provisionne un tenant et obtient le lien d’activation', async () => {
  await nav('Clients').click();
  await page.getByRole('button', { name: 'Nouveau client' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Nom', { exact: true }).fill(`Groupe E2E ${suffix}`);
  await dialog.getByLabel('Raison sociale').fill(`Groupe E2E ${suffix} SA`);
  await dialog.getByLabel('Pays').selectOption('MA');
  await dialog.getByRole('button', { name: 'Créer' }).click();
  await expect(page.getByRole('heading', { name: `Groupe E2E ${suffix}` })).toBeVisible();

  await page.getByRole('link', { name: 'Nouveau tenant pour ce client' }).click();
  await expect(page.getByRole('heading', { name: 'Provisionner un tenant' })).toBeVisible();
  await page.getByLabel('Nom', { exact: true }).fill(`Tenant E2E ${suffix}`);
  await page.getByLabel('Identifiant').fill(`e2e-${suffix}`);
  await page.getByLabel("E-mail de l'administrateur").fill(`admin-${suffix}@e2e.test`);
  await page.getByLabel("Nom de l'administrateur").fill('Admin E2E');
  await page.getByRole('button', { name: 'Provisionner' }).click();

  const invitation = page.getByRole('dialog');
  await expect(invitation.getByRole('heading', { name: "Lien d'activation" })).toBeVisible();
  await expect(invitation.locator('code')).toContainText('/fr/activation#tenant=');
  await invitation.getByRole('button', { name: "J'ai transmis le lien" }).click();

  await expect(page.getByRole('heading', { name: `Tenant E2E ${suffix}` })).toBeVisible();
  await page.getByRole('tab', { name: 'Administrateurs' }).click();
  await expect(page.getByText(`admin-${suffix}@e2e.test`)).toBeVisible();
  await expect(page.getByText('Invitation en attente')).toBeVisible();
});

test('refuse un module dont les dépendances ne sont pas activées', async () => {
  await openTenant();
  await page.getByRole('tab', { name: 'Modules' }).click();
  const payroll = page
    .getByRole('listitem')
    .filter({ has: page.getByText('Paie', { exact: true }) });
  await payroll.getByRole('button', { name: 'Activer' }).click();
  await expect(page.getByText(/Dépendances de modules non respectées/)).toBeVisible();
});

test('suspend puis réactive le tenant, et trace l’opération dans le journal', async () => {
  await openTenant();
  await page.getByRole('button', { name: 'Suspendre' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('button', { name: 'Suspendre' })).toBeDisabled(); // motif obligatoire
  await dialog.getByLabel('Motif de la suspension').fill('Contrôle E2E');
  await dialog.getByRole('button', { name: 'Suspendre' }).click();
  await expect(page.getByText(/motif : Contrôle E2E/)).toBeVisible();

  await page.getByRole('button', { name: 'Réactiver' }).click();
  await expect(page.getByText(/motif : Contrôle E2E/)).toBeHidden();

  await nav("Journal d'administration").click();
  await page.getByLabel('Action').fill('tenant.suspend');
  await page.getByRole('button', { name: 'Filtrer' }).click();
  await expect(page.getByRole('cell', { name: 'tenant.suspend' }).first()).toBeVisible();
});

test('se déconnecte : la console redevient inaccessible', async () => {
  await page.getByRole('button', { name: 'Se déconnecter' }).click();
  await expect(page.getByRole('heading', { name: 'Connexion SuperAdmin' })).toBeVisible();
  await page.goto('/fr/platform/clients');
  await expect(page).toHaveURL(/\/platform\/login/);
});

test('se reconnecte avec le nouveau mot de passe et un code TOTP', async () => {
  await signInWithCredentials(NEW_PASSWORD);
  await expect(page.getByRole('heading', { name: 'Vérification en deux étapes' })).toBeVisible();
  // Pas suivant : celui de l'activation a déjà été consommé (anti-rejeu)
  await page.getByLabel('Code à 6 chiffres').fill(totpCode(mfaSecret, 1));
  await page.getByRole('button', { name: 'Vérifier' }).click();
  await expect(page.getByRole('heading', { name: 'Tableau de bord' })).toBeVisible();
});

test('la page de connexion s’affiche de droite à gauche en arabe', async () => {
  await page.goto('/ar/platform/login');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.getByRole('heading', { name: 'دخول المشرف العام' })).toBeVisible();
});
