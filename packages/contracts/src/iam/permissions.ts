/**
 * Catalogue FERMÉ des permissions (docs/05-roles-permissions.md §1.1).
 *
 * Règle : une permission n'existe ici que si une route la CONTRÔLE réellement. Les
 * permissions des modules RH sont ajoutées avec leurs modules (Phase 6) — jamais à l'avance.
 * Le catalogue est synchronisé dans platform.permissions par `pnpm db:seed`.
 */
export interface PermissionDefinition {
  code: string;
  module: string;
  labels: { fr: string; en: string; ar: string };
  /** Classe de sensibilité des données exposées (docs/05 §1.3) */
  sensitivity?: 'C0' | 'C1' | 'C2' | 'C3';
  /**
   * Permission filtrée par périmètre (pays, société…). Les permissions NON filtrées portent
   * sur tout le tenant (administration, audit) : elles ne sont accordées que par une
   * attribution de périmètre TENANT — un périmètre restreint n'en donne aucune part.
   */
  scoped?: boolean;
}

export const PERMISSIONS = [
  // ---- Utilisateurs ---------------------------------------------------------
  {
    code: 'iam.user:read',
    module: 'iam',
    labels: { fr: 'Consulter les utilisateurs', en: 'View users', ar: 'عرض المستخدمين' },
    sensitivity: 'C1',
  },
  {
    code: 'iam.user:invite',
    module: 'iam',
    labels: { fr: 'Inviter des utilisateurs', en: 'Invite users', ar: 'دعوة المستخدمين' },
  },
  {
    code: 'iam.user:update',
    module: 'iam',
    labels: { fr: 'Modifier les utilisateurs', en: 'Edit users', ar: 'تعديل المستخدمين' },
  },
  {
    code: 'iam.user:deactivate',
    module: 'iam',
    labels: {
      fr: 'Désactiver / réactiver des utilisateurs',
      en: 'Deactivate / reactivate users',
      ar: 'تعطيل / إعادة تفعيل المستخدمين',
    },
  },
  {
    code: 'iam.user:reset_mfa',
    module: 'iam',
    labels: {
      fr: 'Réinitialiser la double authentification',
      en: 'Reset two-factor authentication',
      ar: 'إعادة تعيين المصادقة الثنائية',
    },
  },
  {
    code: 'iam.user:reset_password',
    module: 'iam',
    labels: {
      fr: 'Émettre un lien de réinitialisation du mot de passe',
      en: 'Issue a password reset link',
      ar: 'إصدار رابط لإعادة تعيين كلمة المرور',
    },
  },
  {
    code: 'iam.session:revoke',
    module: 'iam',
    labels: {
      fr: 'Révoquer les sessions des utilisateurs',
      en: 'Revoke user sessions',
      ar: 'إلغاء جلسات المستخدمين',
    },
  },
  {
    code: 'iam.delegation:manage',
    module: 'iam',
    labels: {
      fr: 'Gérer les délégations des autres utilisateurs (absences)',
      en: 'Manage other users’ delegations (absences)',
      ar: 'إدارة تفويضات المستخدمين الآخرين (الغياب)',
    },
  },
  // ---- Rôles et attributions ---------------------------------------------------
  {
    code: 'iam.role:read',
    module: 'iam',
    labels: { fr: 'Consulter les rôles', en: 'View roles', ar: 'عرض الأدوار' },
  },
  {
    code: 'iam.role:create',
    module: 'iam',
    labels: { fr: 'Créer des rôles', en: 'Create roles', ar: 'إنشاء الأدوار' },
  },
  {
    code: 'iam.role:update',
    module: 'iam',
    labels: {
      fr: 'Modifier les rôles personnalisés',
      en: 'Edit custom roles',
      ar: 'تعديل الأدوار المخصصة',
    },
  },
  {
    code: 'iam.role:delete',
    module: 'iam',
    labels: {
      fr: 'Supprimer les rôles personnalisés',
      en: 'Delete custom roles',
      ar: 'حذف الأدوار المخصصة',
    },
  },
  {
    code: 'iam.assignment:read',
    module: 'iam',
    labels: {
      fr: 'Consulter les attributions de rôles',
      en: 'View role assignments',
      ar: 'عرض إسناد الأدوار',
    },
  },
  {
    code: 'iam.assignment:manage',
    module: 'iam',
    labels: {
      fr: 'Attribuer et retirer des rôles',
      en: 'Assign and remove roles',
      ar: 'إسناد الأدوار وسحبها',
    },
  },
  // ---- Sécurité ----------------------------------------------------------------
  {
    code: 'iam.security-policy:read',
    module: 'iam',
    labels: {
      fr: 'Consulter la politique de sécurité',
      en: 'View security policy',
      ar: 'عرض سياسة الأمان',
    },
  },
  {
    code: 'iam.security-policy:configure',
    module: 'iam',
    labels: {
      fr: 'Paramétrer la politique de sécurité',
      en: 'Configure security policy',
      ar: 'إعداد سياسة الأمان',
    },
  },
  // ---- Audit -------------------------------------------------------------------
  {
    code: 'audit.log:read',
    module: 'core',
    labels: { fr: "Consulter le journal d'audit", en: 'View audit log', ar: 'عرض سجل التدقيق' },
    sensitivity: 'C2',
  },
  // ---- Organisation (lecture, soumise aux périmètres) -----------------------------
  {
    code: 'organization.company:read',
    module: 'organization',
    labels: { fr: 'Consulter les sociétés', en: 'View companies', ar: 'عرض الشركات' },
    scoped: true,
  },
  {
    code: 'organization.company:manage',
    module: 'organization',
    labels: {
      fr: 'Gérer les sociétés, établissements et centres de coûts',
      en: 'Manage companies, establishments and cost centers',
      ar: 'إدارة الشركات والمؤسسات ومراكز التكلفة',
    },
  },
  {
    code: 'organization.structure:read',
    module: 'organization',
    labels: {
      fr: "Consulter la structure et l'organigramme",
      en: 'View the structure and org chart',
      ar: 'عرض الهيكل والمخطط التنظيمي',
    },
    scoped: true,
  },
  {
    code: 'organization.structure:manage',
    module: 'organization',
    labels: {
      fr: 'Modifier la structure (unités datées, types)',
      en: 'Edit the structure (dated units, types)',
      ar: 'تعديل الهيكل (الوحدات المؤرخة والأنواع)',
    },
  },
  // ---- Dossier collaborateur (périmètres : société, établissement, unité, managers, soi) --
  {
    code: 'employee.record:read',
    module: 'employee',
    labels: {
      fr: 'Consulter les dossiers collaborateurs',
      en: 'View employee records',
      ar: 'عرض ملفات الموظفين',
    },
    sensitivity: 'C1',
    scoped: true,
  },
  {
    code: 'employee.record:read_sensitive',
    module: 'employee',
    labels: {
      fr: 'Consulter les données confidentielles (C2)',
      en: 'View confidential data (C2)',
      ar: 'عرض البيانات السرية (C2)',
    },
    sensitivity: 'C2',
    scoped: true,
  },
  {
    code: 'employee.record:read_restricted',
    module: 'employee',
    labels: {
      fr: 'Consulter les données restreintes (C3, lecture journalisée)',
      en: 'View restricted data (C3, logged access)',
      ar: 'عرض البيانات المقيّدة (C3، قراءة مسجّلة)',
    },
    sensitivity: 'C3',
    scoped: true,
  },
  {
    code: 'employee.record:manage',
    module: 'employee',
    labels: {
      fr: 'Embaucher et mettre à jour les dossiers (contrats, départs)',
      en: 'Hire and update records (contracts, terminations)',
      ar: 'التوظيف وتحديث الملفات (العقود، المغادرات)',
    },
    scoped: true,
  },
  {
    code: 'employee.movement:request',
    module: 'employee',
    labels: {
      fr: 'Demander des mouvements (soumis à validation)',
      en: 'Request movements (subject to approval)',
      ar: 'طلب حركات (خاضعة للمصادقة)',
    },
    scoped: true,
  },
  {
    code: 'employee.settings:manage',
    module: 'employee',
    labels: {
      fr: 'Paramétrer les types de contrat, motifs de départ et types de document',
      en: 'Configure contract types, termination reasons and document types',
      ar: 'إعداد أنواع العقود وأسباب المغادرة وأنواع الوثائق',
    },
  },
  {
    // Chaque ligne importée est exécutée avec les droits (et périmètres) de son auteur
    code: 'employee.import:manage',
    module: 'employee',
    labels: {
      fr: 'Importer en masse (collaborateurs, structure, référentiels, affectations)',
      en: 'Bulk import (employees, structure, reference data, assignments)',
      ar: 'الاستيراد الجماعي (الموظفون، الهيكل، المراجع، التعيينات)',
    },
  },
  // ---- Congés et absences (module sous licence « leave », ADR-057) -------------------
  {
    code: 'leave.request:read',
    module: 'leave',
    labels: {
      fr: 'Consulter les congés et soldes (calendrier d’équipe)',
      en: 'View leave and balances (team calendar)',
      ar: 'عرض الإجازات والأرصدة (رزنامة الفريق)',
    },
    scoped: true,
  },
  {
    code: 'leave.request:create',
    module: 'leave',
    labels: {
      fr: 'Demander un congé (soumis à validation)',
      en: 'Request leave (subject to approval)',
      ar: 'طلب إجازة (خاضع للموافقة)',
    },
    scoped: true,
  },
  {
    code: 'leave.request:manage',
    module: 'leave',
    labels: {
      fr: 'Gérer les congés : saisie directe, annulation, ajustement des soldes',
      en: 'Manage leave: direct entry, cancellation, balance adjustment',
      ar: 'تدبير الإجازات: الإدخال المباشر والإلغاء وتعديل الأرصدة',
    },
    scoped: true,
  },
  {
    code: 'leave.settings:manage',
    module: 'leave',
    labels: {
      fr: 'Paramétrer les types de congé, horaires de travail et jours fériés',
      en: 'Configure leave types, work schedules and public holidays',
      ar: 'إعداد أنواع الإجازات وأوقات العمل والعطل الرسمية',
    },
  },
  // ---- Paramétrage no-code ---------------------------------------------------------
  {
    code: 'builder.field:manage',
    module: 'builder',
    labels: {
      fr: 'Gérer les champs personnalisés',
      en: 'Manage custom fields',
      ar: 'إدارة الحقول المخصصة',
    },
  },
  {
    code: 'builder.form:manage',
    module: 'builder',
    labels: {
      fr: 'Concevoir et publier les formulaires',
      en: 'Design and publish forms',
      ar: 'تصميم النماذج ونشرها',
    },
  },
  {
    code: 'builder.menu:manage',
    module: 'builder',
    labels: {
      fr: 'Personnaliser le menu de navigation',
      en: 'Customize the navigation menu',
      ar: 'تخصيص قائمة التنقل',
    },
  },
  // ---- Workflows ------------------------------------------------------------------
  {
    code: 'workflow.definition:read',
    module: 'workflow',
    labels: { fr: 'Consulter les workflows', en: 'View workflows', ar: 'عرض مسارات العمل' },
  },
  {
    code: 'workflow.definition:manage',
    module: 'workflow',
    labels: {
      fr: 'Concevoir et publier les workflows',
      en: 'Design and publish workflows',
      ar: 'تصميم مسارات العمل ونشرها',
    },
  },
  {
    code: 'workflow.instance:read',
    module: 'workflow',
    labels: {
      fr: 'Consulter le suivi des workflows',
      en: 'View workflow tracking',
      ar: 'عرض تتبع مسارات العمل',
    },
  },
] as const satisfies readonly PermissionDefinition[];

export type PermissionCode = (typeof PERMISSIONS)[number]['code'];
export const PERMISSION_CODES = PERMISSIONS.map((p) => p.code) as PermissionCode[];

const SCOPED = new Set<string>(
  (PERMISSIONS as readonly PermissionDefinition[]).filter((p) => p.scoped).map((p) => p.code),
);
/** La permission est-elle filtrée par périmètre (sinon : TENANT exigé) ? */
export function isScopedPermission(code: string): boolean {
  return SCOPED.has(code);
}

export function isPermissionCode(value: string): value is PermissionCode {
  return (PERMISSION_CODES as string[]).includes(value);
}

/**
 * Permissions des rôles SYSTÈME (non modifiables ; dupliquer pour personnaliser).
 * Matrice : docs/05-roles-permissions.md §3. Les rôles métier recevront leurs
 * permissions avec les modules correspondants.
 */
const ORG_READ: PermissionCode[] = ['organization.company:read', 'organization.structure:read'];
const EMPLOYEE_READ: PermissionCode[] = ['employee.record:read'];
/** Lecture des trois niveaux de sensibilité (C1, C2, C3) */
const EMPLOYEE_READ_ALL: PermissionCode[] = [
  'employee.record:read',
  'employee.record:read_sensitive',
  'employee.record:read_restricted',
];
/** Gestion RH des congés (dans le périmètre attribué) */
const LEAVE_HR: PermissionCode[] = [
  'leave.request:read',
  'leave.request:create',
  'leave.request:manage',
];

/**
 * L'administrateur client détient TOUTES les permissions : condition de la délégation
 * (on ne délègue que ce que l'on détient, ADR-040). Ses lectures C3 sont journalisées.
 */
export const SYSTEM_ROLE_PERMISSIONS: Record<string, PermissionCode[]> = {
  TENANT_ADMIN: [...PERMISSION_CODES],
  HR_DIRECTOR: [
    'iam.user:read',
    'iam.role:read',
    'iam.assignment:read',
    'audit.log:read',
    'workflow.definition:read',
    'workflow.instance:read',
    ...ORG_READ,
    ...EMPLOYEE_READ_ALL,
    'employee.record:manage',
    'employee.movement:request',
    'employee.settings:manage',
    'iam.delegation:manage',
    'employee.import:manage',
    ...LEAVE_HR,
    'leave.settings:manage',
  ],
  HR_OFFICER: [
    'iam.user:read',
    ...ORG_READ,
    ...EMPLOYEE_READ_ALL,
    'employee.record:manage',
    'employee.movement:request',
    'employee.import:manage',
    ...LEAVE_HR,
  ],
  PAYROLL_MANAGER: [...ORG_READ, ...EMPLOYEE_READ_ALL, 'leave.request:read'],
  PAYROLL_OFFICER: [...ORG_READ, ...EMPLOYEE_READ, 'leave.request:read'],
  TRAINING_MANAGER: [...ORG_READ, ...EMPLOYEE_READ],
  RECRUITER: [...ORG_READ],
  // Manager et collaborateur : à attribuer avec les périmètres « équipe » / « soi-même »
  MANAGER: [...ORG_READ, ...EMPLOYEE_READ, 'employee.movement:request', 'leave.request:read'],
  EMPLOYEE: [...EMPLOYEE_READ_ALL, 'leave.request:read', 'leave.request:create'],
  AUDITOR: [
    'leave.request:read',
    ...EMPLOYEE_READ_ALL,
    'iam.user:read',
    'iam.role:read',
    'iam.assignment:read',
    'iam.security-policy:read',
    'audit.log:read',
    'workflow.definition:read',
    'workflow.instance:read',
    ...ORG_READ,
  ],
};

/**
 * Rôles SYSTÈME créés dans chaque tenant au provisioning (docs/05-roles-permissions.md §2).
 * Non modifiables ; l'administrateur client les duplique pour créer des rôles personnalisés.
 */
export const TENANT_ADMIN_ROLE = 'TENANT_ADMIN';

export const SYSTEM_ROLES: {
  code: string;
  privileged: boolean;
  labels: { fr: string; en: string; ar: string };
}[] = [
  {
    code: TENANT_ADMIN_ROLE,
    privileged: true,
    labels: { fr: 'Administrateur client', en: 'Client administrator', ar: 'مسؤول الحساب' },
  },
  {
    code: 'HR_DIRECTOR',
    privileged: true,
    labels: { fr: 'Direction RH', en: 'HR director', ar: 'مدير الموارد البشرية' },
  },
  {
    code: 'HR_OFFICER',
    privileged: true,
    labels: { fr: 'Gestionnaire RH', en: 'HR officer', ar: 'مسير الموارد البشرية' },
  },
  {
    code: 'PAYROLL_MANAGER',
    privileged: true,
    labels: { fr: 'Responsable paie', en: 'Payroll manager', ar: 'مسؤول الأجور' },
  },
  {
    code: 'PAYROLL_OFFICER',
    privileged: true,
    labels: { fr: 'Gestionnaire paie', en: 'Payroll officer', ar: 'مسير الأجور' },
  },
  {
    code: 'TRAINING_MANAGER',
    privileged: false,
    labels: { fr: 'Responsable formation', en: 'Training manager', ar: 'مسؤول التكوين' },
  },
  {
    code: 'RECRUITER',
    privileged: false,
    labels: { fr: 'Recruteur', en: 'Recruiter', ar: 'مسؤول التوظيف' },
  },
  {
    code: 'MANAGER',
    privileged: false,
    labels: { fr: 'Manager', en: 'Manager', ar: 'مدير مباشر' },
  },
  {
    code: 'EMPLOYEE',
    privileged: false,
    labels: { fr: 'Collaborateur', en: 'Employee', ar: 'موظف' },
  },
  { code: 'AUDITOR', privileged: true, labels: { fr: 'Auditeur', en: 'Auditor', ar: 'مدقق' } },
];
