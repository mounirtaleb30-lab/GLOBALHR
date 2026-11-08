'use client';

import {
  DOCUMENT_CONFIDENTIALITIES,
  type DocumentConfidentiality,
  type EmployeeDetail,
  type EmployeeDocumentDto,
} from '@ghr/contracts';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Camera, Download, FileUp, Trash2, UserRound } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogFooter } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/form-controls';
import { ConfirmDialog, useFormatDate, useLabel } from '@/features/shared/ui';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { employeeApi, employeeKeys } from './api';
import { todayIso, useApply } from './detail-shared';

/** Formats acceptés (le serveur contrôle le type RÉEL du contenu) */
const ACCEPT = '.pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png';
const LEVEL_TONE = { C1: 'neutral', C2: 'warning', C3: 'destructive' } as const;

/** Niveaux que l'utilisateur peut lire SUR CE DOSSIER (on ne dépose que ce qu'on peut relire) */
const readableLevels = (e: EmployeeDetail): DocumentConfidentiality[] =>
  DOCUMENT_CONFIDENTIALITIES.filter(
    (l) => l === 'C1' || (l === 'C2' && e.access.sensitive) || (l === 'C3' && e.access.restricted),
  );

const sizeOf = (bytes: number) =>
  bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} Mo` : `${Math.ceil(bytes / 1024)} Ko`;

/** Enregistre un contenu téléchargé sous son nom (lien temporaire, révoqué aussitôt) */
function saveAs(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function UploadDialog({ employee, onClose }: { employee: EmployeeDetail; onClose: () => void }) {
  const t = useTranslations('employees.files');
  const tc = useTranslations('common');
  const label = useLabel();
  const errorMessage = useApiErrorMessage();
  const apply = useApply(employee.id);
  const types = useQuery({
    queryKey: employeeKeys.documentTypes,
    queryFn: employeeApi.documentTypes,
  });
  const levels = readableLevels(employee);
  const [file, setFile] = useState<File | null>(null);
  const [d, setD] = useState({ typeId: '', title: '', confidentiality: '', expiresOn: '' });
  const [invalid, setInvalid] = useState(false);
  const active = types.data?.filter((x) => x.isActive) ?? [];
  const type = active.find((x) => x.id === d.typeId) ?? active[0];
  // Confidentialité : celle du type si l'utilisateur peut la lire, sinon à choisir
  const level =
    (d.confidentiality as DocumentConfidentiality) ||
    (type && levels.includes(type.defaultConfidentiality) ? type.defaultConfidentiality : '');
  const save = useMutation({
    mutationFn: () =>
      employeeApi.uploadDocument(
        employee.id,
        {
          documentTypeId: type!.id,
          title: d.title.trim(),
          confidentiality: level as DocumentConfidentiality,
          ...(d.expiresOn ? { expiresOn: d.expiresOn } : {}),
        },
        file!,
      ),
    onSuccess: (e) => {
      apply(e);
      toast.success(t('uploaded'));
      onClose();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        className="max-w-2xl"
        title={t('uploadTitle')}
        description={t('uploadIntro')}
        closeLabel={tc('close')}
      >
        <form
          noValidate
          className="grid gap-3 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            const ok =
              Boolean(file && type && level && d.title.trim()) &&
              (!type?.requiresExpiry || Boolean(d.expiresOn));
            setInvalid(!ok);
            if (ok) save.mutate();
          }}
        >
          <div className="sm:col-span-2">
            <Field id="doc-file" label={t('file')} hint={t('fileHint')}>
              <Input
                id="doc-file"
                type="file"
                accept={ACCEPT}
                onChange={(e) => {
                  const picked = e.target.files?.[0] ?? null;
                  setFile(picked);
                  if (picked && !d.title)
                    setD({ ...d, title: picked.name.replace(/\.[^.]+$/, '') });
                }}
              />
            </Field>
          </div>
          <Field id="doc-type" label={t('type')}>
            <Select
              id="doc-type"
              value={type?.id ?? ''}
              onChange={(e) => setD({ ...d, typeId: e.target.value, confidentiality: '' })}
            >
              {active.map((x) => (
                <option key={x.id} value={x.id}>
                  {label(x.labels, x.code)}
                </option>
              ))}
            </Select>
          </Field>
          <Field id="doc-title" label={t('title')}>
            <Input
              id="doc-title"
              maxLength={200}
              value={d.title}
              onChange={(e) => setD({ ...d, title: e.target.value })}
            />
          </Field>
          <Field id="doc-level" label={t('confidentiality')} hint={t('confidentialityHint')}>
            <Select
              id="doc-level"
              value={level}
              onChange={(e) => setD({ ...d, confidentiality: e.target.value })}
            >
              {!level && <option value="">{t('chooseLevel')}</option>}
              {levels.map((l) => (
                <option key={l} value={l}>
                  {t(`levels.${l}`)}
                </option>
              ))}
            </Select>
          </Field>
          <Field
            id="doc-expires"
            label={type?.requiresExpiry ? t('expiresOnRequired') : t('expiresOn')}
          >
            <Input
              id="doc-expires"
              type="date"
              min={todayIso()}
              value={d.expiresOn}
              onChange={(e) => setD({ ...d, expiresOn: e.target.value })}
            />
          </Field>
          {types.data && active.length === 0 && (
            <p className="text-sm sm:col-span-2">{t('noTypes')}</p>
          )}
          <div className="sm:col-span-2">
            {invalid && (
              <p role="alert" className="text-sm text-destructive">
                {t('incomplete')}
              </p>
            )}
            <DialogFooter>
              <Button variant="outline" onClick={onClose}>
                {tc('cancel')}
              </Button>
              <Button type="submit" disabled={save.isPending}>
                {save.isPending ? t('uploading') : t('upload')}
              </Button>
            </DialogFooter>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function DocumentRow({ employee, doc }: { employee: EmployeeDetail; doc: EmployeeDocumentDto }) {
  const t = useTranslations('employees.files');
  const label = useLabel();
  const format = useFormatDate();
  const errorMessage = useApiErrorMessage();
  const apply = useApply(employee.id);
  const [busy, setBusy] = useState(false);
  const expired = doc.expiresOn !== null && doc.expiresOn < todayIso();
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 py-2">
      <span className="space-y-0.5">
        <span className="flex flex-wrap items-center gap-2 text-sm font-medium text-foreground">
          <span dir="auto">{doc.title}</span>
          <Badge tone={LEVEL_TONE[doc.confidentiality]}>{doc.confidentiality}</Badge>
          {doc.file.scanStatus === 'NOT_SCANNED' && <Badge tone="warning">{t('notScanned')}</Badge>}
          {expired && <Badge tone="destructive">{t('expired')}</Badge>}
        </span>
        <span className="block text-xs">
          {[
            label(doc.type.labels, doc.type.code),
            sizeOf(doc.file.size),
            doc.expiresOn ? t('expiresOnShort', { date: format.date(doc.expiresOn) }) : null,
            t('addedBy', { name: doc.createdBy ?? '—', date: format.date(doc.createdAt) }),
          ]
            .filter(Boolean)
            .join(' · ')}
        </span>
      </span>
      <span className="flex gap-2">
        <Button
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            employeeApi
              .downloadDocument(employee.id, doc.id)
              .then(({ blob, fileName }) => saveAs(blob, fileName))
              .catch((e: unknown) => toast.error(errorMessage(e)))
              .finally(() => setBusy(false));
          }}
        >
          <Download aria-hidden />
          {t('download')}
          <span className="sr-only"> — {doc.title}</span>
        </Button>
        {employee.access.manage && (
          <ConfirmDialog
            title={t('removeTitle')}
            description={t('removeIntro', { title: doc.title })}
            confirmLabel={t('remove')}
            destructive
            onConfirm={() =>
              employeeApi
                .removeHrDocument(employee.id, doc.id)
                .then(apply)
                .catch((e: unknown) => {
                  toast.error(errorMessage(e));
                  throw e;
                })
            }
            trigger={(open) => (
              <Button
                variant="ghost"
                size="sm"
                aria-label={`${t('remove')} — ${doc.title}`}
                onClick={open}
              >
                <Trash2 aria-hidden />
              </Button>
            )}
          />
        )}
      </span>
    </li>
  );
}

/** Documents RH du dossier (ADR-055) : seuls ceux de niveau lisible sont renvoyés */
export function DocumentsCard({ employee }: { employee: EmployeeDetail }) {
  const t = useTranslations('employees.files');
  const [uploading, setUploading] = useState(false);
  return (
    <Card role="region" aria-label={t('cardTitle')}>
      <CardHeader>
        <CardTitle>{t('cardTitle')}</CardTitle>
        {employee.access.manage && (
          <Button variant="outline" size="sm" onClick={() => setUploading(true)}>
            <FileUp aria-hidden />
            {t('add')}
          </Button>
        )}
      </CardHeader>
      <CardContent className="space-y-2">
        <p className="text-xs">{t('intro')}</p>
        {employee.documents.length === 0 ? (
          <p className="text-sm">{t('empty')}</p>
        ) : (
          <ul className="divide-y">
            {employee.documents.map((doc) => (
              <DocumentRow key={doc.id} employee={employee} doc={doc} />
            ))}
          </ul>
        )}
      </CardContent>
      {uploading && <UploadDialog employee={employee} onClose={() => setUploading(false)} />}
    </Card>
  );
}

/** Photo du collaborateur : chargée par l'API (session et droits vérifiés), modifiable */
export function EmployeePhoto({ employee }: { employee: EmployeeDetail }) {
  const t = useTranslations('employees.files');
  const errorMessage = useApiErrorMessage();
  const apply = useApply(employee.id);
  const input = useRef<HTMLInputElement>(null);
  const photo = useQuery({
    queryKey: employeeKeys.photo(employee.id, employee.photoId ?? ''),
    queryFn: () => employeeApi.photo(employee.id).then((r) => r.blob),
    enabled: Boolean(employee.photoId),
    staleTime: Infinity,
  });
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!photo.data || !employee.photoId) {
      setUrl(null);
      return;
    }
    const objectUrl = URL.createObjectURL(photo.data);
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [photo.data, employee.photoId]);
  const change = useMutation({
    mutationFn: (file: File) => employeeApi.setPhoto(employee.id, file),
    onSuccess: (e) => {
      apply(e);
      toast.success(t('photoChanged'));
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <div className="flex items-center gap-3">
      {url ? (
        // Contenu privé servi par l'API puis affiché depuis une URL blob locale
        <img
          src={url}
          alt={t('photoOf', { name: employee.displayName })}
          className="size-20 rounded-full border object-cover"
        />
      ) : (
        <span
          role="img"
          aria-label={t('noPhoto')}
          className="flex size-20 items-center justify-center rounded-full border bg-muted"
        >
          <UserRound aria-hidden className="size-10 text-muted-foreground" />
        </span>
      )}
      {employee.access.manage && (
        <span className="flex flex-col gap-1">
          <input
            ref={input}
            type="file"
            accept=".jpg,.jpeg,.png,image/jpeg,image/png"
            className="sr-only"
            aria-label={t('changePhoto')}
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) change.mutate(file);
              e.target.value = '';
            }}
          />
          <Button
            variant="outline"
            size="sm"
            disabled={change.isPending}
            onClick={() => input.current?.click()}
          >
            <Camera aria-hidden />
            {employee.photoId ? t('changePhoto') : t('addPhoto')}
          </Button>
          {employee.photoId && (
            <ConfirmDialog
              title={t('removePhotoTitle')}
              description={t('removePhotoIntro')}
              confirmLabel={t('removePhoto')}
              destructive
              onConfirm={() =>
                employeeApi
                  .removePhoto(employee.id)
                  .then(apply)
                  .catch((e: unknown) => {
                    toast.error(errorMessage(e));
                    throw e;
                  })
              }
              trigger={(open) => (
                <Button variant="ghost" size="sm" onClick={open}>
                  {t('removePhoto')}
                </Button>
              )}
            />
          )}
        </span>
      )}
    </div>
  );
}
