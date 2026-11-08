import { DEFAULT_LOCALE, SUPPORTED_LOCALES } from '@ghr/contracts';
import { defineRouting } from 'next-intl/routing';

export const routing = defineRouting({
  locales: SUPPORTED_LOCALES,
  defaultLocale: DEFAULT_LOCALE,
  localePrefix: 'always',
});
