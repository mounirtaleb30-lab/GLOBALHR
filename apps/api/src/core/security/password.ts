import { randomInt } from 'node:crypto';
import { hash, verify } from '@node-rs/argon2';
import { PASSWORD_MAX_LENGTH } from '@ghr/contracts';

/**
 * Argon2id — paramètres minimum recommandés par OWASP (m = 19 MiB, t = 2, p = 1).
 * docs/07-strategie-securite.md §3.1
 */
const ARGON2_OPTIONS = {
  algorithm: 2 /* Argon2id */,
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
} as const;

export function hashPassword(password: string): Promise<string> {
  return hash(password, ARGON2_OPTIONS);
}

export async function verifyPassword(passwordHash: string, password: string): Promise<boolean> {
  try {
    return await verify(passwordHash, password);
  } catch {
    return false;
  }
}

let dummyHash: Promise<string> | undefined;
/**
 * À appeler quand le compte n'existe pas : le temps de réponse reste identique à celui
 * d'un mot de passe erroné (aucune énumération de comptes par mesure du temps).
 */
export async function verifyAgainstDummy(password: string): Promise<false> {
  dummyHash ??= hashPassword('dummy-password-for-constant-time-checks');
  await verifyPassword(await dummyHash, password);
  return false;
}

/**
 * Extrait de mots de passe parmi les plus répandus (listes publiques de fuites).
 * Une vérification contre une base complète (HIBP k-anonymity) est prévue en option.
 */
const COMMON_PASSWORDS = new Set([
  '123456789012',
  'password1234',
  'motdepasse12',
  'azertyuiop12',
  'qwertyuiop12',
  '000000000000',
  '111111111111',
  '123123123123',
  'administrator',
  'admin1234567',
  'welcome12345',
  'iloveyou1234',
  'password123!',
  'p@ssw0rd1234',
  'changeme1234',
  'letmein12345',
  'bienvenue123',
  'azerty123456',
  'qwerty123456',
  'abc123456789',
  'football1234',
  'monkey123456',
  'dragon123456',
  'sunshine1234',
]);

export interface PasswordPolicyInput {
  password: string;
  email?: string;
  minLength: number;
}

/**
 * Politique conforme à NIST SP 800-63B : longueur, liste noire, absence d'éléments du
 * compte. Pas de règles de composition arbitraires (elles affaiblissent les choix réels).
 */
export function passwordPolicyViolations({
  password,
  email,
  minLength,
}: PasswordPolicyInput): string[] {
  const violations: string[] = [];
  if ([...password].length < minLength)
    violations.push(`at least ${minLength} characters required`);
  if (password.length > PASSWORD_MAX_LENGTH)
    violations.push(`at most ${PASSWORD_MAX_LENGTH} characters`);
  const lower = password.toLowerCase();
  if (COMMON_PASSWORDS.has(lower)) violations.push('password is too common');
  if (/^(.)\1+$/.test(password)) violations.push('password must not repeat a single character');
  const localPart = email?.split('@')[0]?.toLowerCase();
  if (localPart && localPart.length >= 3 && lower.includes(localPart)) {
    violations.push('password must not contain the account name');
  }
  return violations;
}

/** Sans caractères ambigus à la lecture ou à la dictée (0/O, 1/l/I) */
const TEMPORARY_ALPHABET = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/**
 * Mot de passe provisoire à communiquer de vive voix ou sur papier (ADR-069) : groupes de
 * quatre caractères séparés par des tirets, au moins 16 caractères tirés au hasard
 * (≈ 92 bits) et jamais moins que la longueur minimale de la politique.
 */
export function generateTemporaryPassword(minLength: number, email?: string): string {
  const random = (n: number) =>
    Array.from({ length: n }, () => TEMPORARY_ALPHABET[randomInt(TEMPORARY_ALPHABET.length)]).join(
      '',
    );
  // n groupes de 4 séparés par des tirets : 5n − 1 caractères
  const groups = Math.max(4, Math.ceil((minLength + 1) / 5));
  for (;;) {
    const password =
      5 * groups - 1 <= PASSWORD_MAX_LENGTH
        ? Array.from({ length: groups }, () => random(4)).join('-')
        : random(minLength); // politique extrême : sans séparateurs pour rester sous le maximum
    if (passwordPolicyViolations({ password, email, minLength }).length === 0) return password;
  }
}
