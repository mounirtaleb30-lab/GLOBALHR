import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';

export default function NotFound() {
  const t = useTranslations('notFound');
  return (
    <div className="flex flex-col items-start gap-3 py-16">
      <p className="text-sm font-medium text-muted-foreground">404</p>
      <h1 className="text-2xl font-semibold tracking-tight">{t('title')}</h1>
      <Link href="/" className="text-sm font-medium text-primary hover:underline">
        {t('back')}
      </Link>
    </div>
  );
}
