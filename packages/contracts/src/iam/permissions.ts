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
      fr: 'Réinitialiser le mot de passe (lien ou mot de passe provisoire)',
      en: 'Reset the password (link or temporary password)',
      ar: 'إعادة تعيين كلمة المرور (رابط أو كلمة مرور مؤقتة)',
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
  // Attestations et documents RH (ADR-076) : le collaborateur obtient ou demande les siennes
  // sans permission
  {
    code: 'employee.attestation:manage',
    module: 'employee',
    labels: {
      fr: 'Paramétrer les modèles d’attestations et documents RH',
      en: 'Configure certificate and HR document templates',
      ar: 'إعداد نماذج الشهادات والوثائق الإدارية',
    },
  },
  {
    code: 'employee.attestation:issue',
    module: 'employee',
    labels: {
      fr: 'Délivrer les attestations et traiter les demandes',
      en: 'Issue certificates and handle requests',
      ar: 'تسليم الشهادات ومعالجة الطلبات',
    },
    scoped: true,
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
  // ---- Paie (module sous licence « payroll », ADR-062) -------------------------------
  // Les règles de paie sont celles d'un PAYS : périmètre tenant, pays, ou société /
  // établissement / unité (le pays de leur société) — vérifié par le service de paie.
  {
    code: 'payroll.rules:read',
    module: 'payroll',
    labels: {
      fr: 'Consulter les règles de paie (rubriques, constantes, barèmes)',
      en: 'View payroll rules (components, constants, scales)',
      ar: 'عرض قواعد الأجور (البنود، الثوابت، الجداول)',
    },
    scoped: true,
  },
  {
    code: 'payroll.rules:manage',
    module: 'payroll',
    labels: {
      fr: 'Installer, modifier et publier les règles de paie',
      en: 'Install, edit and publish payroll rules',
      ar: 'تثبيت قواعد الأجور وتعديلها ونشرها',
    },
    scoped: true,
  },
  {
    // Séparation des tâches : le validateur n'a ni publié ni modifié la version
    code: 'payroll.rules:validate',
    module: 'payroll',
    labels: {
      fr: 'Valider les règles de paie (expert paie)',
      en: 'Validate payroll rules (payroll expert)',
      ar: 'المصادقة على قواعد الأجور (خبير الأجور)',
    },
    scoped: true,
  },
  {
    code: 'payroll.simulation:run',
    module: 'payroll',
    labels: {
      fr: 'Simuler un bulletin de paie',
      en: 'Simulate a payslip',
      ar: 'محاكاة ورقة الأجر',
    },
    sensitivity: 'C3',
    scoped: true,
  },
  {
    // Périmètre : tenant, pays ou société (une période de paie est celle d'une société)
    code: 'payroll.period:manage',
    module: 'payroll',
    labels: {
      fr: 'Préparer la paie : périodes, variables du mois, calculs',
      en: 'Prepare payroll: periods, monthly variables, calculations',
      ar: 'إعداد الأجور: الفترات، المتغيرات الشهرية، الاحتساب',
    },
    sensitivity: 'C3',
    scoped: true,
  },
  {
    // Séparation des tâches : la clôture est faite par une autre personne que le calcul
    code: 'payroll.period:close',
    module: 'payroll',
    labels: {
      fr: 'Valider et clôturer une période de paie',
      en: 'Approve and close a payroll period',
      ar: 'المصادقة على فترة الأجور وإقفالها',
    },
    scoped: true,
  },
  {
    // Périmètre « soi-même » : ses propres bulletins (après clôture) ; sinon ceux du périmètre
    code: 'payroll.payslip:read',
    module: 'payroll',
    labels: {
      fr: 'Consulter et télécharger les bulletins de paie',
      en: 'View and download payslips',
      ar: 'الاطلاع على أوراق الأجر وتحميلها',
    },
    sensitivity: 'C3',
    scoped: true,
  },
  {
    // Coordonnées bancaires (ADR-065) : demande de changement, jamais utilisée avant validation
    code: 'payroll.bank:manage',
    module: 'payroll',
    labels: {
      fr: 'Saisir les coordonnées bancaires des collaborateurs',
      en: 'Enter employee bank details',
      ar: 'إدخال البيانات البنكية للمتعاونين',
    },
    sensitivity: 'C3',
    scoped: true,
  },
  {
    code: 'payroll.bank:validate',
    module: 'payroll',
    labels: {
      fr: 'Valider les changements de coordonnées bancaires',
      en: 'Approve bank detail changes',
      ar: 'المصادقة على تغييرات البيانات البنكية',
    },
    sensitivity: 'C3',
    scoped: true,
  },
  {
    // Modèles d'export : par pays (comme les règles de paie)
    code: 'payroll.export:manage',
    module: 'payroll',
    labels: {
      fr: "Paramétrer les modèles d'export de paie",
      en: 'Configure payroll export templates',
      ar: 'إعداد نماذج تصدير الأجور',
    },
    scoped: true,
  },
  {
    // Fichiers de virement, écritures comptables, déclarations : périodes clôturées seulement
    code: 'payroll.export:run',
    module: 'payroll',
    labels: {
      fr: 'Produire les fichiers de paie (virements, comptabilité, déclarations)',
      en: 'Produce payroll files (transfers, accounting, declarations)',
      ar: 'إنتاج ملفات الأجور (التحويلات، المحاسبة، التصريحات)',
    },
    sensitivity: 'C3',
    scoped: true,
  },
  {
    code: 'payroll.profile:manage',
    module: 'payroll',
    labels: {
      fr: 'Gérer les éléments de paie du dossier (salaire, personnes à charge)',
      en: 'Manage record pay data (salary, dependents)',
      ar: 'تدبير عناصر الأجر في الملف (الأجر، الأشخاص المتكفل بهم)',
    },
    sensitivity: 'C3',
    scoped: true,
  },
  {
    // Déclarations sociales et fiscales (ADR-076) : périmètre tenant, pays ou société
    code: 'payroll.declaration:manage',
    module: 'payroll',
    labels: {
      fr: 'Préparer, déposer et suivre les déclarations sociales et fiscales',
      en: 'Prepare, file and track social and tax declarations',
      ar: 'إعداد وإيداع وتتبع التصريحات الاجتماعية والضريبية',
    },
    sensitivity: 'C3',
    scoped: true,
  },
  // ---- Identité visuelle (ADR-061) --------------------------------------------------
  {
    code: 'tenant.branding:manage',
    module: 'core',
    labels: {
      fr: 'Modifier l’identité visuelle (logo, couleur principale)',
      en: 'Change the visual identity (logo, main color)',
      ar: 'تعديل الهوية البصرية (الشعار، اللون الرئيسي)',
    },
  },
  // ---- Notifications (ADR-066) -------------------------------------------------------
  {
    code: 'notification.settings:manage',
    module: 'core',
    labels: {
      fr: 'Paramétrer les notifications (textes, relances, journal des envois)',
      en: 'Configure notifications (texts, reminders, delivery log)',
      ar: 'إعداد الإشعارات (النصوص، التذكيرات، سجل الإرسال)',
    },
  },
  // ---- Formation et compétences (ADR-067) ------------------------------------------
  // Référentiels et catalogue : portée « tout le client », accordés quel que soit le périmètre
  // de l'attribution (un responsable formation d'une société gère le catalogue commun) ;
  // sessions, demandes, plans et compétences des collaborateurs : filtrés par périmètre.
  {
    code: 'training.catalog:read',
    module: 'training',
    labels: {
      fr: 'Consulter le catalogue de formations',
      en: 'View the training catalog',
      ar: 'الاطلاع على دليل التكوين',
    },
    scoped: true,
  },
  {
    code: 'training.catalog:manage',
    module: 'training',
    labels: {
      fr: 'Gérer le catalogue, les organismes, motifs et questionnaires de formation',
      en: 'Manage the training catalog, providers, reasons and questionnaires',
      ar: 'إدارة دليل التكوين والهيئات والأسباب والاستبيانات',
    },
    scoped: true,
  },
  {
    // Imports du catalogue et de l'historique (ADR-079) : chaque ligne avec les droits de l'auteur
    code: 'training.import:manage',
    module: 'training',
    labels: {
      fr: 'Importer en masse (catalogue, compétences, historique des formations)',
      en: 'Bulk import (catalog, skills, training history)',
      ar: 'الاستيراد الجماعي (الدليل، الكفاءات، سجل التكوين)',
    },
  },
  {
    code: 'training.session:manage',
    module: 'training',
    labels: {
      fr: 'Gérer les sessions de formation (inscriptions, présences, attestations)',
      en: 'Manage training sessions (enrollments, attendance, certificates)',
      ar: 'إدارة دورات التكوين (التسجيل، الحضور، الشهادات)',
    },
    scoped: true,
  },
  {
    code: 'training.request:create',
    module: 'training',
    labels: {
      fr: 'Demander une formation',
      en: 'Request a training',
      ar: 'طلب تكوين',
    },
    scoped: true,
  },
  {
    code: 'training.request:read',
    module: 'training',
    labels: {
      fr: 'Consulter les demandes de formation',
      en: 'View training requests',
      ar: 'الاطلاع على طلبات التكوين',
    },
    scoped: true,
  },
  {
    code: 'training.request:manage',
    module: 'training',
    labels: {
      fr: 'Traiter les demandes de formation (saisie directe, annulation)',
      en: 'Handle training requests (direct entry, cancellation)',
      ar: 'معالجة طلبات التكوين (إدخال مباشر، إلغاء)',
    },
    scoped: true,
  },
  {
    code: 'training.plan:manage',
    module: 'training',
    labels: {
      fr: 'Gérer le plan de formation et son budget',
      en: 'Manage the training plan and budget',
      ar: 'إدارة مخطط التكوين وميزانيته',
    },
    sensitivity: 'C2',
    scoped: true,
  },
  {
    code: 'skill.referential:manage',
    module: 'skill',
    labels: {
      fr: 'Gérer le référentiel de compétences',
      en: 'Manage the skills framework',
      ar: 'إدارة مرجع الكفاءات',
    },
    scoped: true,
  },
  {
    code: 'skill.employee:assess',
    module: 'skill',
    labels: {
      fr: 'Évaluer les compétences des collaborateurs (soi-même : auto-déclaration)',
      en: 'Assess employee skills (self: self-assessment)',
      ar: 'تقييم كفاءات الموظفين (الذات: تصريح ذاتي)',
    },
    scoped: true,
  },
  // ---- Entretiens et performance (ADR-068) ------------------------------------------
  // Le manager conduit les entretiens dont il est l'évaluateur (aucune permission requise) ;
  // grilles et campagnes : tout le client ; lecture et suivi RH : filtrés par périmètre.
  {
    code: 'performance.campaign:manage',
    module: 'performance',
    labels: {
      fr: 'Gérer les campagnes et les grilles d’évaluation',
      en: 'Manage evaluation campaigns and forms',
      ar: 'إدارة حملات ونماذج التقييم',
    },
    sensitivity: 'C2',
  },
  {
    code: 'performance.review:read',
    module: 'performance',
    labels: {
      fr: 'Consulter les évaluations',
      en: 'View evaluations',
      ar: 'الاطلاع على التقييمات',
    },
    sensitivity: 'C2',
    scoped: true,
  },
  {
    code: 'performance.review:manage',
    module: 'performance',
    labels: {
      fr: 'Suivre les évaluations (revue RH, évaluateur, objectifs, plan de développement)',
      en: 'Follow up evaluations (HR review, evaluator, objectives, development plan)',
      ar: 'متابعة التقييمات (مراجعة الموارد البشرية، المقيِّم، الأهداف، خطة التطوير)',
    },
    sensitivity: 'C2',
    scoped: true,
  },
  // ---- Carrière et talents (ADR-070) -------------------------------------------------
  // Le manager propose le positionnement des collaborateurs dont il est le proposeur désigné
  // (aucune permission requise) ; sessions, postes clés et viviers : tout le client ;
  // lecture des données talents et feedback 360° : filtrés par périmètre.
  {
    code: 'talent.review:manage',
    module: 'talent',
    labels: {
      fr: 'Piloter les revues des talents (sessions, critères, calibrage)',
      en: 'Run talent reviews (sessions, criteria, calibration)',
      ar: 'إدارة مراجعات المواهب (الجلسات، المعايير، المعايرة)',
    },
    sensitivity: 'C2',
  },
  {
    code: 'talent.succession:manage',
    module: 'talent',
    labels: {
      fr: 'Gérer les postes clés, les plans de succession et les viviers',
      en: 'Manage key positions, succession plans and talent pools',
      ar: 'إدارة المناصب الرئيسية وخطط التعاقب ومجمعات المواهب',
    },
    sensitivity: 'C2',
  },
  {
    code: 'talent.profile:read',
    module: 'talent',
    labels: {
      fr: 'Consulter la vue 360° et les données talents (matrice, risque de départ)',
      en: 'View the 360° profile and talent data (9-box, flight risk)',
      ar: 'الاطلاع على العرض الشامل وبيانات المواهب (المصفوفة، خطر المغادرة)',
    },
    sensitivity: 'C2',
    scoped: true,
  },
  {
    code: 'talent.feedback:manage',
    module: 'talent',
    labels: {
      fr: 'Lancer des feedbacks 360° et en consulter les résultats',
      en: 'Launch 360° feedback and view the results',
      ar: 'إطلاق تقييمات 360° والاطلاع على نتائجها',
    },
    sensitivity: 'C2',
    scoped: true,
  },
  // ---- Temps et présences (ADR-071) -------------------------------------------------
  // Le collaborateur pointe, consulte sa présence et remplit sa feuille de temps sans
  // permission ; horaires et connecteurs : tout le client ; planning et présences : périmètre.
  {
    code: 'time.settings:manage',
    module: 'time',
    labels: {
      fr: 'Paramétrer les horaires, postes types et le pointage',
      en: 'Configure schedules, shift types and clocking',
      ar: 'إعداد الجداول الزمنية وأنواع المناوبات والتسجيل',
    },
  },
  {
    code: 'time.connector:manage',
    module: 'time',
    labels: {
      fr: 'Gérer les connecteurs de pointeuses et les badges',
      en: 'Manage time clock connectors and badges',
      ar: 'إدارة موصلات أجهزة التسجيل والشارات',
    },
  },
  {
    code: 'time.planning:manage',
    module: 'time',
    labels: {
      fr: 'Établir le planning et attribuer les horaires',
      en: 'Plan shifts and assign schedules',
      ar: 'إعداد التخطيط وإسناد الجداول الزمنية',
    },
    scoped: true,
  },
  {
    code: 'time.attendance:read',
    module: 'time',
    labels: {
      fr: 'Consulter les présences et les anomalies',
      en: 'View attendance and anomalies',
      ar: 'الاطلاع على الحضور والحالات الشاذة',
    },
    scoped: true,
  },
  {
    code: 'time.attendance:manage',
    module: 'time',
    labels: {
      fr: 'Corriger les pointages, traiter les anomalies, valider les feuilles de temps',
      en: 'Correct punches, handle anomalies, approve timesheets',
      ar: 'تصحيح التسجيلات ومعالجة الحالات الشاذة واعتماد أوراق الوقت',
    },
    scoped: true,
  },
  // Heures supplémentaires (ADR-074) : le collaborateur consulte les siennes et demande une
  // autorisation sans permission ; validation et compteurs sur le périmètre.
  {
    code: 'time.overtime:read',
    module: 'time',
    labels: {
      fr: 'Consulter les heures supplémentaires et les compteurs',
      en: 'View overtime and counters',
      ar: 'الاطلاع على الساعات الإضافية والعدادات',
    },
    scoped: true,
  },
  {
    code: 'time.overtime:manage',
    module: 'time',
    labels: {
      fr: 'Autoriser et valider les heures supplémentaires, choisir paiement ou repos',
      en: 'Authorise and approve overtime, choose pay or time off',
      ar: 'الترخيص بالساعات الإضافية واعتمادها واختيار الأداء أو الراحة',
    },
    scoped: true,
  },
  // ---- Recrutement (ADR-072) --------------------------------------------------------
  // Le demandeur suit ses demandes et les candidatures de ses offres ; un intervenant évalue
  // les entretiens auxquels il participe (aucune permission requise).
  {
    code: 'recruitment.requisition:create',
    module: 'recruitment',
    labels: {
      fr: 'Demander l’ouverture d’un poste',
      en: 'Request a job opening',
      ar: 'طلب فتح منصب',
    },
    // Accordée aussi par un périmètre « équipe » (le manager demande pour son équipe)
    scoped: true,
  },
  {
    code: 'recruitment.requisition:read',
    module: 'recruitment',
    labels: {
      fr: 'Consulter toutes les demandes d’ouverture de poste',
      en: 'View all job requisitions',
      ar: 'الاطلاع على كل طلبات فتح المناصب',
    },
  },
  {
    code: 'recruitment.process:manage',
    module: 'recruitment',
    labels: {
      fr: 'Recruter : offres, candidats, entretiens, propositions, embauche',
      en: 'Recruit: openings, candidates, interviews, offers, hiring',
      ar: 'التوظيف: العروض، المرشحون، المقابلات، المقترحات، التعيين',
    },
    sensitivity: 'C2',
  },
  {
    code: 'recruitment.settings:manage',
    module: 'recruitment',
    labels: {
      fr: 'Paramétrer le recrutement (étapes, grille, conservation, page carrière)',
      en: 'Configure recruitment (stages, scorecard, retention, careers page)',
      ar: 'إعداد التوظيف (المراحل، الشبكة، الحفظ، صفحة الوظائف)',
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
  // ---- Tableau de bord RH (ADR-077) ------------------------------------------------
  // Ouvre le tableau de bord ; chaque indicateur exige EN PLUS la permission de son module,
  // sur le périmètre de celle-ci (filtrée par périmètre : un manager y accède pour son équipe)
  {
    code: 'analytics.dashboard:read',
    module: 'core',
    labels: {
      fr: 'Consulter le tableau de bord RH (indicateurs des modules accessibles)',
      en: 'View the HR dashboard (indicators of accessible modules)',
      ar: 'الاطلاع على لوحة قيادة الموارد البشرية (مؤشرات الوحدات المتاحة)',
    },
    sensitivity: 'C1',
    scoped: true,
  },
  {
    code: 'analytics.target:manage',
    module: 'core',
    labels: {
      fr: 'Définir les objectifs, seuils et alertes du tableau de bord',
      en: 'Set dashboard targets, thresholds and alerts',
      ar: 'تحديد أهداف لوحة القيادة وعتباتها وإنذاراتها',
    },
  },
  // ---- Rapports personnalisés (ADR-078) ------------------------------------------
  // Les données d'un rapport sont toujours celles de la personne qui l'ouvre (permission de
  // la source et périmètre) : ces permissions ne donnent accès à aucune donnée par elles-mêmes
  {
    code: 'report.shared:read',
    module: 'core',
    labels: {
      fr: 'Consulter les rapports partagés avec soi',
      en: 'View reports shared with you',
      ar: 'الاطلاع على التقارير المشتركة معك',
    },
    sensitivity: 'C1',
    scoped: true,
  },
  {
    code: 'report.definition:manage',
    module: 'core',
    labels: {
      fr: 'Concevoir, partager et programmer des rapports',
      en: 'Design, share and schedule reports',
      ar: 'تصميم التقارير ومشاركتها وبرمجتها',
    },
    sensitivity: 'C1',
    scoped: true,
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
    'employee.attestation:manage',
    'employee.attestation:issue',
    'iam.delegation:manage',
    'employee.import:manage',
    ...LEAVE_HR,
    'leave.settings:manage',
    'payroll.rules:read',
    'training.catalog:read',
    'training.request:create',
    'training.request:read',
    'skill.employee:assess',
    'performance.campaign:manage',
    'performance.review:read',
    'performance.review:manage',
    'talent.review:manage',
    'talent.succession:manage',
    'talent.profile:read',
    'talent.feedback:manage',
    'time.settings:manage',
    'time.connector:manage',
    'time.planning:manage',
    'time.attendance:read',
    'time.attendance:manage',
    'time.overtime:read',
    'time.overtime:manage',
    'recruitment.requisition:create',
    'recruitment.requisition:read',
    'recruitment.process:manage',
    'recruitment.settings:manage',
    'analytics.dashboard:read',
    'analytics.target:manage',
    'report.shared:read',
    'report.definition:manage',
  ],
  HR_OFFICER: [
    'iam.user:read',
    ...ORG_READ,
    ...EMPLOYEE_READ_ALL,
    'employee.record:manage',
    'employee.movement:request',
    'employee.import:manage',
    'employee.attestation:issue',
    ...LEAVE_HR,
    'training.catalog:read',
    'training.request:create',
    'training.request:read',
    'skill.employee:assess',
    'performance.review:read',
    'performance.review:manage',
    'talent.profile:read',
    'talent.feedback:manage',
    'time.planning:manage',
    'time.attendance:read',
    'time.attendance:manage',
    'time.overtime:read',
    'time.overtime:manage',
    'recruitment.requisition:create',
    'recruitment.requisition:read',
    'recruitment.process:manage',
    'analytics.dashboard:read',
    'report.shared:read',
    'report.definition:manage',
  ],
  PAYROLL_MANAGER: [
    ...ORG_READ,
    ...EMPLOYEE_READ_ALL,
    'leave.request:read',
    'payroll.rules:read',
    'payroll.rules:manage',
    'payroll.rules:validate',
    'payroll.simulation:run',
    'payroll.profile:manage',
    'payroll.period:manage',
    'payroll.period:close',
    'payroll.payslip:read',
    'payroll.bank:manage',
    'payroll.bank:validate',
    'payroll.export:manage',
    'payroll.export:run',
    'payroll.declaration:manage',
    'time.overtime:read',
    'analytics.dashboard:read',
    'report.shared:read',
    'report.definition:manage',
  ],
  // Le gestionnaire de paie traite les montants (docs/05 §3.4 « R $ ») : lecture C3 incluse
  PAYROLL_OFFICER: [
    ...ORG_READ,
    ...EMPLOYEE_READ_ALL,
    'leave.request:read',
    'payroll.rules:read',
    'payroll.simulation:run',
    'payroll.profile:manage',
    'payroll.period:manage',
    'payroll.payslip:read',
    'payroll.bank:manage',
    'payroll.declaration:manage',
    'time.overtime:read',
    'analytics.dashboard:read',
    'report.shared:read',
    'report.definition:manage',
  ],
  TRAINING_MANAGER: [
    ...ORG_READ,
    ...EMPLOYEE_READ,
    'training.catalog:read',
    'training.catalog:manage',
    'training.import:manage',
    'training.session:manage',
    'training.request:create',
    'training.request:read',
    'training.request:manage',
    'training.plan:manage',
    'skill.referential:manage',
    'skill.employee:assess',
    'analytics.dashboard:read',
    'report.shared:read',
    'report.definition:manage',
  ],
  RECRUITER: [
    ...ORG_READ,
    'recruitment.requisition:create',
    'recruitment.requisition:read',
    'recruitment.process:manage',
    'analytics.dashboard:read',
    'report.shared:read',
    'report.definition:manage',
  ],
  // Manager et collaborateur : à attribuer avec les périmètres « équipe » / « soi-même »
  MANAGER: [
    ...ORG_READ,
    ...EMPLOYEE_READ,
    'employee.movement:request',
    'leave.request:read',
    'training.catalog:read',
    'training.request:create',
    'training.request:read',
    'skill.employee:assess',
    'performance.review:read',
    'talent.profile:read',
    'talent.feedback:manage',
    'time.planning:manage',
    'time.attendance:read',
    'time.attendance:manage',
    'time.overtime:read',
    'time.overtime:manage',
    'recruitment.requisition:create',
    'analytics.dashboard:read',
    'report.shared:read',
  ],
  // Ses propres bulletins (périmètre « soi-même » de l'attribution automatique)
  EMPLOYEE: [
    ...EMPLOYEE_READ_ALL,
    'leave.request:read',
    'leave.request:create',
    'payroll.payslip:read',
    'training.catalog:read',
    'training.request:create',
    'training.request:read',
    'skill.employee:assess',
  ],
  AUDITOR: [
    'leave.request:read',
    'performance.review:read',
    'talent.profile:read',
    'time.attendance:read',
    'recruitment.requisition:read',
    'training.catalog:read',
    'training.request:read',
    'payroll.rules:read',
    ...EMPLOYEE_READ_ALL,
    'iam.user:read',
    'iam.role:read',
    'iam.assignment:read',
    'iam.security-policy:read',
    'audit.log:read',
    'workflow.definition:read',
    'workflow.instance:read',
    ...ORG_READ,
    'analytics.dashboard:read',
    'report.shared:read',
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
