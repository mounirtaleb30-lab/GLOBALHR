import { getTranslations } from 'next-intl/server';
import { LeaveSettingsPage } from '@/features/leave/settings-page';
import { RequirePermission } from '@/features/tenant/shell';

export async function generateMetadata() {
  const t = await getTranslations('leaveSettings');
  return { title: t('title') };
}

export default function Page() {
  return (
    <RequirePermission permission="leave.settings:manage" module="leave">
      <LeaveSettingsPage />
    </RequirePermission>
  );
}
