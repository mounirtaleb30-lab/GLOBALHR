import { z } from 'zod';
import { labelsSchema } from '../i18n.js';
import { PERMISSION_CODES, type PermissionCode } from '../iam/permissions.js';

// ---------------------------------------------------------------------------
// Pages du produit (catalogue FERMÉ) : seules cibles internes possibles d'un menu.
// Chaque page garde SES conditions d'accès (permissions, module) : le menu ne peut que
// les restreindre, jamais les élargir. Source unique pour la navigation web.
// ---------------------------------------------------------------------------
export interface SystemPage {
  href: string;
  /** Au moins une de ces permissions (vide : tout utilisateur connecté) */
  permissions: readonly PermissionCode[];
  /** Module soumis à licence qui doit être activé */
  module?: string;
  /** Toujours présente (début ou fin du menu), non déplaçable */
  pinned?: 'start' | 'end';
  /** Rubrique du menu standard */
  group?: 'hr' | 'admin';
}

export const SYSTEM_PAGES = {
  home: { href: '/app', permissions: [], pinned: 'start' },
  tasks: { href: '/app/tasks', permissions: [] },
  /** Tableau de bord RH (ADR-077) : sections selon les permissions des modules */
  analytics: {
    href: '/app/analytics',
    permissions: ['analytics.dashboard:read'],
    group: 'hr',
  },
  /** Rapports personnalisés (ADR-078) */
  reports: {
    href: '/app/reports',
    permissions: ['report.shared:read', 'report.definition:manage'],
    group: 'hr',
  },
  employees: { href: '/app/employees', permissions: ['employee.record:read'], group: 'hr' },
  imports: {
    href: '/app/imports',
    permissions: ['employee.import:manage', 'training.import:manage'],
    group: 'hr',
  },
  /** Attestations (ADR-076) : chacun obtient ou demande les siennes */
  attestations: { href: '/app/attestations', permissions: [], group: 'hr' },
  leave: {
    href: '/app/leave',
    permissions: ['leave.request:create', 'leave.request:read', 'leave.settings:manage'],
    module: 'leave',
    group: 'hr',
  },
  payroll: {
    href: '/app/payroll',
    permissions: [
      'payroll.rules:read',
      'payroll.simulation:run',
      'payroll.period:manage',
      'payroll.declaration:manage',
    ],
    module: 'payroll',
    group: 'hr',
  },
  payslips: {
    href: '/app/payslips',
    permissions: ['payroll.payslip:read'],
    module: 'payroll',
    group: 'hr',
  },
  users: { href: '/app/users', permissions: ['iam.user:read'], group: 'admin' },
  roles: { href: '/app/roles', permissions: ['iam.role:read'], group: 'admin' },
  security: { href: '/app/security', permissions: ['iam.security-policy:read'], group: 'admin' },
  workflows: { href: '/app/workflows', permissions: ['workflow.definition:read'], group: 'admin' },
  builder: {
    href: '/app/builder',
    permissions: ['builder.field:manage', 'builder.form:manage', 'builder.menu:manage'],
    module: 'builder',
    group: 'admin',
  },
  audit: { href: '/app/audit', permissions: ['audit.log:read'], group: 'admin' },
  branding: { href: '/app/branding', permissions: ['tenant.branding:manage'], group: 'admin' },
  training: {
    href: '/app/training',
    permissions: [
      'training.catalog:read',
      'training.request:create',
      'training.session:manage',
      'training.catalog:manage',
    ],
    module: 'training',
    group: 'hr',
  },
  performance: {
    href: '/app/performance',
    permissions: [],
    module: 'performance',
    group: 'hr',
  },
  recruitment: {
    href: '/app/recruitment',
    permissions: [
      'recruitment.requisition:create',
      'recruitment.requisition:read',
      'recruitment.process:manage',
    ],
    module: 'recruitment',
    group: 'hr',
  },
  time: {
    href: '/app/time',
    permissions: [],
    module: 'time',
    group: 'hr',
  },
  talent: {
    href: '/app/talent',
    permissions: [],
    module: 'talent',
    group: 'hr',
  },
  notifications: {
    href: '/app/notifications',
    permissions: ['notification.settings:manage'],
    group: 'admin',
  },
  organization: {
    href: '/app/organization',
    permissions: ['organization.structure:read'],
    group: 'hr',
  },
  companies: { href: '/app/companies', permissions: ['organization.company:read'], group: 'hr' },
  account: { href: '/app/account', permissions: [], pinned: 'end' },
} as const satisfies Record<string, SystemPage>;
export type SystemPageCode = keyof typeof SYSTEM_PAGES;
export const SYSTEM_PAGE_CODES = Object.keys(SYSTEM_PAGES) as SystemPageCode[];
/** Pages plaçables dans un menu personnalisé (les pages épinglées sont ajoutées d'office) */
export const MENU_PAGE_CODES = SYSTEM_PAGE_CODES.filter(
  (c) => !(SYSTEM_PAGES[c] as SystemPage).pinned,
) as SystemPageCode[];

/** La page est-elle accessible (permissions effectives et modules activés) ? */
export function canOpenSystemPage(
  code: SystemPageCode,
  can: (permission: PermissionCode) => boolean,
  hasModule: (module: string) => boolean,
): boolean {
  const page: SystemPage = SYSTEM_PAGES[code];
  if (page.module && !hasModule(page.module)) return false;
  return page.permissions.length === 0 || page.permissions.some(can);
}

// ---------------------------------------------------------------------------
// Menu personnalisé (T4-07) : 2 niveaux au plus (groupes → entrées)
// ---------------------------------------------------------------------------
export const MENU_LIMITS = { entries: 60, topLevel: 30, groupChildren: 30 } as const;

/** Lien externe : HTTPS uniquement, sans identifiants dans l'adresse */
const httpsUrl = z
  .url({ protocol: /^https$/, normalize: true })
  .max(2000)
  // Partie « autorité » (avant le premier / ? #) sans @ : aucun identifiant dans l'adresse
  .refine((v) => !/^https:\/\/[^/?#]*@/i.test(v), {
    message: 'Identifiants interdits dans l’adresse',
  });

const permission = z.enum(PERMISSION_CODES as [PermissionCode, ...PermissionCode[]]);

const pageEntry = z.strictObject({
  type: z.literal('SYSTEM_PAGE'),
  page: z.enum(MENU_PAGE_CODES as [SystemPageCode, ...SystemPageCode[]]),
  /** Libellé personnalisé (sinon : nom de la page dans la langue de l'utilisateur) */
  labels: labelsSchema.optional(),
  /** Permission SUPPLÉMENTAIRE exigée (restreint, n'élargit jamais) */
  requiredPermission: permission.optional(),
});
const linkEntry = z.strictObject({
  type: z.literal('EXTERNAL_LINK'),
  url: httpsUrl,
  labels: labelsSchema,
  requiredPermission: permission.optional(),
});
const leaf = z.discriminatedUnion('type', [pageEntry, linkEntry]);
const groupEntry = z.strictObject({
  type: z.literal('GROUP'),
  labels: labelsSchema,
  children: z.array(leaf).max(MENU_LIMITS.groupChildren),
});
export const menuEntrySchema = z.discriminatedUnion('type', [pageEntry, linkEntry, groupEntry]);
export type MenuEntry = z.infer<typeof menuEntrySchema>;
export type MenuLeaf = z.infer<typeof leaf>;

export const menuSchema = z
  .strictObject({ items: z.array(menuEntrySchema).max(MENU_LIMITS.topLevel) })
  .superRefine((menu, ctx) => {
    const leaves = menu.items.flatMap((e) => (e.type === 'GROUP' ? e.children : [e]));
    if (leaves.length + menu.items.filter((e) => e.type === 'GROUP').length > MENU_LIMITS.entries) {
      ctx.addIssue({
        code: 'custom',
        message: `${MENU_LIMITS.entries} entrées au plus`,
        path: ['items'],
      });
    }
    const seen = new Set<string>();
    leaves.forEach((e) => {
      if (e.type !== 'SYSTEM_PAGE') return;
      if (seen.has(e.page)) {
        ctx.addIssue({
          code: 'custom',
          message: `Page placée deux fois : ${e.page}`,
          path: ['items'],
        });
      }
      seen.add(e.page);
    });
  });
export type Menu = z.infer<typeof menuSchema>;

/** Paramétrage du menu (écran d'administration) */
export const menuSettingsSchema = z.object({
  /** false : menu standard (aucune personnalisation enregistrée) */
  custom: z.boolean(),
  items: z.array(menuEntrySchema),
  updatedAt: z.iso.datetime().nullable(),
});
export type MenuSettings = z.infer<typeof menuSettingsSchema>;

/**
 * Menu de l'utilisateur connecté, FILTRÉ par le serveur selon ses droits ; `null` = menu
 * standard (module non activé ou aucune personnalisation).
 */
export const userMenuSchema = z.object({ items: z.array(menuEntrySchema) }).nullable();
export type UserMenu = z.infer<typeof userMenuSchema>;
export const userMenuResponseSchema = z.object({ menu: userMenuSchema });

/** Menu standard : toutes les pages plaçables, dans l'ordre du catalogue */
export const defaultMenu = (): Menu => ({
  items: MENU_PAGE_CODES.map((page) => ({ type: 'SYSTEM_PAGE' as const, page })),
});

/** Entrées visibles pour un utilisateur ; les groupes vides disparaissent */
export function filterMenu(
  items: readonly MenuEntry[],
  can: (permission: PermissionCode) => boolean,
  hasModule: (module: string) => boolean,
): MenuEntry[] {
  const visible = (e: MenuLeaf) =>
    (!e.requiredPermission || can(e.requiredPermission)) &&
    (e.type !== 'SYSTEM_PAGE' || canOpenSystemPage(e.page, can, hasModule));
  const strip = (e: MenuLeaf): MenuLeaf => {
    const { requiredPermission: _, ...rest } = e;
    return rest;
  };
  return items.flatMap((e): MenuEntry[] => {
    if (e.type !== 'GROUP') return visible(e) ? [strip(e)] : [];
    const children = e.children.filter(visible).map(strip);
    return children.length ? [{ ...e, children }] : [];
  });
}
