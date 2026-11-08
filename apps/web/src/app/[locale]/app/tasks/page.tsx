import { getTranslations } from 'next-intl/server';
import { TasksPage } from '@/features/workflow/tasks-page';

export async function generateMetadata() {
  const t = await getTranslations('app.nav');
  return { title: t('tasks') };
}

export default function Page() {
  return <TasksPage />;
}
