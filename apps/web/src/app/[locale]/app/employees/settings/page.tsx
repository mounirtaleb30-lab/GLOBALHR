import { getTranslations } from 'next-intl/server';
import { EmployeeSettingsPage } from '@/features/employee/settings-page';
import { RequirePermission } from '@/features/tenant/shell';

export async function generateMetadata() {
  const t = await getTranslations('employeeSettings');
  return { title: t('title') };
}

export default function Page() {
  return (
    <RequirePermission permission="employee.record:read">
      <EmployeeSettingsPage />
    </RequirePermission>
  );
}
