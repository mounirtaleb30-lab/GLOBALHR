-- Serveur d'envoi propre a un client (ADR-084) : SMTP du client, mot de passe chiffre par la
-- cle de donnees du client, activation seulement apres un test reussi.
-- CreateTable
CREATE TABLE "tenant_mail_servers" (
    "tenant_id" UUID NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "host" TEXT NOT NULL,
    "port" INTEGER NOT NULL,
    "security" TEXT NOT NULL,
    "username" TEXT,
    "password_enc" TEXT,
    "from_address" TEXT NOT NULL,
    "from_name" TEXT,
    "reply_to" TEXT,
    "last_test_at" TIMESTAMPTZ(6),
    "last_test_ok" BOOLEAN,
    "last_test_code" TEXT,
    "last_test_info" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by" UUID,

    CONSTRAINT "tenant_mail_servers_pkey" PRIMARY KEY ("tenant_id")
);

-- AddForeignKey
ALTER TABLE "tenant_mail_servers" ADD CONSTRAINT "tenant_mail_servers_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "platform"."tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Coherence : ports SMTP seulement, connexion chiffree, mot de passe seulement avec un
-- identifiant, activation seulement apres un test reussi
ALTER TABLE public.tenant_mail_servers
  ADD CONSTRAINT ck_tenant_mail_servers_port CHECK (port IN (25, 465, 587, 2525)),
  ADD CONSTRAINT ck_tenant_mail_servers_security CHECK (security IN ('STARTTLS', 'TLS')),
  ADD CONSTRAINT ck_tenant_mail_servers_host CHECK (length(host) BETWEEN 1 AND 253),
  ADD CONSTRAINT ck_tenant_mail_servers_password CHECK (password_enc IS NULL OR username IS NOT NULL),
  ADD CONSTRAINT ck_tenant_mail_servers_enabled CHECK (NOT enabled OR last_test_ok IS TRUE);

-- Privileges : la fonction est redefinie (elle reinitialise les droits a chaque migration)
CREATE OR REPLACE FUNCTION public.ghr_apply_security() RETURNS void
  LANGUAGE plpgsql
AS $f$
DECLARE
  r record;
BEGIN
  REVOKE CREATE ON SCHEMA public FROM PUBLIC;
  GRANT USAGE ON SCHEMA public, platform TO ghr_app, ghr_worker, ghr_platform;
  GRANT EXECUTE ON FUNCTION public.app_current_tenant(), public.app_current_user(), public.ghr_schema_version()
    TO ghr_app, ghr_worker, ghr_platform;

  -- ---- Schema platform ------------------------------------------------------
  REVOKE ALL ON ALL TABLES IN SCHEMA platform FROM ghr_app, ghr_worker;
  GRANT SELECT ON platform.tenants, platform.tenant_modules, platform.modules, platform.licenses,
                  platform.countries, platform.currencies, platform.languages, platform.permissions
    TO ghr_app, ghr_worker;
  GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA platform TO ghr_platform;
  REVOKE UPDATE, DELETE, TRUNCATE ON platform.platform_audit_logs FROM ghr_platform;
  -- Etat de synchronisation du catalogue et reprises de donnees : proprietaire seul (seed)
  REVOKE ALL ON platform.catalog_sync_state FROM ghr_platform;
  REVOKE ALL ON platform.data_migrations FROM ghr_platform;

  -- ---- Schema public (donnees tenant, RLS) ----------------------------------
  GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ghr_app, ghr_worker;
  GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ghr_app, ghr_worker;

  -- SuperAdmin : uniquement l'identite necessaire au provisioning. AUCUNE donnee RH.
  REVOKE ALL ON ALL TABLES IN SCHEMA public FROM ghr_platform;
  GRANT SELECT (id, tenant_id, email, display_name, status, locale, timezone, theme_preference, mfa_enabled,
                last_login_at, created_at, updated_at, created_by, updated_by, version)
    ON public.users TO ghr_platform;
  GRANT INSERT (id, tenant_id, email, display_name, status, locale, timezone, theme_preference, mfa_enabled,
                failed_login_count, must_change_password, version, created_at, updated_at, created_by)
    ON public.users TO ghr_platform;
  GRANT UPDATE (display_name, status, updated_at, updated_by, version) ON public.users TO ghr_platform;
  GRANT SELECT, INSERT ON public.roles, public.role_permissions, public.user_role_assignments,
                          public.assignment_scopes TO ghr_platform;
  GRANT SELECT, INSERT, UPDATE ON public.security_policies, public.user_invitations TO ghr_platform;
  GRANT INSERT ON public.audit_logs, public.outbox_events TO ghr_platform;
  -- Identite visuelle du client : definie aussi par le SuperAdmin (ADR-061)
  GRANT SELECT, INSERT, UPDATE ON public.tenant_brandings TO ghr_platform;

  IF to_regclass('public._prisma_migrations') IS NOT NULL THEN
    REVOKE ALL ON public._prisma_migrations FROM ghr_app, ghr_worker, ghr_platform;
  END IF;

  REVOKE UPDATE, DELETE, TRUNCATE ON public.audit_logs FROM ghr_app, ghr_worker;
  IF to_regclass('public.audit_seals') IS NOT NULL THEN
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.audit_seals FROM ghr_app;
    REVOKE UPDATE, DELETE, TRUNCATE ON public.audit_seals FROM ghr_worker;
  END IF;
  -- Cles de donnees (ADR-053) : creees par l'application, jamais modifiees ni supprimees ;
  -- le worker n'en a pas l'usage
  IF to_regclass('public.tenant_data_keys') IS NOT NULL THEN
    REVOKE UPDATE, DELETE, TRUNCATE ON public.tenant_data_keys FROM ghr_app;
    REVOKE ALL ON public.tenant_data_keys FROM ghr_worker;
  END IF;
  -- Pieces d'identite : jamais modifiees (une correction = suppression + nouvelle piece)
  IF to_regclass('public.employee_identity_documents') IS NOT NULL THEN
    REVOKE UPDATE ON public.employee_identity_documents FROM ghr_app, ghr_worker;
  END IF;

  -- Avenants de contrat : ajout seul (ADR-054)
  IF to_regclass('public.contract_amendments') IS NOT NULL THEN
    REVOKE UPDATE, DELETE, TRUNCATE ON public.contract_amendments FROM ghr_app, ghr_worker;
  END IF;

  -- Fichiers et documents (ADR-055) : metadonnees immuables (un remplacement = nouveau
  -- fichier) ; le worker n'en a pas l'usage (il ne detient pas les cles de donnees)
  IF to_regclass('public.files') IS NOT NULL THEN
    REVOKE UPDATE, TRUNCATE ON public.files, public.employee_documents FROM ghr_app;
    REVOKE ALL ON public.files, public.employee_documents FROM ghr_worker;
  END IF;

  -- Imports (ADR-056) : traites par l'API ; le worker n'en a pas l'usage
  IF to_regclass('public.import_jobs') IS NOT NULL THEN
    REVOKE ALL ON public.import_jobs, public.import_rows FROM ghr_worker;
  END IF;
  -- Conges (ADR-057) : grand livre en ajout seul ; solde tenu par trigger uniquement
  IF to_regclass('public.leave_ledger_entries') IS NOT NULL THEN
    REVOKE UPDATE, DELETE, TRUNCATE ON public.leave_ledger_entries FROM ghr_app, ghr_worker;
    REVOKE UPDATE, DELETE, TRUNCATE ON public.leave_balances FROM ghr_app, ghr_worker;
    REVOKE UPDATE, DELETE, TRUNCATE ON public.leave_request_days FROM ghr_app, ghr_worker;
    REVOKE DELETE, TRUNCATE ON public.leave_requests FROM ghr_app, ghr_worker;
  END IF;

  -- Paie (ADR-062) : regles et elements de paie geres par l'API ; le worker n'en a pas
  -- encore l'usage (calcul par lots : increment 6.10). Un jeu de regles n'est jamais supprime.
  IF to_regclass('public.payroll_rule_sets') IS NOT NULL THEN
    REVOKE ALL ON public.payroll_rule_sets, public.payroll_rule_set_versions,
                  public.employee_pay_profiles FROM ghr_worker;
    IF to_regclass('public.employee_pay_items') IS NOT NULL THEN
      REVOKE ALL ON public.employee_pay_items FROM ghr_worker;
    END IF;
    IF to_regclass('public.payslip_templates') IS NOT NULL THEN
      REVOKE ALL ON public.payslip_templates FROM ghr_worker;
    END IF;
    REVOKE DELETE ON public.payroll_rule_sets FROM ghr_app;
  END IF;

  -- Paie reelle (6.10) : calculee par l'API (le worker ne detient pas les cles de donnees) ;
  -- resultats en ajout seul ; periodes, calculs et cumuls jamais supprimes
  IF to_regclass('public.payroll_runs') IS NOT NULL THEN
    REVOKE ALL ON public.payroll_periods, public.payroll_variables, public.payroll_runs,
                  public.payroll_results, public.payroll_cumulatives FROM ghr_worker;
    REVOKE UPDATE, DELETE ON public.payroll_results FROM ghr_app;
    REVOKE DELETE ON public.payroll_periods, public.payroll_runs, public.payroll_cumulatives FROM ghr_app;
  END IF;

  -- Coordonnees bancaires et exports de paie (6.12) : geres par l'API seule ; comptes jamais
  -- supprimes (trigger) ; journal des fichiers produits en ajout seul
  IF to_regclass('public.payroll_exports') IS NOT NULL THEN
    REVOKE ALL ON public.employee_bank_accounts, public.payroll_export_templates,
                  public.payroll_exports FROM ghr_worker;
    REVOKE DELETE ON public.employee_bank_accounts FROM ghr_app;
    REVOKE UPDATE, DELETE ON public.payroll_exports FROM ghr_app;
  END IF;

  -- Notifications (6.13) : gerees par l'API ; le worker n'en a pas l'usage (contenu des
  -- e-mails chiffre). Relances en ajout seul. Le SuperAdmin met en file l'e-mail d'invitation
  -- d'un administrateur client (textes du client lus, file en ajout seul pour lui).
  IF to_regclass('public.email_messages') IS NOT NULL THEN
    REVOKE ALL ON public.notifications, public.notification_templates, public.notification_preferences,
                  public.notification_settings, public.workflow_task_reminders,
                  public.email_messages FROM ghr_worker;
    REVOKE UPDATE, DELETE ON public.workflow_task_reminders FROM ghr_app;
    GRANT SELECT ON public.notification_templates TO ghr_platform;
    GRANT INSERT ON public.email_messages TO ghr_platform;
  END IF;

  -- Formation et competences (6.14) : gerees par l'API ; le worker n'en a pas l'usage.
  -- Sessions, inscriptions, demandes et evaluations ne sont jamais supprimees (annulation).
  IF to_regclass('public.training_sessions') IS NOT NULL THEN
    REVOKE ALL ON public.training_domains, public.training_providers, public.training_reasons,
                  public.training_questionnaires, public.skill_categories, public.skills,
                  public.training_courses, public.training_course_skills, public.training_sessions,
                  public.training_participants, public.training_requests, public.training_plans,
                  public.training_evaluations, public.employee_skills, public.training_settings
      FROM ghr_worker;
    REVOKE DELETE ON public.training_sessions, public.training_participants,
                     public.training_requests, public.training_evaluations FROM ghr_app;
  END IF;

  -- Entretiens et performance (6.15) : geres par l'API ; le worker n'en a pas l'usage.
  -- Campagnes, entretiens et actions de developpement jamais supprimes.
  IF to_regclass('public.reviews') IS NOT NULL THEN
    REVOKE ALL ON public.review_templates, public.review_campaigns, public.reviews,
                  public.objectives, public.development_actions FROM ghr_worker;
    REVOKE DELETE ON public.review_campaigns, public.reviews, public.development_actions FROM ghr_app;
  END IF;

  -- Carriere et talents (6.16) : geres par l'API ; le worker n'en a pas l'usage.
  -- Revues, positionnements, postes, viviers, souhaits et feedbacks jamais supprimes
  -- (cloture, retrait, annulation) ; seul un successeur peut etre retire d'un plan.
  IF to_regclass('public.talent_assessments') IS NOT NULL THEN
    REVOKE ALL ON public.talent_settings, public.talent_review_sessions, public.talent_assessments,
                  public.positions, public.succession_candidates, public.talent_pools,
                  public.talent_pool_members, public.mobility_wishes, public.feedback_templates,
                  public.feedback_requests, public.feedback_respondents FROM ghr_worker;
    REVOKE DELETE ON public.talent_review_sessions, public.talent_assessments, public.positions,
                     public.talent_pools, public.talent_pool_members, public.mobility_wishes,
                     public.feedback_templates, public.feedback_requests, public.feedback_respondents
      FROM ghr_app;
  END IF;

  -- Temps et presences (6.17) : geres par l'API ; le worker n'en a pas l'usage.
  -- Pointages, journees, feuilles de temps, connecteurs et journaux jamais supprimes
  -- (annulation motivee) ; seul un ajustement de planning peut etre retire (retour a l'horaire).
  IF to_regclass('public.time_punches') IS NOT NULL THEN
    REVOKE ALL ON public.time_settings, public.time_schedules, public.time_shift_types,
                  public.time_schedule_assignments, public.time_planned_days, public.time_badges,
                  public.time_connectors, public.time_connector_runs, public.time_punches,
                  public.time_days, public.time_timesheets FROM ghr_worker;
    REVOKE DELETE ON public.time_schedules, public.time_shift_types, public.time_schedule_assignments,
                     public.time_badges, public.time_connectors, public.time_connector_runs,
                     public.time_punches, public.time_days, public.time_timesheets FROM ghr_app;
  END IF;

  -- Recrutement (6.18) : gere par l'API ; le worker n'en a pas l'usage. Rien n'est supprime
  -- (anonymisation a echeance) ; historique des candidatures et evaluations en ajout seul.
  IF to_regclass('public.job_applications') IS NOT NULL THEN
    REVOKE ALL ON public.recruitment_settings, public.job_requisitions, public.job_openings,
                  public.candidates, public.job_applications, public.application_events,
                  public.interviews, public.interview_evaluations, public.job_offers FROM ghr_worker;
    REVOKE DELETE ON public.recruitment_settings, public.job_requisitions, public.job_openings,
                     public.candidates, public.job_applications, public.interviews,
                     public.job_offers FROM ghr_app;
    REVOKE UPDATE, DELETE ON public.application_events, public.interview_evaluations FROM ghr_app;
  END IF;

  -- Heures supplementaires (6.19) : gerees par l'API ; le worker n'en a pas l'usage. Rien
  -- n'est supprime (annulation, refus) ; alertes de contingent en ajout seul.
  IF to_regclass('public.overtime_weeks') IS NOT NULL THEN
    REVOKE ALL ON public.overtime_settings, public.overtime_requests, public.overtime_weeks,
                  public.overtime_cap_alerts FROM ghr_worker;
    REVOKE DELETE ON public.overtime_settings, public.overtime_requests, public.overtime_weeks
      FROM ghr_app;
    REVOKE UPDATE, DELETE ON public.overtime_cap_alerts FROM ghr_app;
  END IF;

  -- Rappels et corrections de paie (6.20) : geres par l'API ; le worker n'en a pas l'usage.
  -- Seul un rappel non paye peut etre supprime (trigger) ; parametres, corrections et
  -- demandes de reouverture jamais supprimes.
  IF to_regclass('public.payroll_retros') IS NOT NULL THEN
    REVOKE ALL ON public.payroll_settings, public.payroll_retros, public.payroll_corrections,
                  public.payroll_reopenings FROM ghr_worker;
    REVOKE DELETE ON public.payroll_settings, public.payroll_corrections, public.payroll_reopenings
      FROM ghr_app;
  END IF;

  -- Declarations et attestations (6.21) : gerees par l'API ; le worker n'en a pas l'usage.
  -- Rien n'est supprime ; registre des attestations en ajout seul.
  IF to_regclass('public.payroll_declarations') IS NOT NULL THEN
    REVOKE ALL ON public.payroll_declaration_settings, public.payroll_declarations,
                  public.attestation_templates, public.attestation_requests, public.attestations
      FROM ghr_worker;
    REVOKE DELETE ON public.payroll_declaration_settings, public.payroll_declarations,
                     public.attestation_templates, public.attestation_requests FROM ghr_app;
    REVOKE UPDATE, DELETE ON public.attestations FROM ghr_app;
  END IF;

  -- Tableau de bord RH (6.22) : parametrage seul (objectifs, vues, disposition) ; gere par
  -- l'API (alertes comprises), le worker n'en a pas l'usage. Les reglages ne se suppriment pas.
  IF to_regclass('public.analytics_targets') IS NOT NULL THEN
    REVOKE ALL ON public.analytics_settings, public.analytics_targets, public.analytics_views,
                  public.analytics_preferences FROM ghr_worker;
    REVOKE DELETE ON public.analytics_settings FROM ghr_app;
  END IF;

  -- Rapports personnalises (6.23) : definitions seules, gerees par l'API (envois programmes
  -- compris) ; le worker n'en a pas l'usage.
  IF to_regclass('public.reports') IS NOT NULL THEN
    REVOKE ALL ON public.reports, public.report_shares, public.report_schedules FROM ghr_worker;
  END IF;

  -- Serveur d'envoi propre au client (6.27) : gere par l'API ; le worker n'en a pas l'usage.
  -- Le SuperAdmin en voit l'etat (jamais l'identifiant ni le mot de passe chiffre) et lit
  -- l'activation pour savoir si un lien d'invitation peut partir par e-mail.
  IF to_regclass('public.tenant_mail_servers') IS NOT NULL THEN
    REVOKE ALL ON public.tenant_mail_servers FROM ghr_worker;
    GRANT SELECT (tenant_id, enabled, host, from_address, last_test_at, last_test_ok,
                  last_test_code, last_test_info, updated_at)
      ON public.tenant_mail_servers TO ghr_platform;
  END IF;

  REVOKE UPDATE ON public.outbox_events FROM ghr_worker;
  GRANT UPDATE (published_at, attempts, last_error, available_at) ON public.outbox_events TO ghr_worker;

  -- RLS forcee + politique d'isolation sur TOUTE table public portant tenant_id
  FOR r IN
    SELECT c.oid::regclass AS tbl, c.relname
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relkind IN ('r', 'p')
      AND EXISTS (
        SELECT 1 FROM pg_attribute a
        WHERE a.attrelid = c.oid AND a.attname = 'tenant_id' AND NOT a.attisdropped
      )
  LOOP
    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', r.tbl);
    EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', r.tbl);
    IF NOT EXISTS (
      SELECT 1 FROM pg_policies p
      WHERE p.schemaname = 'public' AND p.tablename = r.relname AND p.policyname = 'tenant_isolation'
    ) THEN
      EXECUTE format(
        'CREATE POLICY tenant_isolation ON %s
           USING (tenant_id = public.app_current_tenant())
           WITH CHECK (tenant_id = public.app_current_tenant())',
        r.tbl);
    END IF;
  END LOOP;
END
$f$;

REVOKE ALL ON FUNCTION public.ghr_apply_security() FROM PUBLIC;

SELECT public.ghr_apply_security();
