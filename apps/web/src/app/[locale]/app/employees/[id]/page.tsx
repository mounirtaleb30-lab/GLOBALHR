import { EmployeeDetailPage } from '@/features/employee/employee-detail';
import { RequirePermission } from '@/features/tenant/shell';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <RequirePermission permission="employee.record:read">
      <EmployeeDetailPage id={id} />
    </RequirePermission>
  );
}
