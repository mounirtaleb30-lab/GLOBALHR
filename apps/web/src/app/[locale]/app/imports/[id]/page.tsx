import { ImportDetailPage } from '@/features/imports/import-detail';
import { RequirePermission } from '@/features/tenant/shell';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <RequirePermission permission={['employee.import:manage', 'training.import:manage']}>
      <ImportDetailPage id={id} />
    </RequirePermission>
  );
}
