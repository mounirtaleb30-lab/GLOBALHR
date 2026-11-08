import { getTranslations } from 'next-intl/server';
import { TenantAuditPage } from '@/features/tenant/audit/tenant-audit-page';
import { RequirePermission } from '@/features/tenant/shell';

export async function generateMetadata() {
  const t = await getTranslations('app.nav');
  return { title: t('audit') };
}

export default function Page() {
  return (
    <RequirePermission permission="audit.log:read">
      <TenantAuditPage />
    </RequirePermission>
  );
}
