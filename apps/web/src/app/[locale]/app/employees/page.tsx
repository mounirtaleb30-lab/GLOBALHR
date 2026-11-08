import { getTranslations } from 'next-intl/server';
import { EmployeesPage } from '@/features/employee/employees-page';
import { RequirePermission } from '@/features/tenant/shell';

export async function generateMetadata() {
  const t = await getTranslations('app.nav');
  return { title: t('employees') };
}

export default function Page() {
  return (
    <RequirePermission permission="employee.record:read">
      <EmployeesPage />
    </RequirePermission>
  );
}
