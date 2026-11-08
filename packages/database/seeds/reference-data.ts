/**
 * Référentiels mondiaux (schéma platform) : langues, devises, pays, catalogue des modules.
 * Données de référence réelles (ISO 639-1, ISO 4217, ISO 3166-1), non fictives.
 */
import type { PrismaClient } from '../src/generated/prisma/client.js';

type Labels = { fr: string; en: string; ar: string };

export const LANGUAGES: { code: string; labels: Labels; direction: 'LTR' | 'RTL' }[] = [
  { code: 'fr', labels: { fr: 'Français', en: 'French', ar: 'الفرنسية' }, direction: 'LTR' },
  { code: 'en', labels: { fr: 'Anglais', en: 'English', ar: 'الإنجليزية' }, direction: 'LTR' },
  { code: 'ar', labels: { fr: 'Arabe', en: 'Arabic', ar: 'العربية' }, direction: 'RTL' },
];

export const CURRENCIES: { code: string; labels: Labels; minorUnits: number }[] = [
  {
    code: 'MAD',
    labels: { fr: 'Dirham marocain', en: 'Moroccan dirham', ar: 'الدرهم المغربي' },
    minorUnits: 2,
  },
  { code: 'EUR', labels: { fr: 'Euro', en: 'Euro', ar: 'اليورو' }, minorUnits: 2 },
  {
    code: 'USD',
    labels: { fr: 'Dollar américain', en: 'US dollar', ar: 'الدولار الأمريكي' },
    minorUnits: 2,
  },
  {
    code: 'GBP',
    labels: { fr: 'Livre sterling', en: 'Pound sterling', ar: 'الجنيه الإسترليني' },
    minorUnits: 2,
  },
  {
    code: 'CHF',
    labels: { fr: 'Franc suisse', en: 'Swiss franc', ar: 'الفرنك السويسري' },
    minorUnits: 2,
  },
  {
    code: 'CAD',
    labels: { fr: 'Dollar canadien', en: 'Canadian dollar', ar: 'الدولار الكندي' },
    minorUnits: 2,
  },
  {
    code: 'XOF',
    labels: { fr: 'Franc CFA (BCEAO)', en: 'West African CFA franc', ar: 'فرنك غرب أفريقيا' },
    minorUnits: 0,
  },
  {
    code: 'TND',
    labels: { fr: 'Dinar tunisien', en: 'Tunisian dinar', ar: 'الدينار التونسي' },
    minorUnits: 3,
  },
  {
    code: 'DZD',
    labels: { fr: 'Dinar algérien', en: 'Algerian dinar', ar: 'الدينار الجزائري' },
    minorUnits: 2,
  },
  {
    code: 'AED',
    labels: { fr: 'Dirham des Émirats', en: 'UAE dirham', ar: 'الدرهم الإماراتي' },
    minorUnits: 2,
  },
  {
    code: 'SAR',
    labels: { fr: 'Riyal saoudien', en: 'Saudi riyal', ar: 'الريال السعودي' },
    minorUnits: 2,
  },
];

export const COUNTRIES: {
  code: string;
  alpha3: string;
  labels: Labels;
  currency: string;
  locale: string;
  timezone: string;
}[] = [
  {
    code: 'MA',
    alpha3: 'MAR',
    labels: { fr: 'Maroc', en: 'Morocco', ar: 'المغرب' },
    currency: 'MAD',
    locale: 'fr',
    timezone: 'Africa/Casablanca',
  },
  {
    code: 'FR',
    alpha3: 'FRA',
    labels: { fr: 'France', en: 'France', ar: 'فرنسا' },
    currency: 'EUR',
    locale: 'fr',
    timezone: 'Europe/Paris',
  },
  {
    code: 'SN',
    alpha3: 'SEN',
    labels: { fr: 'Sénégal', en: 'Senegal', ar: 'السنغال' },
    currency: 'XOF',
    locale: 'fr',
    timezone: 'Africa/Dakar',
  },
  {
    code: 'CI',
    alpha3: 'CIV',
    labels: { fr: "Côte d'Ivoire", en: "Côte d'Ivoire", ar: 'ساحل العاج' },
    currency: 'XOF',
    locale: 'fr',
    timezone: 'Africa/Abidjan',
  },
  {
    code: 'TN',
    alpha3: 'TUN',
    labels: { fr: 'Tunisie', en: 'Tunisia', ar: 'تونس' },
    currency: 'TND',
    locale: 'fr',
    timezone: 'Africa/Tunis',
  },
  {
    code: 'DZ',
    alpha3: 'DZA',
    labels: { fr: 'Algérie', en: 'Algeria', ar: 'الجزائر' },
    currency: 'DZD',
    locale: 'fr',
    timezone: 'Africa/Algiers',
  },
  {
    code: 'BE',
    alpha3: 'BEL',
    labels: { fr: 'Belgique', en: 'Belgium', ar: 'بلجيكا' },
    currency: 'EUR',
    locale: 'fr',
    timezone: 'Europe/Brussels',
  },
  {
    code: 'ES',
    alpha3: 'ESP',
    labels: { fr: 'Espagne', en: 'Spain', ar: 'إسبانيا' },
    currency: 'EUR',
    locale: 'en',
    timezone: 'Europe/Madrid',
  },
  {
    code: 'DE',
    alpha3: 'DEU',
    labels: { fr: 'Allemagne', en: 'Germany', ar: 'ألمانيا' },
    currency: 'EUR',
    locale: 'en',
    timezone: 'Europe/Berlin',
  },
  {
    code: 'CH',
    alpha3: 'CHE',
    labels: { fr: 'Suisse', en: 'Switzerland', ar: 'سويسرا' },
    currency: 'CHF',
    locale: 'fr',
    timezone: 'Europe/Zurich',
  },
  {
    code: 'GB',
    alpha3: 'GBR',
    labels: { fr: 'Royaume-Uni', en: 'United Kingdom', ar: 'المملكة المتحدة' },
    currency: 'GBP',
    locale: 'en',
    timezone: 'Europe/London',
  },
  {
    code: 'US',
    alpha3: 'USA',
    labels: { fr: 'États-Unis', en: 'United States', ar: 'الولايات المتحدة' },
    currency: 'USD',
    locale: 'en',
    timezone: 'America/New_York',
  },
  {
    code: 'CA',
    alpha3: 'CAN',
    labels: { fr: 'Canada', en: 'Canada', ar: 'كندا' },
    currency: 'CAD',
    locale: 'fr',
    timezone: 'America/Toronto',
  },
  {
    code: 'AE',
    alpha3: 'ARE',
    labels: {
      fr: 'Émirats arabes unis',
      en: 'United Arab Emirates',
      ar: 'الإمارات العربية المتحدة',
    },
    currency: 'AED',
    locale: 'ar',
    timezone: 'Asia/Dubai',
  },
  {
    code: 'SA',
    alpha3: 'SAU',
    labels: { fr: 'Arabie saoudite', en: 'Saudi Arabia', ar: 'المملكة العربية السعودية' },
    currency: 'SAR',
    locale: 'ar',
    timezone: 'Asia/Riyadh',
  },
];

/** Catalogue des modules — docs/02-cartographie-fonctionnelle.md */
export const MODULES: { code: string; labels: Labels; dependsOn: string[]; isCore: boolean }[] = [
  {
    code: 'core',
    labels: { fr: 'Socle plateforme', en: 'Platform core', ar: 'نواة المنصة' },
    dependsOn: [],
    isCore: true,
  },
  {
    code: 'iam',
    labels: { fr: 'Identités et accès', en: 'Identity & access', ar: 'الهويات والصلاحيات' },
    dependsOn: ['core'],
    isCore: true,
  },
  {
    code: 'workflow',
    labels: { fr: 'Workflows', en: 'Workflows', ar: 'مسارات العمل' },
    dependsOn: ['iam'],
    isCore: true,
  },
  {
    code: 'notification',
    labels: { fr: 'Notifications', en: 'Notifications', ar: 'الإشعارات' },
    dependsOn: ['core'],
    isCore: true,
  },
  {
    code: 'organization',
    labels: { fr: 'Organisation', en: 'Organization', ar: 'الهيكل التنظيمي' },
    dependsOn: ['iam'],
    isCore: true,
  },
  {
    code: 'employee',
    labels: {
      fr: 'Administration du personnel',
      en: 'Employee administration',
      ar: 'إدارة شؤون الموظفين',
    },
    dependsOn: ['organization'],
    isCore: true,
  },
  {
    code: 'document',
    labels: { fr: 'Documents RH', en: 'HR documents', ar: 'وثائق الموارد البشرية' },
    dependsOn: ['employee'],
    isCore: true,
  },
  {
    code: 'contract',
    labels: { fr: 'Contrats et avenants', en: 'Contracts & amendments', ar: 'العقود والملاحق' },
    dependsOn: ['employee', 'workflow'],
    isCore: false,
  },
  {
    code: 'movement',
    labels: {
      fr: 'Mouvements et départs',
      en: 'Movements & terminations',
      ar: 'التنقلات والمغادرة',
    },
    dependsOn: ['employee', 'workflow'],
    isCore: false,
  },
  {
    code: 'leave',
    labels: { fr: 'Congés et absences', en: 'Leave & absences', ar: 'العطل والغيابات' },
    dependsOn: ['employee', 'workflow'],
    isCore: false,
  },
  {
    code: 'time',
    labels: { fr: 'Temps et présences', en: 'Time & attendance', ar: 'الوقت والحضور' },
    dependsOn: ['leave'],
    isCore: false,
  },
  {
    code: 'recruitment',
    labels: { fr: 'Recrutement', en: 'Recruitment', ar: 'التوظيف' },
    dependsOn: ['organization', 'workflow'],
    isCore: false,
  },
  {
    code: 'skill',
    labels: { fr: 'Compétences', en: 'Skills', ar: 'الكفاءات' },
    dependsOn: ['employee'],
    isCore: false,
  },
  {
    code: 'training',
    labels: { fr: 'Formation', en: 'Training', ar: 'التكوين' },
    dependsOn: ['skill', 'workflow'],
    isCore: false,
  },
  {
    code: 'performance',
    labels: {
      fr: 'Performance et évaluations',
      en: 'Performance & reviews',
      ar: 'الأداء والتقييم',
    },
    dependsOn: ['skill', 'workflow'],
    isCore: false,
  },
  {
    code: 'talent',
    labels: { fr: 'Carrière et talents', en: 'Career & talent', ar: 'المسار المهني والمواهب' },
    dependsOn: ['performance', 'training'],
    isCore: false,
  },
  {
    code: 'payroll',
    labels: { fr: 'Paie', en: 'Payroll', ar: 'الأجور' },
    dependsOn: ['contract', 'leave'],
    isCore: false,
  },
  {
    code: 'benefits',
    labels: { fr: 'Avantages sociaux', en: 'Benefits', ar: 'المزايا الاجتماعية' },
    dependsOn: ['employee'],
    isCore: false,
  },
  {
    code: 'builder',
    labels: { fr: 'Paramétrage no-code', en: 'No-code builder', ar: 'الإعداد بدون برمجة' },
    dependsOn: ['iam'],
    isCore: false,
  },
  {
    code: 'reporting',
    labels: { fr: 'Reporting et BI', en: 'Reporting & BI', ar: 'التقارير وذكاء الأعمال' },
    dependsOn: ['employee'],
    isCore: false,
  },
  {
    code: 'integration',
    labels: { fr: 'Intégrations', en: 'Integrations', ar: 'التكامل' },
    dependsOn: ['core'],
    isCore: false,
  },
  {
    code: 'compliance',
    labels: {
      fr: 'Conformité et données personnelles',
      en: 'Compliance & privacy',
      ar: 'الامتثال وحماية المعطيات',
    },
    dependsOn: ['employee'],
    isCore: false,
  },
];

export async function seedReferenceData(prisma: PrismaClient): Promise<void> {
  for (const l of LANGUAGES) {
    await prisma.language.upsert({
      where: { code: l.code },
      create: { code: l.code, labels: l.labels, direction: l.direction },
      update: { labels: l.labels, direction: l.direction },
    });
  }
  for (const c of CURRENCIES) {
    await prisma.currency.upsert({
      where: { code: c.code },
      create: { code: c.code, labels: c.labels, minorUnits: c.minorUnits },
      update: { labels: c.labels, minorUnits: c.minorUnits },
    });
  }
  for (const c of COUNTRIES) {
    const data = {
      alpha3: c.alpha3,
      labels: c.labels,
      defaultCurrency: c.currency,
      defaultLocale: c.locale,
      defaultTimezone: c.timezone,
    };
    await prisma.country.upsert({
      where: { code: c.code },
      create: { code: c.code, ...data },
      update: data,
    });
  }
  for (const [order, m] of MODULES.entries()) {
    const data = {
      labels: m.labels,
      dependsOn: m.dependsOn,
      isCore: m.isCore,
      displayOrder: order,
    };
    await prisma.module.upsert({
      where: { code: m.code },
      create: { code: m.code, ...data },
      update: data,
    });
  }
}
