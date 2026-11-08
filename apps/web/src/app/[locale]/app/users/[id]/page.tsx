import { RequirePermission } from '@/features/tenant/shell';
import { UserDetailPage } from '@/features/tenant/users/user-detail';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <RequirePermission permission="iam.user:read">
      <UserDetailPage id={id} />
    </RequirePermission>
  );
}
