import { ReportPage } from '@/features/reports/report-page';
import { RequirePermission } from '@/features/tenant/shell';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <RequirePermission permission={['report.shared:read', 'report.definition:manage']}>
      <ReportPage id={id} />
    </RequirePermission>
  );
}
