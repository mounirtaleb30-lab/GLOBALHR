import { getTranslations } from 'next-intl/server';
import { RequirePermission } from '@/features/tenant/shell';
import { WorkflowsPage } from '@/features/workflow/workflows-page';

export async function generateMetadata() {
  const t = await getTranslations('app.nav');
  return { title: t('workflows') };
}

export default function Page() {
  return (
    <RequirePermission permission="workflow.definition:read">
      <WorkflowsPage />
    </RequirePermission>
  );
}
