import { SYSTEM_PAGES } from '@ghr/contracts';
import { getTranslations } from 'next-intl/server';
import { BuilderPage } from '@/features/builder/builder-page';
import { RequirePermission } from '@/features/tenant/shell';

export async function generateMetadata() {
  const t = await getTranslations('app.nav');
  return { title: t('builder') };
}

export default function Page() {
  return (
    <RequirePermission
      permission={[...SYSTEM_PAGES.builder.permissions]}
      module={SYSTEM_PAGES.builder.module}
    >
      <BuilderPage />
    </RequirePermission>
  );
}
