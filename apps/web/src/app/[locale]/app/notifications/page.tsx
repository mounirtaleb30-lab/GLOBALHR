import { getTranslations } from 'next-intl/server';
import { NotificationSettingsPage } from '@/features/notifications/settings-page';
import { RequirePermission } from '@/features/tenant/shell';

export async function generateMetadata() {
  const t = await getTranslations('app.nav');
  return { title: t('notifications') };
}

export default function Page() {
  return (
    <RequirePermission permission="notification.settings:manage">
      <NotificationSettingsPage />
    </RequirePermission>
  );
}
