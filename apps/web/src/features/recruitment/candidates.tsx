'use client';

import { CANDIDATE_SOURCES, type Candidate } from '@ghr/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, Plus, Search, Upload } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Field, Input, Select, Textarea } from '@/components/ui/form-controls';
import { ConfirmDialog, useFormatDate } from '@/features/shared/ui';
import { Link } from '@/i18n/navigation';
import { saveAs } from '@/lib/save-file';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { recruitmentApi, recruitmentKeys } from './api';
import { StatusBadge, UserPicker } from './shared';

/** Saisie RH d'un candidat (repris s'il existe déjà avec cet e-mail), CV facultatif */
export function CandidateDialog({
  openingId,
  onClose,
}: {
  openingId: string | null;
  onClose: (applicationId?: string) => void;
}) {
  const t = useTranslations('recruitment');
  const tc = useTranslations('common');
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const [v, setV] = useState({
    firstName: '',
    lastName: '',
    email: '',
    phone: '',
    source: 'MANUAL' as (typeof CANDIDATE_SOURCES)[number],
    notes: '',
    consent: false,
  });
  const [referrer, setReferrer] = useState<{ id: string; displayName: string }[]>([]);
  const [file, setFile] = useState<File | null>(null);
  const set = (patch: Partial<typeof v>) => setV({ ...v, ...patch });
  const save = useMutation({
    mutationFn: async () => {
      const c = await recruitmentApi.createCandidate({
        firstName: v.firstName,
        lastName: v.lastName,
        email: v.email.trim() || null,
        phone: v.phone.trim() || null,
        source: v.source,
        referrerUserId: referrer[0]?.id ?? null,
        notes: v.notes.trim() || null,
        consent: v.consent,
        openingId,
      });
      if (file) await recruitmentApi.uploadCv(c.id, file);
      return c;
    },
    onSuccess: (c) => {
      void queryClient.invalidateQueries({ queryKey: recruitmentKeys.all });
      toast.success(t('candidates.saved'));
      onClose(openingId ? c.applications.find((a) => a.opening.id === openingId)?.id : undefined);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const valid = v.firstName.trim() && v.lastName.trim() && v.consent;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={t('candidates.add')}
        description={t('candidates.intro')}
        closeLabel={tc('close')}
        className="max-w-2xl"
      >
        <div className="max-h-[65vh] space-y-3 overflow-y-auto pe-1">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field id="cd-first" label={t('fields.firstName')}>
              <Input
                id="cd-first"
                maxLength={100}
                value={v.firstName}
                onChange={(e) => set({ firstName: e.target.value })}
              />
            </Field>
            <Field id="cd-last" label={t('fields.lastName')}>
              <Input
                id="cd-last"
                maxLength={100}
                value={v.lastName}
                onChange={(e) => set({ lastName: e.target.value })}
              />
            </Field>
            <Field id="cd-email" label={t('fields.email')} hint={t('candidates.emailHint')}>
              <Input
                id="cd-email"
                type="email"
                maxLength={254}
                value={v.email}
                onChange={(e) => set({ email: e.target.value })}
              />
            </Field>
            <Field id="cd-phone" label={t('fields.phone')}>
              <Input
                id="cd-phone"
                type="tel"
                maxLength={30}
                value={v.phone}
                onChange={(e) => set({ phone: e.target.value })}
              />
            </Field>
            <Field id="cd-source" label={t('fields.source')}>
              <Select
                id="cd-source"
                value={v.source}
                onChange={(e) => set({ source: e.target.value as typeof v.source })}
              >
                {CANDIDATE_SOURCES.filter((s) => s !== 'CAREERS_PAGE').map((s) => (
                  <option key={s} value={s}>
                    {t(`source.${s}`)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field id="cd-cv" label={t('fields.cv')} hint={t('candidates.cvHint')}>
              <input
                id="cd-cv"
                type="file"
                accept=".pdf,.jpg,.jpeg,.png"
                className="text-sm"
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              />
            </Field>
          </div>
          {v.source === 'REFERRAL' && (
            <UserPicker
              id="cd-referrer"
              label={t('fields.referrer')}
              selected={referrer}
              onChange={setReferrer}
            />
          )}
          <Field id="cd-notes" label={t('fields.notes')}>
            <Textarea
              id="cd-notes"
              maxLength={5000}
              value={v.notes}
              onChange={(e) => set({ notes: e.target.value })}
            />
          </Field>
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-1"
              checked={v.consent}
              onChange={(e) => set({ consent: e.target.checked })}
            />
            {t('candidates.consent')}
          </label>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onClose()}>
            {tc('cancel')}
          </Button>
          <Button disabled={!valid || save.isPending} onClick={() => save.mutate()}>
            {tc('save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CandidateDetail({ candidate, onClose }: { candidate: Candidate; onClose: () => void }) {
  const t = useTranslations('recruitment');
  const tc = useTranslations('common');
  const format = useFormatDate();
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const [openingId, setOpeningId] = useState('');
  const openings = useQuery({
    queryKey: recruitmentKeys.openings,
    queryFn: recruitmentApi.openings,
  });
  const detail = useQuery({
    queryKey: recruitmentKeys.candidate(candidate.id),
    queryFn: () => recruitmentApi.candidate(candidate.id),
    initialData: candidate,
  });
  const c = detail.data;
  const act = useMutation({
    mutationFn: (fn: () => Promise<Candidate>) => fn(),
    onSuccess: (updated) => {
      queryClient.setQueryData(recruitmentKeys.candidate(candidate.id), updated);
      void queryClient.invalidateQueries({ queryKey: recruitmentKeys.all });
      toast.success(t('saved'));
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const open = (openings.data ?? []).filter(
    (o) => o.status !== 'CLOSED' && !c.applications.some((a) => a.opening.id === o.id),
  );
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={`${c.firstName} ${c.lastName}`}
        description={t('candidates.retention', { date: format.date(c.retentionUntil) })}
        closeLabel={tc('close')}
        className="max-w-2xl"
      >
        <div className="max-h-[65vh] space-y-4 overflow-y-auto pe-1 text-sm">
          <dl className="grid gap-2 sm:grid-cols-2">
            <div>
              <dt className="text-muted-foreground">{t('fields.email')}</dt>
              <dd>{c.email ?? '—'}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">{t('fields.phone')}</dt>
              <dd>{c.phone ?? '—'}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">{t('fields.source')}</dt>
              <dd>
                {t(`source.${c.source}`)}
                {c.referrer && ` · ${c.referrer.displayName}`}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">{t('candidates.consentAt')}</dt>
              <dd>{format.dateTime(c.consentAt)}</dd>
            </div>
          </dl>
          {c.notes && <p className="whitespace-pre-line">{c.notes}</p>}
          {!c.anonymizedAt && (
            <div className="flex flex-wrap items-center gap-2">
              {c.hasCv && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    recruitmentApi
                      .cv(c.id)
                      .then(({ blob, fileName }) => saveAs(blob, fileName))
                      .catch((e: unknown) => toast.error(errorMessage(e)))
                  }
                >
                  <Download aria-hidden />
                  {c.cvName ?? t('fields.cv')}
                </Button>
              )}
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-medium hover:bg-muted">
                <Upload aria-hidden className="size-4" />
                {t(c.hasCv ? 'candidates.replaceCv' : 'candidates.uploadCv')}
                <input
                  type="file"
                  className="sr-only"
                  accept=".pdf,.jpg,.jpeg,.png"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) act.mutate(() => recruitmentApi.uploadCv(c.id, f));
                  }}
                />
              </label>
            </div>
          )}
          <section className="space-y-2">
            <h3 className="font-semibold">{t('candidates.applications')}</h3>
            {c.applications.length === 0 ? (
              <p className="text-muted-foreground">{t('candidates.noApplication')}</p>
            ) : (
              <ul className="space-y-1">
                {c.applications.map((a) => (
                  <li key={a.id} className="flex flex-wrap items-center gap-2">
                    <Link
                      href={`/app/recruitment/applications/${a.id}`}
                      className="text-link underline-offset-2 hover:underline"
                    >
                      {a.opening.title} ({a.opening.reference})
                    </Link>
                    <StatusBadge kind="application" value={a.status} />
                  </li>
                ))}
              </ul>
            )}
            {!c.anonymizedAt && open.length > 0 && (
              <div className="flex flex-wrap items-end gap-2">
                <Field id="cd-apply" label={t('candidates.applyTo')}>
                  <Select
                    id="cd-apply"
                    value={openingId}
                    onChange={(e) => setOpeningId(e.target.value)}
                  >
                    <option value="">{t('picker.choose')}</option>
                    {open.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.title} ({o.reference})
                      </option>
                    ))}
                  </Select>
                </Field>
                <Button
                  size="sm"
                  disabled={!openingId || act.isPending}
                  onClick={() => act.mutate(() => recruitmentApi.applyCandidate(c.id, openingId))}
                >
                  {t('candidates.apply')}
                </Button>
              </div>
            )}
          </section>
        </div>
        <DialogFooter>
          {!c.anonymizedAt && (
            <ConfirmDialog
              title={t('candidates.anonymizeTitle')}
              description={t('candidates.anonymizeText')}
              confirmLabel={t('candidates.anonymize')}
              destructive
              onConfirm={() => act.mutateAsync(() => recruitmentApi.anonymize(c.id))}
              trigger={(o) => (
                <Button variant="outline" onClick={o}>
                  {t('candidates.anonymize')}
                </Button>
              )}
            />
          )}
          <Button onClick={onClose}>{tc('close')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** CVthèque : recherche, saisie, CV, candidature à une autre offre, anonymisation */
export function CandidatesPanel() {
  const t = useTranslations('recruitment');
  const [q, setQ] = useState('');
  const [adding, setAdding] = useState(false);
  const [selected, setSelected] = useState<Candidate | null>(null);
  const list = useQuery({
    queryKey: recruitmentKeys.candidates(q),
    queryFn: () => recruitmentApi.candidates(q),
  });
  const rows = list.data ?? [];
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <Field id="cd-search" label={t('candidates.search')}>
          <div className="relative">
            <Search aria-hidden className="absolute start-2 top-2.5 size-4 text-muted-foreground" />
            <Input
              id="cd-search"
              className="ps-8"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>
        </Field>
        <Button onClick={() => setAdding(true)}>
          <Plus aria-hidden />
          {t('candidates.add')}
        </Button>
      </div>
      {list.isLoading ? (
        <p className="text-sm text-muted-foreground">{t('loading')}</p>
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('candidates.empty')}</p>
      ) : (
        <ul className="grid gap-3 md:grid-cols-2">
          {rows.map((c) => (
            <li key={c.id}>
              <Card>
                <CardContent className="flex items-start justify-between gap-3 pt-4">
                  <div className="min-w-0 text-sm">
                    <p className="font-medium">
                      {c.firstName} {c.lastName}
                    </p>
                    <p className="truncate text-muted-foreground">{c.email ?? c.phone ?? '—'}</p>
                    <p className="text-muted-foreground">
                      {t(`source.${c.source}`)} ·{' '}
                      {t('candidates.count', { count: c.applications.length })}
                      {c.hasCv && ` · ${t('fields.cv')}`}
                    </p>
                  </div>
                  <Button size="sm" variant="outline" onClick={() => setSelected(c)}>
                    {t('open')}
                  </Button>
                </CardContent>
              </Card>
            </li>
          ))}
        </ul>
      )}
      {adding && <CandidateDialog openingId={null} onClose={() => setAdding(false)} />}
      {selected && <CandidateDetail candidate={selected} onClose={() => setSelected(null)} />}
    </div>
  );
}
