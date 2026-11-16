'use client';

import { useMutation, useQuery } from '@tanstack/react-query';
import { ArrowLeft, ArrowRight, Briefcase, CheckCircle2, MapPin } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { BlurFade, BorderBeam, PulseDot, SpotlightCard } from '@/components/effects';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, Input, Textarea } from '@/components/ui/form-controls';
import { useFormatDate } from '@/features/shared/ui';
import { brandingApi } from '@/features/tenant/api';
import { Link } from '@/i18n/navigation';
import { useBrandColor } from '@/lib/appearance';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { careersApi } from './api';

/** Couleur et logo du client sur sa page carrière (identité visuelle publique) */
function useCareersBranding(tenant: string) {
  const branding = useQuery({
    queryKey: ['careers', tenant, 'branding'],
    queryFn: () => brandingApi.public(tenant),
    retry: false,
    staleTime: 300_000,
  });
  useBrandColor(branding.data?.primaryColor);
  return branding.data?.logoVersion
    ? brandingApi.publicLogoUrl(tenant, branding.data.logoVersion)
    : null;
}

/** Page carrière publique d'un client : offres publiées */
export function CareersList({ tenant }: { tenant: string }) {
  const t = useTranslations('careers');
  const locale = useLocale();
  const format = useFormatDate();
  const logo = useCareersBranding(tenant);
  const page = useQuery({
    queryKey: ['careers', tenant],
    queryFn: () => careersApi.page(tenant),
    retry: false,
  });
  if (page.isError) return <p className="text-muted-foreground">{t('notFound')}</p>;
  const p = page.data;
  if (!p) return <p className="text-muted-foreground">{t('loading')}</p>;
  const intro = p.intro?.[locale] ?? p.intro?.['fr'];
  return (
    <div className="space-y-10">
      <header className="mx-auto max-w-3xl space-y-5 pt-6 text-center">
        {logo && (
          <BlurFade>
            <img
              src={logo}
              alt={p.tenantName}
              className="mx-auto h-12 max-w-[12rem] object-contain"
            />
          </BlurFade>
        )}
        <BlurFade delay={0.05}>
          <span className="inline-flex items-center gap-2 rounded-full border bg-card/70 px-3 py-1 text-xs font-medium text-muted-foreground backdrop-blur">
            <PulseDot />
            {t('openingsCount', { count: p.openings.length })}
          </span>
        </BlurFade>
        <BlurFade delay={0.1}>
          <h1 className="text-4xl font-semibold leading-[1.1] tracking-tight sm:text-5xl">
            <span className="text-gradient-brand">{t('title', { name: p.tenantName })}</span>
          </h1>
        </BlurFade>
        {intro && (
          <BlurFade delay={0.15}>
            <p className="whitespace-pre-line text-lg text-muted-foreground">{intro}</p>
          </BlurFade>
        )}
      </header>
      {p.openings.length === 0 ? (
        <p className="text-center text-muted-foreground">{t('empty')}</p>
      ) : (
        <ul className="grid gap-4 md:grid-cols-2">
          {p.openings.map((o, i) => (
            <BlurFade key={o.id} as="li" inView delay={Math.min(i, 8) * 0.06}>
              <Link href={`/careers/${tenant}/${o.id}`} className="group block h-full rounded-2xl">
                <SpotlightCard interactive className="h-full">
                  <CardContent className="flex h-full flex-col gap-3 p-6 text-sm">
                    <span className="flex size-10 items-center justify-center rounded-xl bg-primary-soft text-link ring-1 ring-inset ring-[color-mix(in_oklab,var(--color-brand)_25%,transparent)]">
                      <Briefcase aria-hidden className="size-5" />
                    </span>
                    <p className="text-lg font-semibold tracking-tight text-foreground">
                      {o.title}
                    </p>
                    <p>
                      {o.company}
                      {o.contractLabel && ` · ${o.contractLabel}`}
                    </p>
                    {o.location && (
                      <p className="flex items-center gap-1">
                        <MapPin aria-hidden className="size-3.5" />
                        {o.location}
                      </p>
                    )}
                    <p className="mt-auto flex items-center justify-between pt-2 text-xs">
                      {t('publishedOn', { date: format.date(o.publishedAt) })}
                      <ArrowRight
                        aria-hidden
                        className="size-4 text-link transition-transform group-hover:translate-x-1 rtl:rotate-180 rtl:group-hover:-translate-x-1"
                      />
                    </p>
                  </CardContent>
                </SpotlightCard>
              </Link>
            </BlurFade>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Offre publiée et formulaire de candidature (consentement, CV contrôlé) */
export function CareersOpening({ tenant, id }: { tenant: string; id: string }) {
  const t = useTranslations('careers');
  const locale = useLocale();
  const errorMessage = useApiErrorMessage();
  useCareersBranding(tenant);
  const opening = useQuery({
    queryKey: ['careers', tenant, id],
    queryFn: () => careersApi.opening(tenant, id),
    retry: false,
  });
  const [v, setV] = useState({
    firstName: '',
    lastName: '',
    email: '',
    phone: '',
    coverLetter: '',
    consent: false,
    website: '',
  });
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const apply = useMutation({
    mutationFn: async () => {
      const { uploadToken } = await careersApi.apply(tenant, id, {
        firstName: v.firstName,
        lastName: v.lastName,
        email: v.email,
        phone: v.phone.trim() || null,
        coverLetter: v.coverLetter.trim() || null,
        locale: ['fr', 'en', 'ar'].includes(locale) ? locale : 'fr',
        consent: true,
        ...(v.website && { website: v.website }),
      });
      if (file) await careersApi.uploadCv(tenant, uploadToken, file);
    },
    onSuccess: () => {
      setError(null);
      setDone(true);
    },
    onError: (e) => setError(errorMessage(e)),
  });
  if (opening.isError) return <p className="text-muted-foreground">{t('notFound')}</p>;
  const o = opening.data;
  if (!o) return <p className="text-muted-foreground">{t('loading')}</p>;
  const valid = v.firstName.trim() && v.lastName.trim() && /.+@.+\..+/.test(v.email) && v.consent;
  return (
    <div className="space-y-6">
      <Link
        href={`/careers/${tenant}`}
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft aria-hidden className="size-4 rtl:rotate-180" />
        {t('back')}
      </Link>
      <BlurFade>
        <header className="space-y-2">
          <h1 className="text-3xl font-semibold leading-tight tracking-tight sm:text-4xl">
            <span className="text-gradient-brand">{o.title}</span>
          </h1>
          <p className="text-muted-foreground">
            {o.company}
            {o.location && ` · ${o.location}`}
            {o.contractLabel && ` · ${o.contractLabel}`} · {o.reference}
          </p>
        </header>
      </BlurFade>
      <div className="grid gap-6 lg:grid-cols-5">
        <BlurFade delay={0.08} className="lg:col-span-3">
          <Card>
            <CardContent className="p-6">
              <p className="whitespace-pre-line text-[0.95rem] leading-relaxed text-foreground/90">
                {o.description}
              </p>
            </CardContent>
          </Card>
        </BlurFade>
        <BlurFade delay={0.16} className="lg:col-span-2">
          <Card>
            <BorderBeam size={150} duration={11} />
            <CardHeader>
              <CardTitle>{t('apply')}</CardTitle>
            </CardHeader>
            <CardContent>
              {done ? (
                <p className="flex items-start gap-2 text-sm" role="status">
                  <CheckCircle2 aria-hidden className="mt-0.5 size-4 shrink-0 text-success" />
                  {t('thanks')}
                </p>
              ) : (
                <form
                  className="space-y-3"
                  onSubmit={(e) => {
                    e.preventDefault();
                    apply.mutate();
                  }}
                >
                  <Field id="ap-first" label={t('firstName')}>
                    <Input
                      id="ap-first"
                      autoComplete="given-name"
                      maxLength={100}
                      required
                      value={v.firstName}
                      onChange={(e) => setV({ ...v, firstName: e.target.value })}
                    />
                  </Field>
                  <Field id="ap-last" label={t('lastName')}>
                    <Input
                      id="ap-last"
                      autoComplete="family-name"
                      maxLength={100}
                      required
                      value={v.lastName}
                      onChange={(e) => setV({ ...v, lastName: e.target.value })}
                    />
                  </Field>
                  <Field id="ap-email" label={t('email')}>
                    <Input
                      id="ap-email"
                      type="email"
                      autoComplete="email"
                      maxLength={254}
                      required
                      value={v.email}
                      onChange={(e) => setV({ ...v, email: e.target.value })}
                    />
                  </Field>
                  <Field id="ap-phone" label={t('phone')}>
                    <Input
                      id="ap-phone"
                      type="tel"
                      autoComplete="tel"
                      maxLength={30}
                      value={v.phone}
                      onChange={(e) => setV({ ...v, phone: e.target.value })}
                    />
                  </Field>
                  <Field id="ap-cv" label={t('cv')} hint={t('cvHint')}>
                    <input
                      id="ap-cv"
                      type="file"
                      accept=".pdf,.jpg,.jpeg,.png"
                      className="text-sm"
                      onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                    />
                  </Field>
                  <Field id="ap-letter" label={t('coverLetter')}>
                    <Textarea
                      id="ap-letter"
                      rows={5}
                      maxLength={5000}
                      value={v.coverLetter}
                      onChange={(e) => setV({ ...v, coverLetter: e.target.value })}
                    />
                  </Field>
                  {/* Champ piège : invisible pour un humain, rempli par les robots */}
                  <div aria-hidden className="absolute -start-[9999px] h-0 w-0 overflow-hidden">
                    <label htmlFor="ap-website">Website</label>
                    <input
                      id="ap-website"
                      tabIndex={-1}
                      autoComplete="off"
                      value={v.website}
                      onChange={(e) => setV({ ...v, website: e.target.value })}
                    />
                  </div>
                  <label className="flex items-start gap-2 text-sm">
                    <input
                      type="checkbox"
                      className="mt-1"
                      checked={v.consent}
                      onChange={(e) => setV({ ...v, consent: e.target.checked })}
                    />
                    {t('consent')}
                  </label>
                  {error && (
                    <p className="text-sm text-destructive" role="alert">
                      {error}
                    </p>
                  )}
                  <Button type="submit" disabled={!valid || apply.isPending}>
                    {t('send')}
                  </Button>
                </form>
              )}
            </CardContent>
          </Card>
        </BlurFade>
      </div>
    </div>
  );
}
