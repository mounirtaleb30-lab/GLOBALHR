import { ReportBuilder } from '@/features/reports/report-builder';
import { RequirePermission } from '@/features/tenant/shell';

export default function Page() {
  return (
    <RequirePermission permission="report.definition:manage">
      <ReportBuilder id={null} />
    </RequirePermission>
  );
}
