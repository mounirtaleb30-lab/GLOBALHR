import { getTranslations } from 'next-intl/server';
import { LeavePage } from '@/features/leave/leave-page';
import { RequirePermission } from '@/features/tenant/shell';

export async function generateMetadata() {
  const t = await getTranslations('app.nav');
  return { title: t('leave') };
}

export default function Page() {
  return (
    <RequirePermission
      permission={['leave.request:create', 'leave.request:read', 'leave.settings:manage']}
      module="leave"
    >
      <LeavePage />
    </RequirePermission>
  );
}
