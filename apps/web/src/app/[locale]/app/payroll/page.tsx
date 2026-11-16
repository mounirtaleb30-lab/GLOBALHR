import { getTranslations } from 'next-intl/server';
import { PayrollPage } from '@/features/payroll/payroll-page';
import { RequirePermission } from '@/features/tenant/shell';

export async function generateMetadata() {
  const t = await getTranslations('payroll');
  return { title: t('title') };
}

export default function Page() {
  return (
    <RequirePermission
      permission={[
        'payroll.rules:read',
        'payroll.simulation:run',
        'payroll.period:manage',
        'payroll.period:close',
      ]}
      module="payroll"
    >
      <PayrollPage />
    </RequirePermission>
  );
}
