import type { Locale } from '../i18n.js';

type Texts = Record<Locale, { title: string; body: string }>;

/**
 * Textes STANDARD des notifications (ADR-066), personnalisables par chaque client.
 * Le bouton vers l'application (ou le lien d'activation) est ajouté par la mise en page de
 * l'e-mail : il n'apparaît pas dans ces textes.
 */
export const NOTIFICATION_DEFAULTS: Record<string, Texts> = {
  'workflow.task_assigned': {
    fr: {
      title: '{{requestType}} à valider : {{summary}}',
      body: 'Bonjour {{recipientName}},\n\nUne demande attend votre décision.\n\nDemande : {{requestType}}\nObjet : {{summary}}\nDemandeur : {{initiatorName}}\nÉtape : {{stepName}}{{#dueDate}}\nÉchéance : {{dueDate}}{{/dueDate}}',
    },
    en: {
      title: '{{requestType}} to approve: {{summary}}',
      body: 'Hello {{recipientName}},\n\nA request is waiting for your decision.\n\nRequest: {{requestType}}\nSubject: {{summary}}\nRequested by: {{initiatorName}}\nStep: {{stepName}}{{#dueDate}}\nDue: {{dueDate}}{{/dueDate}}',
    },
    ar: {
      title: '{{requestType}} في انتظار المصادقة: {{summary}}',
      body: 'مرحبًا {{recipientName}}،\n\nهناك طلب في انتظار قرارك.\n\nالطلب: {{requestType}}\nالموضوع: {{summary}}\nمقدم الطلب: {{initiatorName}}\nالمرحلة: {{stepName}}{{#dueDate}}\nالأجل: {{dueDate}}{{/dueDate}}',
    },
  },
  'workflow.task_reminder': {
    fr: {
      title: 'Relance : {{requestType}} en attente depuis {{pendingDays}} jours',
      body: 'Bonjour {{recipientName}},\n\nCette demande attend toujours votre décision (relance n° {{reminderNumber}}).\n\nDemande : {{requestType}}\nObjet : {{summary}}\nDemandeur : {{initiatorName}}\nÉtape : {{stepName}}{{#dueDate}}\nÉchéance : {{dueDate}}{{/dueDate}}',
    },
    en: {
      title: 'Reminder: {{requestType}} pending for {{pendingDays}} days',
      body: 'Hello {{recipientName}},\n\nThis request is still waiting for your decision (reminder {{reminderNumber}}).\n\nRequest: {{requestType}}\nSubject: {{summary}}\nRequested by: {{initiatorName}}\nStep: {{stepName}}{{#dueDate}}\nDue: {{dueDate}}{{/dueDate}}',
    },
    ar: {
      title: 'تذكير: {{requestType}} في الانتظار منذ {{pendingDays}} أيام',
      body: 'مرحبًا {{recipientName}}،\n\nهذا الطلب لا يزال في انتظار قرارك (التذكير رقم {{reminderNumber}}).\n\nالطلب: {{requestType}}\nالموضوع: {{summary}}\nمقدم الطلب: {{initiatorName}}\nالمرحلة: {{stepName}}{{#dueDate}}\nالأجل: {{dueDate}}{{/dueDate}}',
    },
  },
  'workflow.request_approved': {
    fr: {
      title: '{{requestType}} approuvée : {{summary}}',
      body: 'Bonjour {{recipientName}},\n\nLa demande « {{summary}} » a été approuvée.{{#comment}}\n\nCommentaire : {{comment}}{{/comment}}',
    },
    en: {
      title: '{{requestType}} approved: {{summary}}',
      body: 'Hello {{recipientName}},\n\nThe request "{{summary}}" has been approved.{{#comment}}\n\nComment: {{comment}}{{/comment}}',
    },
    ar: {
      title: 'تمت الموافقة على {{requestType}}: {{summary}}',
      body: 'مرحبًا {{recipientName}}،\n\nتمت الموافقة على الطلب «{{summary}}».{{#comment}}\n\nتعليق: {{comment}}{{/comment}}',
    },
  },
  'workflow.request_rejected': {
    fr: {
      title: '{{requestType}} refusée : {{summary}}',
      body: 'Bonjour {{recipientName}},\n\nLa demande « {{summary}} » a été refusée.{{#comment}}\n\nCommentaire : {{comment}}{{/comment}}',
    },
    en: {
      title: '{{requestType}} rejected: {{summary}}',
      body: 'Hello {{recipientName}},\n\nThe request "{{summary}}" has been rejected.{{#comment}}\n\nComment: {{comment}}{{/comment}}',
    },
    ar: {
      title: 'تم رفض {{requestType}}: {{summary}}',
      body: 'مرحبًا {{recipientName}}،\n\nتم رفض الطلب «{{summary}}».{{#comment}}\n\nتعليق: {{comment}}{{/comment}}',
    },
  },
  'workflow.request_failed': {
    fr: {
      title: '{{requestType}} non aboutie : {{summary}}',
      body: "Bonjour {{recipientName}},\n\nLa demande « {{summary}} » n'a pas pu aboutir : la situation a changé pendant sa validation. Consultez-la dans l'application.",
    },
    en: {
      title: '{{requestType}} could not be completed: {{summary}}',
      body: 'Hello {{recipientName}},\n\nThe request "{{summary}}" could not be completed: the situation changed while it was being approved. Check it in the application.',
    },
    ar: {
      title: 'تعذر إتمام {{requestType}}: {{summary}}',
      body: 'مرحبًا {{recipientName}}،\n\nتعذر إتمام الطلب «{{summary}}»: تغير الوضع أثناء المصادقة عليه. اطلع عليه في التطبيق.',
    },
  },
  'leave.recorded': {
    fr: {
      title: 'Absence enregistrée : {{leaveType}} du {{startDate}} au {{endDate}}',
      body: 'Bonjour {{recipientName}},\n\n{{actorName}} a enregistré une absence pour vous.\n\nType : {{leaveType}}\nDu {{startDate}} au {{endDate}} ({{days}} jours)',
    },
    en: {
      title: 'Absence recorded: {{leaveType}} from {{startDate}} to {{endDate}}',
      body: 'Hello {{recipientName}},\n\n{{actorName}} recorded an absence for you.\n\nType: {{leaveType}}\nFrom {{startDate}} to {{endDate}} ({{days}} days)',
    },
    ar: {
      title: 'تم تسجيل غياب: {{leaveType}} من {{startDate}} إلى {{endDate}}',
      body: 'مرحبًا {{recipientName}}،\n\nسجل {{actorName}} غيابًا باسمك.\n\nالنوع: {{leaveType}}\nمن {{startDate}} إلى {{endDate}} ({{days}} أيام)',
    },
  },
  'leave.cancelled': {
    fr: {
      title: 'Absence annulée : {{leaveType}} du {{startDate}} au {{endDate}}',
      body: 'Bonjour {{recipientName}},\n\n{{actorName}} a annulé votre absence ; les jours sont restitués à votre solde.\n\nType : {{leaveType}}\nDu {{startDate}} au {{endDate}} ({{days}} jours){{#comment}}\n\nCommentaire : {{comment}}{{/comment}}',
    },
    en: {
      title: 'Absence cancelled: {{leaveType}} from {{startDate}} to {{endDate}}',
      body: 'Hello {{recipientName}},\n\n{{actorName}} cancelled your absence; the days are returned to your balance.\n\nType: {{leaveType}}\nFrom {{startDate}} to {{endDate}} ({{days}} days){{#comment}}\n\nComment: {{comment}}{{/comment}}',
    },
    ar: {
      title: 'تم إلغاء غياب: {{leaveType}} من {{startDate}} إلى {{endDate}}',
      body: 'مرحبًا {{recipientName}}،\n\nألغى {{actorName}} غيابك؛ وأعيدت الأيام إلى رصيدك.\n\nالنوع: {{leaveType}}\nمن {{startDate}} إلى {{endDate}} ({{days}} أيام){{#comment}}\n\nتعليق: {{comment}}{{/comment}}',
    },
  },
  'delegation.received': {
    fr: {
      title: '{{delegatorName}} vous délègue ses validations',
      body: 'Bonjour {{recipientName}},\n\n{{delegatorName}} vous confie ses validations du {{startDate}} au {{endDate}}. Ses demandes en attente apparaîtront dans vos tâches pendant cette période.{{#reason}}\n\nMotif : {{reason}}{{/reason}}',
    },
    en: {
      title: '{{delegatorName}} delegates their approvals to you',
      body: 'Hello {{recipientName}},\n\n{{delegatorName}} entrusts you with their approvals from {{startDate}} to {{endDate}}. Their pending requests will appear in your tasks during this period.{{#reason}}\n\nReason: {{reason}}{{/reason}}',
    },
    ar: {
      title: 'فوض إليك {{delegatorName}} مصادقاته',
      body: 'مرحبًا {{recipientName}}،\n\nيفوض إليك {{delegatorName}} مصادقاته من {{startDate}} إلى {{endDate}}. ستظهر طلباته المعلقة في مهامك خلال هذه الفترة.{{#reason}}\n\nالسبب: {{reason}}{{/reason}}',
    },
  },
  'delegation.revoked': {
    fr: {
      title: 'Délégation de {{delegatorName}} retirée',
      body: 'Bonjour {{recipientName}},\n\nLa délégation que {{delegatorName}} vous avait confiée (du {{startDate}} au {{endDate}}) a été retirée.',
    },
    en: {
      title: 'Delegation from {{delegatorName}} withdrawn',
      body: 'Hello {{recipientName}},\n\nThe delegation {{delegatorName}} gave you (from {{startDate}} to {{endDate}}) has been withdrawn.',
    },
    ar: {
      title: 'تم سحب تفويض {{delegatorName}}',
      body: 'مرحبًا {{recipientName}}،\n\nتم سحب التفويض الذي منحك إياه {{delegatorName}} (من {{startDate}} إلى {{endDate}}).',
    },
  },
  'import.simulated': {
    fr: {
      title: 'Simulation terminée : {{fileName}}',
      body: "Bonjour {{recipientName}},\n\nLa simulation de l'import « {{fileName}} » ({{importType}}) est terminée : {{validRows}} lignes valides, {{errorRows}} en erreur, sur {{totalRows}}. Vous pouvez consulter le rapport et lancer l'import.",
    },
    en: {
      title: 'Simulation finished: {{fileName}}',
      body: 'Hello {{recipientName}},\n\nThe simulation of the import "{{fileName}}" ({{importType}}) is finished: {{validRows}} valid rows, {{errorRows}} with errors, out of {{totalRows}}. You can review the report and run the import.',
    },
    ar: {
      title: 'انتهت المحاكاة: {{fileName}}',
      body: 'مرحبًا {{recipientName}}،\n\nانتهت محاكاة الاستيراد «{{fileName}}» ({{importType}}): {{validRows}} سطرًا صالحًا و{{errorRows}} بها أخطاء، من أصل {{totalRows}}. يمكنك مراجعة التقرير وتشغيل الاستيراد.',
    },
  },
  'import.completed': {
    fr: {
      title: 'Import {{status}} : {{fileName}}',
      body: "Bonjour {{recipientName}},\n\nL'import « {{fileName}} » ({{importType}}) est {{status}} : {{appliedRows}} lignes appliquées, {{errorRows}} en erreur, sur {{totalRows}}.",
    },
    en: {
      title: 'Import {{status}}: {{fileName}}',
      body: 'Hello {{recipientName}},\n\nThe import "{{fileName}}" ({{importType}}) is {{status}}: {{appliedRows}} rows applied, {{errorRows}} with errors, out of {{totalRows}}.',
    },
    ar: {
      title: 'الاستيراد {{status}}: {{fileName}}',
      body: 'مرحبًا {{recipientName}}،\n\nالاستيراد «{{fileName}}» ({{importType}}) {{status}}: {{appliedRows}} سطرًا مطبقًا و{{errorRows}} بها أخطاء، من أصل {{totalRows}}.',
    },
  },
  'payroll.run_completed': {
    fr: {
      title: 'Calcul de paie {{status}} : {{companyName}}, {{period}}',
      body: 'Bonjour {{recipientName}},\n\nLe calcul de la paie de {{companyName}} pour {{period}} est {{status}} : {{employeeCount}} collaborateurs, {{errorCount}} en erreur. Vérifiez les résultats avant la clôture.',
    },
    en: {
      title: 'Payroll calculation {{status}}: {{companyName}}, {{period}}',
      body: 'Hello {{recipientName}},\n\nThe payroll calculation of {{companyName}} for {{period}} is {{status}}: {{employeeCount}} employees, {{errorCount}} with errors. Check the results before closing.',
    },
    ar: {
      title: 'حساب الأجور {{status}}: {{companyName}}، {{period}}',
      body: 'مرحبًا {{recipientName}}،\n\nحساب أجور {{companyName}} لفترة {{period}} {{status}}: {{employeeCount}} موظفًا، {{errorCount}} بها أخطاء. تحقق من النتائج قبل الإقفال.',
    },
  },
  'payroll.bank_change_pending': {
    fr: {
      title: 'Coordonnées bancaires à valider : {{employeeName}}',
      body: "Bonjour {{recipientName}},\n\n{{requestedByName}} a saisi de nouvelles coordonnées bancaires pour {{employeeName}}. Elles ne serviront aux virements qu'après votre validation : comparez-les au RIB fourni.",
    },
    en: {
      title: 'Bank details to approve: {{employeeName}}',
      body: 'Hello {{recipientName}},\n\n{{requestedByName}} entered new bank details for {{employeeName}}. They will only be used for transfers once you approve them: compare them with the bank statement provided.',
    },
    ar: {
      title: 'معلومات بنكية في انتظار المصادقة: {{employeeName}}',
      body: 'مرحبًا {{recipientName}}،\n\nأدخل {{requestedByName}} معلومات بنكية جديدة لـ {{employeeName}}. لن تستخدم في التحويلات إلا بعد مصادقتك: قارنها بشهادة الهوية البنكية المقدمة.',
    },
  },
  'payroll.bank_change_approved': {
    fr: {
      title: 'Coordonnées bancaires validées : {{employeeName}}',
      body: 'Bonjour {{recipientName}},\n\n{{decidedByName}} a validé les coordonnées bancaires que vous avez saisies pour {{employeeName}}. Elles servent désormais aux virements.',
    },
    en: {
      title: 'Bank details approved: {{employeeName}}',
      body: 'Hello {{recipientName}},\n\n{{decidedByName}} approved the bank details you entered for {{employeeName}}. They are now used for transfers.',
    },
    ar: {
      title: 'تمت المصادقة على المعلومات البنكية: {{employeeName}}',
      body: 'مرحبًا {{recipientName}}،\n\nصادق {{decidedByName}} على المعلومات البنكية التي أدخلتها لـ {{employeeName}}. أصبحت تستخدم الآن في التحويلات.',
    },
  },
  'payroll.bank_change_rejected': {
    fr: {
      title: 'Coordonnées bancaires refusées : {{employeeName}}',
      body: 'Bonjour {{recipientName}},\n\n{{decidedByName}} a refusé les coordonnées bancaires que vous avez saisies pour {{employeeName}}.{{#comment}}\n\nMotif : {{comment}}{{/comment}}',
    },
    en: {
      title: 'Bank details rejected: {{employeeName}}',
      body: 'Hello {{recipientName}},\n\n{{decidedByName}} rejected the bank details you entered for {{employeeName}}.{{#comment}}\n\nReason: {{comment}}{{/comment}}',
    },
    ar: {
      title: 'تم رفض المعلومات البنكية: {{employeeName}}',
      body: 'مرحبًا {{recipientName}}،\n\nرفض {{decidedByName}} المعلومات البنكية التي أدخلتها لـ {{employeeName}}.{{#comment}}\n\nالسبب: {{comment}}{{/comment}}',
    },
  },
  'payroll.payslip_available': {
    fr: {
      title: 'Votre bulletin de paie de {{period}} est disponible',
      body: 'Bonjour {{recipientName}},\n\nVotre bulletin de paie de {{period}} ({{companyName}}) est disponible dans votre espace.',
    },
    en: {
      title: 'Your {{period}} payslip is available',
      body: 'Hello {{recipientName}},\n\nYour {{period}} payslip ({{companyName}}) is available in your space.',
    },
    ar: {
      title: 'كشف أجرك لفترة {{period}} متاح',
      body: 'مرحبًا {{recipientName}}،\n\nكشف أجرك لفترة {{period}} ({{companyName}}) متاح في فضائك.',
    },
  },
  'training.enrolled': {
    fr: {
      title: 'Inscription : {{courseTitle}} du {{startDate}} au {{endDate}}',
      body: 'Bonjour {{recipientName}},\n\nVous êtes inscrit(e) à la formation « {{courseTitle}} ».\n\nDu {{startDate}} au {{endDate}} ({{hours}} heures){{#location}}\nLieu : {{location}}{{/location}}',
    },
    en: {
      title: 'Enrollment: {{courseTitle}} from {{startDate}} to {{endDate}}',
      body: 'Hello {{recipientName}},\n\nYou are enrolled in the training "{{courseTitle}}".\n\nFrom {{startDate}} to {{endDate}} ({{hours}} hours){{#location}}\nLocation: {{location}}{{/location}}',
    },
    ar: {
      title: 'تسجيل: {{courseTitle}} من {{startDate}} إلى {{endDate}}',
      body: 'مرحبًا {{recipientName}}،\n\nتم تسجيلك في التكوين «{{courseTitle}}».\n\nمن {{startDate}} إلى {{endDate}} ({{hours}} ساعة){{#location}}\nالمكان: {{location}}{{/location}}',
    },
  },
  'training.session_cancelled': {
    fr: {
      title: 'Session annulée : {{courseTitle}} du {{startDate}}',
      body: 'Bonjour {{recipientName}},\n\nLa session de la formation « {{courseTitle}} » prévue du {{startDate}} au {{endDate}} est annulée.{{#cancellationNote}}\n\n{{cancellationNote}}{{/cancellationNote}}',
    },
    en: {
      title: 'Session cancelled: {{courseTitle}} on {{startDate}}',
      body: 'Hello {{recipientName}},\n\nThe session of the training "{{courseTitle}}" planned from {{startDate}} to {{endDate}} is cancelled.{{#cancellationNote}}\n\n{{cancellationNote}}{{/cancellationNote}}',
    },
    ar: {
      title: 'إلغاء دورة: {{courseTitle}} بتاريخ {{startDate}}',
      body: 'مرحبًا {{recipientName}}،\n\nأُلغيت دورة التكوين «{{courseTitle}}» المقررة من {{startDate}} إلى {{endDate}}.{{#cancellationNote}}\n\n{{cancellationNote}}{{/cancellationNote}}',
    },
  },
  'training.evaluation_available': {
    fr: {
      title: 'Évaluation {{evaluationKind}} à remplir : {{courseTitle}}',
      body: "Bonjour {{recipientName}},\n\nL'évaluation {{evaluationKind}} de la formation « {{courseTitle}} » suivie par {{employeeName}} (terminée le {{endDate}}) attend vos réponses. Elle ne prend que quelques minutes.",
    },
    en: {
      title: '{{evaluationKind}} evaluation to complete: {{courseTitle}}',
      body: 'Hello {{recipientName}},\n\nThe {{evaluationKind}} evaluation of the training "{{courseTitle}}" attended by {{employeeName}} (ended on {{endDate}}) is waiting for your answers. It only takes a few minutes.',
    },
    ar: {
      title: 'تقييم {{evaluationKind}} للملء: {{courseTitle}}',
      body: 'مرحبًا {{recipientName}}،\n\nتقييم {{evaluationKind}} للتكوين «{{courseTitle}}» الذي تابعه {{employeeName}} (انتهى في {{endDate}}) في انتظار إجاباتك. لن يستغرق سوى بضع دقائق.',
    },
  },
  'performance.objectives_setting': {
    fr: {
      title: 'Saisissez vos objectifs : {{campaignName}}',
      body: 'Bonjour {{recipientName}},\n\nLa campagne « {{campaignName}} » ({{year}}) est lancée. Saisissez vos objectifs de l’année et leur pondération, puis soumettez-les à votre manager.',
    },
    en: {
      title: 'Enter your objectives: {{campaignName}}',
      body: 'Hello {{recipientName}},\n\nThe "{{campaignName}}" campaign ({{year}}) has started. Enter this year’s objectives and their weights, then submit them to your manager.',
    },
    ar: {
      title: 'أدخل أهدافك: {{campaignName}}',
      body: 'مرحبًا {{recipientName}}،\n\nانطلقت حملة «{{campaignName}}» ({{year}}). أدخل أهداف السنة وأوزانها، ثم قدّمها إلى مديرك.',
    },
  },
  'performance.objectives_validation': {
    fr: {
      title: 'Objectifs à valider : {{employeeName}}',
      body: 'Bonjour {{recipientName}},\n\n{{employeeName}} a soumis ses objectifs (campagne « {{campaignName}} », {{year}}). Ajustez-les si besoin, puis validez-les ou renvoyez-les avec un commentaire.',
    },
    en: {
      title: 'Objectives to approve: {{employeeName}}',
      body: 'Hello {{recipientName}},\n\n{{employeeName}} has submitted their objectives ("{{campaignName}}" campaign, {{year}}). Adjust them if needed, then approve them or send them back with a comment.',
    },
    ar: {
      title: 'أهداف للمصادقة: {{employeeName}}',
      body: 'مرحبًا {{recipientName}}،\n\nقدّم {{employeeName}} أهدافه (حملة «{{campaignName}}»، {{year}}). عدّلها عند الحاجة، ثم صادق عليها أو أعدها مع تعليق.',
    },
  },
  'performance.objectives_validated': {
    fr: {
      title: 'Vos objectifs sont validés : {{campaignName}}',
      body: 'Bonjour {{recipientName}},\n\nVotre manager a validé vos objectifs (campagne « {{campaignName}} », {{year}}). Votre auto-évaluation s’ouvrira le {{startDate}}.',
    },
    en: {
      title: 'Your objectives are approved: {{campaignName}}',
      body: 'Hello {{recipientName}},\n\nYour manager has approved your objectives ("{{campaignName}}" campaign, {{year}}). Your self-assessment will open on {{startDate}}.',
    },
    ar: {
      title: 'تمت المصادقة على أهدافك: {{campaignName}}',
      body: 'مرحبًا {{recipientName}}،\n\nصادق مديرك على أهدافك (حملة «{{campaignName}}»، {{year}}). سيُفتح تقييمك الذاتي في {{startDate}}.',
    },
  },
  'performance.objectives_returned': {
    fr: {
      title: 'Objectifs à revoir : {{campaignName}}',
      body: 'Bonjour {{recipientName}},\n\nVotre manager vous renvoie vos objectifs (campagne « {{campaignName}} », {{year}}).{{#comment}}\n\nSon commentaire : {{comment}}{{/comment}}\n\nModifiez-les, puis soumettez-les à nouveau.',
    },
    en: {
      title: 'Objectives to review: {{campaignName}}',
      body: 'Hello {{recipientName}},\n\nYour manager has sent your objectives back ("{{campaignName}}" campaign, {{year}}).{{#comment}}\n\nTheir comment: {{comment}}{{/comment}}\n\nUpdate them, then submit them again.',
    },
    ar: {
      title: 'أهداف للمراجعة: {{campaignName}}',
      body: 'مرحبًا {{recipientName}}،\n\nأعاد إليك مديرك أهدافك (حملة «{{campaignName}}»، {{year}}).{{#comment}}\n\nتعليقه: {{comment}}{{/comment}}\n\nعدّلها ثم قدّمها من جديد.',
    },
  },
  'performance.interview_scheduled': {
    fr: {
      title: 'Entretien d’évaluation : {{scheduledAt}}',
      body: 'Bonjour {{recipientName}},\n\nVotre entretien d’évaluation (campagne « {{campaignName}} ») est planifié le {{scheduledAt}}{{#location}} — {{location}}{{/location}}.',
    },
    en: {
      title: 'Evaluation meeting: {{scheduledAt}}',
      body: 'Hello {{recipientName}},\n\nYour evaluation meeting ("{{campaignName}}" campaign) is scheduled on {{scheduledAt}}{{#location}} — {{location}}{{/location}}.',
    },
    ar: {
      title: 'مقابلة التقييم: {{scheduledAt}}',
      body: 'مرحبًا {{recipientName}}،\n\nتمت برمجة مقابلة تقييمك (حملة «{{campaignName}}») في {{scheduledAt}}{{#location}} — {{location}}{{/location}}.',
    },
  },
  'performance.self_assessment': {
    fr: {
      title: 'Votre auto-évaluation est ouverte : {{campaignName}}',
      body: 'Bonjour {{recipientName}},\n\nLa campagne « {{campaignName}} » ({{year}}) est lancée. Préparez votre évaluation : saisissez vos objectifs de l’année et remplissez votre auto-évaluation avant le {{dueDate}}.',
    },
    en: {
      title: 'Your self-assessment is open: {{campaignName}}',
      body: 'Hello {{recipientName}},\n\nThe "{{campaignName}}" campaign ({{year}}) has started. Prepare your evaluation: enter this year’s objectives and complete your self-assessment before {{dueDate}}.',
    },
    ar: {
      title: 'تقييمك الذاتي مفتوح: {{campaignName}}',
      body: 'مرحبًا {{recipientName}}،\n\nانطلقت حملة «{{campaignName}}» ({{year}}). حضّر تقييمك: أدخل أهداف السنة واملأ تقييمك الذاتي قبل {{dueDate}}.',
    },
  },
  'performance.manager_review': {
    fr: {
      title: 'Évaluation à conduire : {{employeeName}}',
      body: "Bonjour {{recipientName}},\n\nL'évaluation de {{employeeName}} (campagne « {{campaignName}} », {{year}}) vous attend. Échéance : {{dueDate}}.",
    },
    en: {
      title: 'Evaluation to conduct: {{employeeName}}',
      body: 'Hello {{recipientName}},\n\nThe evaluation of {{employeeName}} ("{{campaignName}}" campaign, {{year}}) is waiting for you. Due: {{dueDate}}.',
    },
    ar: {
      title: 'تقييم للإجراء: {{employeeName}}',
      body: 'مرحبًا {{recipientName}}،\n\nتقييم {{employeeName}} (حملة «{{campaignName}}»، {{year}}) في انتظارك. الأجل: {{dueDate}}.',
    },
  },
  'performance.signature': {
    fr: {
      title: 'Évaluation à signer : {{employeeName}}',
      body: "Bonjour {{recipientName}},\n\nL'évaluation de {{employeeName}} (campagne « {{campaignName}} », {{year}}) est prête : relisez-la et signez-la. Vous pouvez y ajouter un commentaire.",
    },
    en: {
      title: 'Evaluation to sign: {{employeeName}}',
      body: 'Hello {{recipientName}},\n\nThe evaluation of {{employeeName}} ("{{campaignName}}" campaign, {{year}}) is ready: read it and sign it. You can add a comment.',
    },
    ar: {
      title: 'تقييم للتوقيع: {{employeeName}}',
      body: 'مرحبًا {{recipientName}}،\n\nتقييم {{employeeName}} (حملة «{{campaignName}}»، {{year}}) جاهز: راجعه ووقّعه. يمكنك إضافة تعليق.',
    },
  },
  'performance.completed': {
    fr: {
      title: 'Évaluation terminée : {{employeeName}}',
      body: "Bonjour {{recipientName}},\n\nL'évaluation de {{employeeName}} (campagne « {{campaignName}} », {{year}}) est terminée. Elle reste consultable dans l'application.",
    },
    en: {
      title: 'Evaluation completed: {{employeeName}}',
      body: 'Hello {{recipientName}},\n\nThe evaluation of {{employeeName}} ("{{campaignName}}" campaign, {{year}}) is completed. It remains available in the application.',
    },
    ar: {
      title: 'انتهى التقييم: {{employeeName}}',
      body: 'مرحبًا {{recipientName}}،\n\nانتهى تقييم {{employeeName}} (حملة «{{campaignName}}»، {{year}}). يبقى متاحًا في التطبيق.',
    },
  },
  'talent.proposal_requested': {
    fr: {
      title: 'Revue des talents « {{sessionName}} » : vos propositions',
      body: 'Bonjour {{recipientName}},\n\nLa revue des talents « {{sessionName}} » ({{year}}) est ouverte. Merci de proposer le positionnement de {{count}} collaborateur(s){{#dueDate}} avant le {{dueDate}}{{/dueDate}} : potentiel, performance, risque et impact de départ.',
    },
    en: {
      title: 'Talent review "{{sessionName}}": your proposals',
      body: 'Hello {{recipientName}},\n\nThe talent review "{{sessionName}}" ({{year}}) is open. Please propose the placement of {{count}} employee(s){{#dueDate}} by {{dueDate}}{{/dueDate}}: potential, performance, flight risk and impact.',
    },
    ar: {
      title: 'مراجعة المواهب «{{sessionName}}»: مقترحاتك',
      body: 'مرحبًا {{recipientName}}،\n\nمراجعة المواهب «{{sessionName}}» ({{year}}) مفتوحة. يرجى اقتراح تموضع {{count}} موظف(ين){{#dueDate}} قبل {{dueDate}}{{/dueDate}}: الإمكانات، الأداء، خطر المغادرة وأثرها.',
    },
  },
  'talent.feedback_requested': {
    fr: {
      title: 'Feedback 360° sur {{subjectName}}',
      body: "Bonjour {{recipientName}},\n\nVotre avis est sollicité dans le cadre du feedback 360° de {{subjectName}}. Merci de répondre au questionnaire avant le {{dueDate}}. Sauf pour l'auto-évaluation et le manager, vos réponses ne sont restituées que regroupées avec d'autres, sans votre nom.",
    },
    en: {
      title: '360° feedback on {{subjectName}}',
      body: 'Hello {{recipientName}},\n\nYour opinion is requested for the 360° feedback of {{subjectName}}. Please answer the questionnaire by {{dueDate}}. Except for the self-assessment and the manager, your answers are only shown grouped with others, without your name.',
    },
    ar: {
      title: 'تقييم 360° حول {{subjectName}}',
      body: 'مرحبًا {{recipientName}}،\n\nنطلب رأيك في إطار تقييم 360° لـ {{subjectName}}. يرجى الإجابة عن الاستبيان قبل {{dueDate}}. باستثناء التقييم الذاتي والمدير، لا تُعرض إجاباتك إلا مجمّعة مع غيرها ودون اسمك.',
    },
  },
  'talent.feedback_completed': {
    fr: {
      title: 'Résultats du feedback 360° : {{subjectName}}',
      body: 'Bonjour {{recipientName}},\n\nLe feedback 360° de {{subjectName}} est clôturé. Ses résultats, anonymisés, sont consultables dans l’application.',
    },
    en: {
      title: '360° feedback results: {{subjectName}}',
      body: 'Hello {{recipientName}},\n\nThe 360° feedback of {{subjectName}} is closed. Its anonymised results are available in the application.',
    },
    ar: {
      title: 'نتائج تقييم 360°: {{subjectName}}',
      body: 'مرحبًا {{recipientName}}،\n\nأُغلق تقييم 360° الخاص بـ {{subjectName}}. نتائجه المجهّلة متاحة في التطبيق.',
    },
  },
  'talent.mobility_wish': {
    fr: {
      title: 'Souhait de mobilité de {{employeeName}}',
      body: 'Bonjour {{recipientName}},\n\n{{employeeName}} a exprimé un souhait de mobilité (échéance : {{horizon}}). Vous pouvez le consulter et y ajouter votre avis dans l’application.',
    },
    en: {
      title: 'Mobility wish from {{employeeName}}',
      body: 'Hello {{recipientName}},\n\n{{employeeName}} expressed a mobility wish (horizon: {{horizon}}). You can view it and add your opinion in the application.',
    },
    ar: {
      title: 'رغبة في التنقل من {{employeeName}}',
      body: 'مرحبًا {{recipientName}}،\n\nعبّر {{employeeName}} عن رغبة في التنقل (الأفق: {{horizon}}). يمكنك الاطلاع عليها وإضافة رأيك في التطبيق.',
    },
  },
  'time.timesheet_submitted': {
    fr: {
      title: 'Feuille de temps à valider : {{employeeName}}',
      body: 'Bonjour {{recipientName}},\n\n{{employeeName}} a envoyé sa feuille de temps de la semaine du {{weekStart}}. Merci de la valider ou de la refuser dans l’application.',
    },
    en: {
      title: 'Timesheet to approve: {{employeeName}}',
      body: 'Hello {{recipientName}},\n\n{{employeeName}} sent their timesheet for the week of {{weekStart}}. Please approve or reject it in the application.',
    },
    ar: {
      title: 'ورقة وقت للاعتماد: {{employeeName}}',
      body: 'مرحبًا {{recipientName}}،\n\nأرسل {{employeeName}} ورقة وقته لأسبوع {{weekStart}}. يرجى اعتمادها أو رفضها في التطبيق.',
    },
  },
  'time.timesheet_decided': {
    fr: {
      title: 'Votre feuille de temps : {{decision}}',
      body: 'Bonjour {{recipientName}},\n\nVotre feuille de temps de la semaine du {{weekStart}} : {{decision}}.{{#comment}}\n\nCommentaire : {{comment}}{{/comment}}',
    },
    en: {
      title: 'Your timesheet: {{decision}}',
      body: 'Hello {{recipientName}},\n\nYour timesheet for the week of {{weekStart}}: {{decision}}.{{#comment}}\n\nComment: {{comment}}{{/comment}}',
    },
    ar: {
      title: 'ورقة وقتك: {{decision}}',
      body: 'مرحبًا {{recipientName}}،\n\nورقة وقتك لأسبوع {{weekStart}}: {{decision}}.{{#comment}}\n\nتعليق: {{comment}}{{/comment}}',
    },
  },
  'payroll.declaration_due': {
    fr: {
      title: 'Déclaration à déposer : {{declaration}} {{period}}',
      body: 'Bonjour {{recipientName}},\n\nLa déclaration {{declaration}} de {{companyName}} pour {{period}} doit être déposée au plus tard le {{dueDate}}. Elle n’est pas encore marquée comme déposée.',
    },
    en: {
      title: 'Declaration to file: {{declaration}} {{period}}',
      body: 'Hello {{recipientName}},\n\nThe {{declaration}} declaration of {{companyName}} for {{period}} is due by {{dueDate}}. It is not marked as filed yet.',
    },
    ar: {
      title: 'تصريح للإيداع: {{declaration}} {{period}}',
      body: 'مرحبًا {{recipientName}}،\n\nيجب إيداع تصريح {{declaration}} الخاص بـ {{companyName}} عن {{period}} في أجل أقصاه {{dueDate}}. لم يُسجَّل إيداعه بعد.',
    },
  },
  'employee.attestation_requested': {
    fr: {
      title: 'Demande de document : {{documentName}}',
      body: 'Bonjour {{recipientName}},\n\n{{employeeName}} demande le document « {{documentName}} ». Vous pouvez le délivrer ou refuser la demande dans l’application.',
    },
    en: {
      title: 'Document request: {{documentName}}',
      body: 'Hello {{recipientName}},\n\n{{employeeName}} requests the document "{{documentName}}". You can issue it or reject the request in the application.',
    },
    ar: {
      title: 'طلب وثيقة: {{documentName}}',
      body: 'مرحبًا {{recipientName}}،\n\nيطلب {{employeeName}} الوثيقة «{{documentName}}». يمكنك تسليمها أو رفض الطلب في التطبيق.',
    },
  },
  'employee.attestation_decided': {
    fr: {
      title: 'Votre demande de document : {{decision}}',
      body: 'Bonjour {{recipientName}},\n\nVotre demande « {{documentName}} » : {{decision}}.{{#comment}}\n\nCommentaire : {{comment}}{{/comment}}',
    },
    en: {
      title: 'Your document request: {{decision}}',
      body: 'Hello {{recipientName}},\n\nYour request "{{documentName}}": {{decision}}.{{#comment}}\n\nComment: {{comment}}{{/comment}}',
    },
    ar: {
      title: 'طلب وثيقتك: {{decision}}',
      body: 'مرحبًا {{recipientName}}،\n\nطلبك «{{documentName}}»: {{decision}}.{{#comment}}\n\nتعليق: {{comment}}{{/comment}}',
    },
  },
  'report.ready': {
    fr: {
      title: 'Rapport prêt : {{reportName}}',
      body: 'Bonjour {{recipientName}},\n\nVotre rapport « {{reportName}} » est prêt. Ouvrez-le dans l’application : il est calculé avec vos droits et peut être téléchargé au format Excel.',
    },
    en: {
      title: 'Report ready: {{reportName}}',
      body: 'Hello {{recipientName}},\n\nYour report "{{reportName}}" is ready. Open it in the application: it is calculated with your rights and can be downloaded as Excel.',
    },
    ar: {
      title: 'التقرير جاهز: {{reportName}}',
      body: 'مرحبًا {{recipientName}}،\n\nتقريرك «{{reportName}}» جاهز. افتحه في التطبيق: يُحسب بصلاحياتك ويمكن تنزيله بصيغة Excel.',
    },
  },
  'analytics.threshold_breached': {
    fr: {
      title: 'Indicateur en alerte : {{indicator}}',
      body: 'Bonjour {{recipientName}},\n\nL’indicateur « {{indicator}} » ({{scope}}) vaut {{value}} pour {{period}}, au-delà de son seuil d’alerte (objectif : {{target}}). Le détail est disponible dans le tableau de bord RH.',
    },
    en: {
      title: 'Indicator on alert: {{indicator}}',
      body: 'Hello {{recipientName}},\n\nThe indicator "{{indicator}}" ({{scope}}) is {{value}} for {{period}}, beyond its alert threshold (target: {{target}}). Details are available in the HR dashboard.',
    },
    ar: {
      title: 'مؤشر في حالة إنذار: {{indicator}}',
      body: 'مرحبًا {{recipientName}}،\n\nبلغ المؤشر «{{indicator}}» ({{scope}}) القيمة {{value}} عن {{period}}، متجاوزًا عتبة الإنذار (الهدف: {{target}}). التفاصيل متاحة في لوحة قيادة الموارد البشرية.',
    },
  },
  'time.overtime_requested': {
    fr: {
      title: 'Heures supplémentaires à autoriser : {{employeeName}}',
      body: 'Bonjour {{recipientName}},\n\n{{employeeName}} demande l’autorisation de faire {{hours}} d’heures supplémentaires le {{date}}. Merci de l’autoriser ou de la refuser dans l’application.',
    },
    en: {
      title: 'Overtime to authorise: {{employeeName}}',
      body: 'Hello {{recipientName}},\n\n{{employeeName}} asks to work {{hours}} of overtime on {{date}}. Please authorise or reject the request in the application.',
    },
    ar: {
      title: 'ساعات إضافية للترخيص: {{employeeName}}',
      body: 'مرحبًا {{recipientName}}،\n\nيطلب {{employeeName}} الترخيص بأداء {{hours}} من الساعات الإضافية يوم {{date}}. يرجى الترخيص بها أو رفضها في التطبيق.',
    },
  },
  'time.overtime_request_decided': {
    fr: {
      title: 'Heures supplémentaires du {{date}} : {{decision}}',
      body: 'Bonjour {{recipientName}},\n\nLes {{hours}} d’heures supplémentaires demandées pour le {{date}} sont {{decision}}.{{#comment}}\n\nCommentaire : {{comment}}{{/comment}}',
    },
    en: {
      title: 'Overtime on {{date}}: {{decision}}',
      body: 'Hello {{recipientName}},\n\nThe {{hours}} of overtime requested for {{date}}: {{decision}}.{{#comment}}\n\nComment: {{comment}}{{/comment}}',
    },
    ar: {
      title: 'الساعات الإضافية ليوم {{date}}: {{decision}}',
      body: 'مرحبًا {{recipientName}}،\n\nالساعات الإضافية المطلوبة ({{hours}}) ليوم {{date}}: {{decision}}.{{#comment}}\n\nتعليق: {{comment}}{{/comment}}',
    },
  },
  'time.overtime_to_validate': {
    fr: {
      title: 'Heures supplémentaires à valider : {{employeeName}}',
      body: 'Bonjour {{recipientName}},\n\n{{employeeName}} a effectué {{hours}} d’heures supplémentaires la semaine du {{weekStart}}, au-delà des autorisations. Merci de les valider, de les ajuster ou de les refuser dans l’application.',
    },
    en: {
      title: 'Overtime to approve: {{employeeName}}',
      body: 'Hello {{recipientName}},\n\n{{employeeName}} worked {{hours}} of overtime in the week of {{weekStart}}, beyond what was authorised. Please approve, adjust or reject it in the application.',
    },
    ar: {
      title: 'ساعات إضافية للاعتماد: {{employeeName}}',
      body: 'مرحبًا {{recipientName}}،\n\nأدى {{employeeName}} {{hours}} من الساعات الإضافية في أسبوع {{weekStart}}، بما يتجاوز الترخيصات. يرجى اعتمادها أو تعديلها أو رفضها في التطبيق.',
    },
  },
  'time.overtime_week_decided': {
    fr: {
      title: 'Vos heures supplémentaires : {{decision}}',
      body: 'Bonjour {{recipientName}},\n\nVos heures supplémentaires de la semaine du {{weekStart}} ({{hours}}) sont {{decision}}{{#compensation}}, {{compensation}}{{/compensation}}.{{#comment}}\n\nCommentaire : {{comment}}{{/comment}}',
    },
    en: {
      title: 'Your overtime: {{decision}}',
      body: 'Hello {{recipientName}},\n\nYour overtime for the week of {{weekStart}} ({{hours}}): {{decision}}{{#compensation}}, {{compensation}}{{/compensation}}.{{#comment}}\n\nComment: {{comment}}{{/comment}}',
    },
    ar: {
      title: 'ساعاتك الإضافية: {{decision}}',
      body: 'مرحبًا {{recipientName}}،\n\nساعاتك الإضافية لأسبوع {{weekStart}} ({{hours}}): {{decision}}{{#compensation}}، {{compensation}}{{/compensation}}.{{#comment}}\n\nتعليق: {{comment}}{{/comment}}',
    },
  },
  'time.overtime_cap': {
    fr: {
      title: 'Contingent d’heures supplémentaires {{level}} : {{employeeName}}',
      body: 'Bonjour {{recipientName}},\n\nLe contingent annuel d’heures supplémentaires de {{employeeName}} est {{level}} pour {{year}} : {{usedHours}} sur {{capHours}}.',
    },
    en: {
      title: 'Overtime allowance {{level}}: {{employeeName}}',
      body: 'Hello {{recipientName}},\n\nThe {{year}} annual overtime allowance of {{employeeName}} is {{level}}: {{usedHours}} out of {{capHours}}.',
    },
    ar: {
      title: 'حصة الساعات الإضافية {{level}}: {{employeeName}}',
      body: 'مرحبًا {{recipientName}}،\n\nالحصة السنوية للساعات الإضافية لـ {{employeeName}} لسنة {{year}}: {{level}} ({{usedHours}} من أصل {{capHours}}).',
    },
  },
  'recruitment.requisition_decided': {
    fr: {
      title: 'Demande d’ouverture de poste : {{decision}}',
      body: 'Bonjour {{recipientName}},\n\nVotre demande d’ouverture du poste « {{title}} » : {{decision}}.',
    },
    en: {
      title: 'Job requisition: {{decision}}',
      body: 'Hello {{recipientName}},\n\nYour requisition for the position "{{title}}": {{decision}}.',
    },
    ar: {
      title: 'طلب فتح منصب: {{decision}}',
      body: 'مرحبًا {{recipientName}}،\n\nطلبك لفتح منصب «{{title}}»: {{decision}}.',
    },
  },
  'recruitment.interview_scheduled': {
    fr: {
      title: 'Entretien de recrutement : {{candidateName}}',
      body: 'Bonjour {{recipientName}},\n\nVous participez à l’entretien de {{candidateName}} pour l’offre « {{openingTitle}} », le {{scheduledAt}}. Votre évaluation vous sera demandée dans l’application.',
    },
    en: {
      title: 'Recruitment interview: {{candidateName}}',
      body: 'Hello {{recipientName}},\n\nYou take part in the interview of {{candidateName}} for the opening "{{openingTitle}}" on {{scheduledAt}}. You will be asked for your evaluation in the application.',
    },
    ar: {
      title: 'مقابلة توظيف: {{candidateName}}',
      body: 'مرحبًا {{recipientName}}،\n\nتشارك في مقابلة {{candidateName}} للعرض «{{openingTitle}}» يوم {{scheduledAt}}. سيُطلب منك تقييمك في التطبيق.',
    },
  },
  'recruitment.offer_decided': {
    fr: {
      title: 'Proposition d’embauche : {{decision}}',
      body: 'Bonjour {{recipientName}},\n\nLa proposition faite à {{candidateName}} pour l’offre « {{openingTitle}} » : {{decision}}.',
    },
    en: {
      title: 'Job offer: {{decision}}',
      body: 'Hello {{recipientName}},\n\nThe offer made to {{candidateName}} for "{{openingTitle}}": {{decision}}.',
    },
    ar: {
      title: 'عرض التوظيف: {{decision}}',
      body: 'مرحبًا {{recipientName}}،\n\nالعرض المقدم إلى {{candidateName}} للعرض «{{openingTitle}}»: {{decision}}.',
    },
  },
  'recruitment.application_received': {
    fr: {
      title: 'Votre candidature chez {{tenantName}}',
      body: 'Bonjour {{recipientName}},\n\nNous avons bien reçu votre candidature pour l’offre « {{openingTitle}} ». Elle sera étudiée avec attention ; nous reviendrons vers vous.\n\nVos données sont utilisées pour ce recrutement et conservées pour une durée limitée.',
    },
    en: {
      title: 'Your application at {{tenantName}}',
      body: 'Hello {{recipientName}},\n\nWe have received your application for the opening "{{openingTitle}}". It will be carefully reviewed; we will get back to you.\n\nYour data is used for this recruitment and kept for a limited time.',
    },
    ar: {
      title: 'ترشحك لدى {{tenantName}}',
      body: 'مرحبًا {{recipientName}}،\n\nاستلمنا ترشحك للعرض «{{openingTitle}}». ستُدرس بعناية وسنعود إليك.\n\nتُستخدم بياناتك لهذا التوظيف وتُحفظ لمدة محدودة.',
    },
  },
  'recruitment.application_rejected': {
    fr: {
      title: 'Votre candidature chez {{tenantName}}',
      body: 'Bonjour {{recipientName}},\n\nNous vous remercions de l’intérêt porté à l’offre « {{openingTitle}} ». Après étude, nous ne pouvons pas donner une suite favorable à votre candidature.\n\nNous vous souhaitons pleine réussite dans vos recherches.',
    },
    en: {
      title: 'Your application at {{tenantName}}',
      body: 'Hello {{recipientName}},\n\nThank you for your interest in the opening "{{openingTitle}}". After review, we are unable to take your application further.\n\nWe wish you every success in your search.',
    },
    ar: {
      title: 'ترشحك لدى {{tenantName}}',
      body: 'مرحبًا {{recipientName}}،\n\nنشكرك على اهتمامك بالعرض «{{openingTitle}}». بعد الدراسة، لا يمكننا متابعة ترشحك.\n\nنتمنى لك كل التوفيق في بحثك.',
    },
  },
  'security.invitation': {
    fr: {
      title: 'Activez votre compte {{tenantName}}',
      body: "Bonjour {{recipientName}},\n\nUn compte a été créé pour vous sur l'espace {{tenantName}}. Utilisez le bouton ci-dessous pour choisir votre mot de passe et l'activer. Ce lien est personnel et valable jusqu'au {{expiresAt}}.\n\nSi vous n'attendiez pas ce message, ignorez-le.",
    },
    en: {
      title: 'Activate your {{tenantName}} account',
      body: 'Hello {{recipientName}},\n\nAn account has been created for you on the {{tenantName}} space. Use the button below to choose your password and activate it. This link is personal and valid until {{expiresAt}}.\n\nIf you were not expecting this message, ignore it.',
    },
    ar: {
      title: 'فعّل حسابك في {{tenantName}}',
      body: 'مرحبًا {{recipientName}}،\n\nتم إنشاء حساب لك في فضاء {{tenantName}}. استخدم الزر أدناه لاختيار كلمة المرور وتفعيله. هذا الرابط شخصي وصالح حتى {{expiresAt}}.\n\nإذا لم تكن تنتظر هذه الرسالة، فتجاهلها.',
    },
  },
  'security.password_reset': {
    fr: {
      title: 'Réinitialisation de votre mot de passe {{tenantName}}',
      body: "Bonjour {{recipientName}},\n\nUne réinitialisation de votre mot de passe a été demandée. Utilisez le bouton ci-dessous pour en choisir un nouveau. Ce lien est personnel et valable jusqu'au {{expiresAt}} ; votre mot de passe actuel reste valable tant qu'il n'est pas utilisé.\n\nSi vous n'êtes pas à l'origine de cette demande, prévenez votre administrateur.",
    },
    en: {
      title: 'Reset your {{tenantName}} password',
      body: 'Hello {{recipientName}},\n\nA reset of your password was requested. Use the button below to choose a new one. This link is personal and valid until {{expiresAt}}; your current password remains valid until it is used.\n\nIf you did not request this, inform your administrator.',
    },
    ar: {
      title: 'إعادة تعيين كلمة مرورك في {{tenantName}}',
      body: 'مرحبًا {{recipientName}}،\n\nتم طلب إعادة تعيين كلمة مرورك. استخدم الزر أدناه لاختيار كلمة مرور جديدة. هذا الرابط شخصي وصالح حتى {{expiresAt}}؛ وتبقى كلمة مرورك الحالية صالحة ما لم يُستخدم.\n\nإذا لم تكن صاحب هذا الطلب، فأبلغ المسؤول.',
    },
  },
  'security.password_changed': {
    fr: {
      title: 'Votre mot de passe a été modifié',
      body: "Bonjour {{recipientName}},\n\nLe mot de passe de votre compte {{tenantName}} a été modifié le {{changedAt}}.\n\nSi vous n'êtes pas à l'origine de ce changement, prévenez immédiatement votre administrateur.",
    },
    en: {
      title: 'Your password was changed',
      body: 'Hello {{recipientName}},\n\nThe password of your {{tenantName}} account was changed on {{changedAt}}.\n\nIf you did not make this change, inform your administrator immediately.',
    },
    ar: {
      title: 'تم تغيير كلمة مرورك',
      body: 'مرحبًا {{recipientName}}،\n\nتم تغيير كلمة مرور حسابك في {{tenantName}} بتاريخ {{changedAt}}.\n\nإذا لم تكن صاحب هذا التغيير، فأبلغ المسؤول فورًا.',
    },
  },
  'security.temporary_password': {
    fr: {
      title: 'Mot de passe provisoire pour votre compte {{tenantName}}',
      body: "Bonjour {{recipientName}},\n\nUn administrateur a fixé un mot de passe provisoire pour votre compte {{tenantName}} ; il vous le communiquera directement. Il est valable jusqu'au {{expiresAt}} et devra être remplacé dès votre prochaine connexion. Vos sessions ouvertes ont été fermées.\n\nSi vous n'avez rien demandé, prévenez votre administrateur.",
    },
    en: {
      title: 'Temporary password for your {{tenantName}} account',
      body: 'Hello {{recipientName}},\n\nAn administrator set a temporary password for your {{tenantName}} account; they will give it to you directly. It is valid until {{expiresAt}} and must be replaced at your next sign-in. Your open sessions were closed.\n\nIf you did not ask for this, inform your administrator.',
    },
    ar: {
      title: 'كلمة مرور مؤقتة لحسابك في {{tenantName}}',
      body: 'مرحبًا {{recipientName}}،\n\nحدّد أحد المسؤولين كلمة مرور مؤقتة لحسابك في {{tenantName}}، وسيبلغك بها مباشرة. وهي صالحة حتى {{expiresAt}} ويجب استبدالها عند تسجيل دخولك التالي. وقد أُغلقت جلساتك المفتوحة.\n\nإذا لم تطلب ذلك، فأبلغ المسؤول.',
    },
  },
  'security.mfa_enabled': {
    fr: {
      title: 'Double authentification activée',
      body: "Bonjour {{recipientName}},\n\nLa double authentification a été activée sur votre compte {{tenantName}} le {{changedAt}}.\n\nSi vous n'êtes pas à l'origine de ce changement, prévenez immédiatement votre administrateur.",
    },
    en: {
      title: 'Two-factor authentication enabled',
      body: 'Hello {{recipientName}},\n\nTwo-factor authentication was enabled on your {{tenantName}} account on {{changedAt}}.\n\nIf you did not make this change, inform your administrator immediately.',
    },
    ar: {
      title: 'تم تفعيل المصادقة الثنائية',
      body: 'مرحبًا {{recipientName}}،\n\nتم تفعيل المصادقة الثنائية على حسابك في {{tenantName}} بتاريخ {{changedAt}}.\n\nإذا لم تكن صاحب هذا التغيير، فأبلغ المسؤول فورًا.',
    },
  },
};
