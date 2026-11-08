import { RequirePermission } from '@/features/tenant/shell';
import { DesignerPage } from '@/features/workflow/designer/designer-page';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <RequirePermission permission="workflow.definition:read">
      <DesignerPage id={id} />
    </RequirePermission>
  );
}
