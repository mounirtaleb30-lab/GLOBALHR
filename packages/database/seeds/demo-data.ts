/**
 * Données de DÉMONSTRATION (désactivables : SEED_DEMO=false).
 *
 * Deux tenants distincts — indispensables aussi pour démontrer l'isolation :
 *  - « Groupe Atlas » (atlas) : Maroc, France, Sénégal
 *  - « Beta Industries » (beta) : Maroc
 *
 * Les identifiants sont DÉTERMINISTES (UUID v5) afin que le seed soit idempotent.
 * Les données tenant sont écrites via runInTenantContext : même le propriétaire des
 * tables est soumis à la RLS (FORCE ROW LEVEL SECURITY).
 */
import { v5 as uuidv5 } from 'uuid';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { runInTenantContext, type TenantTransaction } from '../src/tenant-context.js';

const NAMESPACE = '6f1d3c2e-8a4b-4e7f-9c1a-2b3d4e5f6a7b';
const id = (...parts: string[]) => uuidv5(parts.join(':'), NAMESPACE);
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

type Labels = { fr: string; en: string; ar: string };

interface DemoOrgUnit {
  code: string;
  type: 'DIRECTION' | 'DEPARTMENT' | 'SERVICE' | 'TEAM';
  labels: Labels;
  parent?: string;
  costCenter?: string;
}

interface DemoCompany {
  code: string;
  legalName: string;
  tradeName: string;
  country: string;
  currency: string;
  timezone: string;
  establishments: { code: string; name: string; city: string; postalCode: string }[];
  costCenters: { code: string; labels: Labels }[];
  orgUnits: DemoOrgUnit[];
}

interface DemoTenant {
  key: string;
  clientName: string;
  clientLegalName: string;
  clientCountry: string;
  tenantName: string;
  defaultCurrency: string;
  defaultTimezone: string;
  license: { plan: string; maxEmployees: number; maxUsers: number };
  companies: DemoCompany[];
}

const ORG_UNIT_TYPES: { code: DemoOrgUnit['type']; rank: number; labels: Labels }[] = [
  { code: 'DIRECTION', rank: 1, labels: { fr: 'Direction', en: 'Division', ar: 'مديرية' } },
  { code: 'DEPARTMENT', rank: 2, labels: { fr: 'Département', en: 'Department', ar: 'قسم' } },
  { code: 'SERVICE', rank: 3, labels: { fr: 'Service', en: 'Unit', ar: 'مصلحة' } },
  { code: 'TEAM', rank: 4, labels: { fr: 'Équipe', en: 'Team', ar: 'فريق' } },
];

const ENABLED_MODULES = [
  'core',
  'iam',
  'workflow',
  'notification',
  'organization',
  'employee',
  'document',
];

const groupStructure = (prefix: string): DemoOrgUnit[] => [
  {
    code: `${prefix}-DG`,
    type: 'DIRECTION',
    labels: { fr: 'Direction générale', en: 'General management', ar: 'الإدارة العامة' },
    costCenter: `${prefix}-CC-100`,
  },
  {
    code: `${prefix}-DRH`,
    type: 'DIRECTION',
    parent: `${prefix}-DG`,
    labels: {
      fr: 'Direction des ressources humaines',
      en: 'Human resources division',
      ar: 'مديرية الموارد البشرية',
    },
    costCenter: `${prefix}-CC-200`,
  },
  {
    code: `${prefix}-DAF`,
    type: 'DIRECTION',
    parent: `${prefix}-DG`,
    labels: {
      fr: 'Direction administrative et financière',
      en: 'Finance & administration division',
      ar: 'المديرية الإدارية والمالية',
    },
    costCenter: `${prefix}-CC-300`,
  },
  {
    code: `${prefix}-COMPTA`,
    type: 'DEPARTMENT',
    parent: `${prefix}-DAF`,
    labels: { fr: 'Comptabilité', en: 'Accounting', ar: 'المحاسبة' },
    costCenter: `${prefix}-CC-300`,
  },
  {
    code: `${prefix}-FOURN`,
    type: 'SERVICE',
    parent: `${prefix}-COMPTA`,
    labels: { fr: 'Comptabilité fournisseurs', en: 'Accounts payable', ar: 'حسابات الموردين' },
    costCenter: `${prefix}-CC-300`,
  },
  {
    code: `${prefix}-DSI`,
    type: 'DIRECTION',
    parent: `${prefix}-DG`,
    labels: {
      fr: 'Direction des systèmes d’information',
      en: 'IT division',
      ar: 'مديرية نظم المعلومات',
    },
    costCenter: `${prefix}-CC-400`,
  },
  {
    code: `${prefix}-DEV`,
    type: 'TEAM',
    parent: `${prefix}-DSI`,
    labels: { fr: 'Équipe développement', en: 'Development team', ar: 'فريق التطوير' },
    costCenter: `${prefix}-CC-400`,
  },
];

const costCenters = (prefix: string) => [
  {
    code: `${prefix}-CC-100`,
    labels: { fr: 'Direction générale', en: 'General management', ar: 'الإدارة العامة' },
  },
  {
    code: `${prefix}-CC-200`,
    labels: { fr: 'Ressources humaines', en: 'Human resources', ar: 'الموارد البشرية' },
  },
  { code: `${prefix}-CC-300`, labels: { fr: 'Finance', en: 'Finance', ar: 'المالية' } },
  { code: `${prefix}-CC-400`, labels: { fr: 'Informatique', en: 'IT', ar: 'المعلوميات' } },
];

export const DEMO_TENANTS: DemoTenant[] = [
  {
    key: 'atlas',
    clientName: 'Groupe Atlas',
    clientLegalName: 'Groupe Atlas Holding SA',
    clientCountry: 'MA',
    tenantName: 'Groupe Atlas',
    defaultCurrency: 'MAD',
    defaultTimezone: 'Africa/Casablanca',
    license: { plan: 'ENTERPRISE', maxEmployees: 10_000, maxUsers: 12_000 },
    companies: [
      {
        code: 'ATLAS-MA',
        legalName: 'Atlas Maroc SA',
        tradeName: 'Atlas Maroc',
        country: 'MA',
        currency: 'MAD',
        timezone: 'Africa/Casablanca',
        establishments: [
          { code: 'CASA', name: 'Siège Casablanca', city: 'Casablanca', postalCode: '20000' },
          { code: 'TNG', name: 'Site de Tanger', city: 'Tanger', postalCode: '90000' },
        ],
        costCenters: costCenters('MA'),
        orgUnits: groupStructure('MA'),
      },
      {
        code: 'ATLAS-FR',
        legalName: 'Atlas France SAS',
        tradeName: 'Atlas France',
        country: 'FR',
        currency: 'EUR',
        timezone: 'Europe/Paris',
        establishments: [
          { code: 'PAR', name: 'Bureau de Paris', city: 'Paris', postalCode: '75008' },
        ],
        costCenters: costCenters('FR'),
        orgUnits: groupStructure('FR'),
      },
      {
        code: 'ATLAS-SN',
        legalName: 'Atlas Sénégal SA',
        tradeName: 'Atlas Sénégal',
        country: 'SN',
        currency: 'XOF',
        timezone: 'Africa/Dakar',
        establishments: [
          { code: 'DKR', name: 'Agence de Dakar', city: 'Dakar', postalCode: '10200' },
        ],
        costCenters: costCenters('SN'),
        orgUnits: groupStructure('SN'),
      },
    ],
  },
  {
    key: 'beta',
    clientName: 'Beta Industries',
    clientLegalName: 'Beta Industries SARL',
    clientCountry: 'MA',
    tenantName: 'Beta Industries',
    defaultCurrency: 'MAD',
    defaultTimezone: 'Africa/Casablanca',
    license: { plan: 'BUSINESS', maxEmployees: 1_000, maxUsers: 1_200 },
    companies: [
      {
        code: 'BETA-MA',
        legalName: 'Beta Industries SARL',
        tradeName: 'Beta Industries',
        country: 'MA',
        currency: 'MAD',
        timezone: 'Africa/Casablanca',
        establishments: [
          { code: 'RBT', name: 'Usine de Rabat', city: 'Rabat', postalCode: '10000' },
        ],
        costCenters: costCenters('BETA'),
        orgUnits: groupStructure('BETA'),
      },
    ],
  },
];

export const demoTenantId = (key: string) => id(key, 'tenant');

async function seedTenantData(
  tx: TenantTransaction,
  t: DemoTenant,
  tenantId: string,
): Promise<void> {
  const validFrom = day('2024-01-01');

  await tx.securityPolicy.upsert({ where: { tenantId }, create: { tenantId }, update: {} });

  for (const type of ORG_UNIT_TYPES) {
    const typeId = id(t.key, 'org-unit-type', type.code);
    await tx.orgUnitType.upsert({
      where: { id: typeId },
      create: { id: typeId, tenantId, code: type.code, rank: type.rank, labels: type.labels },
      update: { rank: type.rank, labels: type.labels },
    });
  }

  for (const c of t.companies) {
    const companyId = id(t.key, 'company', c.code);
    const companyData = {
      legalName: c.legalName,
      tradeName: c.tradeName,
      countryCode: c.country,
      currencyCode: c.currency,
      timezone: c.timezone,
    };
    await tx.company.upsert({
      where: { id: companyId },
      create: { id: companyId, tenantId, code: c.code, validFrom, ...companyData },
      update: companyData,
    });

    for (const e of c.establishments) {
      const establishmentId = id(t.key, 'establishment', c.code, e.code);
      const data = {
        name: e.name,
        city: e.city,
        postalCode: e.postalCode,
        countryCode: c.country,
        timezone: c.timezone,
      };
      await tx.establishment.upsert({
        where: { id: establishmentId },
        create: { id: establishmentId, tenantId, companyId, code: e.code, validFrom, ...data },
        update: data,
      });
    }

    for (const cc of c.costCenters) {
      const costCenterId = id(t.key, 'cost-center', cc.code);
      await tx.costCenter.upsert({
        where: { id: costCenterId },
        create: {
          id: costCenterId,
          tenantId,
          companyId,
          code: cc.code,
          labels: cc.labels,
          validFrom,
        },
        update: { labels: cc.labels },
      });
    }

    // Les parents sont déclarés avant leurs enfants
    for (const u of c.orgUnits) {
      const orgUnitId = id(t.key, 'org-unit', u.code);
      await tx.organizationalUnit.upsert({
        where: { id: orgUnitId },
        create: { id: orgUnitId, tenantId, companyId, code: u.code },
        update: {},
      });
      const versionId = id(t.key, 'org-unit-version', u.code, '2024-01-01');
      const versionData = {
        parentId: u.parent ? id(t.key, 'org-unit', u.parent) : null,
        unitTypeId: id(t.key, 'org-unit-type', u.type),
        labels: u.labels,
        costCenterId: u.costCenter ? id(t.key, 'cost-center', u.costCenter) : null,
      };
      await tx.orgUnitVersion.upsert({
        where: { id: versionId },
        create: { id: versionId, tenantId, orgUnitId, validFrom, ...versionData },
        update: versionData,
      });
    }
  }
}

export async function seedDemoData(prisma: PrismaClient): Promise<void> {
  for (const t of DEMO_TENANTS) {
    const clientId = id(t.key, 'client');
    const tenantId = demoTenantId(t.key);

    const clientData = {
      name: t.clientName,
      legalName: t.clientLegalName,
      countryCode: t.clientCountry,
    };
    await prisma.client.upsert({
      where: { id: clientId },
      create: { id: clientId, ...clientData },
      update: clientData,
    });

    const tenantData = {
      name: t.tenantName,
      status: 'ACTIVE' as const,
      defaultCurrency: t.defaultCurrency,
      defaultTimezone: t.defaultTimezone,
      defaultLocale: 'fr',
    };
    await prisma.tenant.upsert({
      where: { id: tenantId },
      create: { id: tenantId, clientId, slug: t.key, activatedAt: new Date(), ...tenantData },
      update: tenantData,
    });

    const licenseId = id(t.key, 'license', '2026');
    const licenseData = {
      plan: t.license.plan,
      maxEmployees: t.license.maxEmployees,
      maxUsers: t.license.maxUsers,
    };
    await prisma.license.upsert({
      where: { id: licenseId },
      create: {
        id: licenseId,
        tenantId,
        startsOn: day('2026-01-01'),
        endsOn: day('2027-01-01'),
        ...licenseData,
      },
      update: licenseData,
    });

    for (const moduleCode of ENABLED_MODULES) {
      await prisma.tenantModule.upsert({
        where: { tenantId_moduleCode: { tenantId, moduleCode } },
        create: { tenantId, moduleCode, enabled: true, enabledAt: new Date() },
        update: { enabled: true },
      });
    }

    await runInTenantContext(prisma, { tenantId }, (tx) => seedTenantData(tx, t, tenantId), {
      timeoutMs: 60_000,
    });
  }
}
