import { ReportBuilder } from '@/features/reports/report-builder';
import { RequirePermission } from '@/features/tenant/shell';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <RequirePermission permission="report.definition:manage">
      <ReportBuilder id={id} />
    </RequirePermission>
  );
}
