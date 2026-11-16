import { PayrollPeriodPage } from '@/features/payroll/period-page';
import { RequirePermission } from '@/features/tenant/shell';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <RequirePermission
      permission={['payroll.period:manage', 'payroll.period:close']}
      module="payroll"
    >
      <PayrollPeriodPage id={id} />
    </RequirePermission>
  );
}
