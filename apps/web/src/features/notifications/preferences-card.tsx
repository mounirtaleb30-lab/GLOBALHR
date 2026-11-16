'use client';

import type { NotificationCategory, NotificationPreference } from '@ghr/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Lock } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useApiErrorMessage } from '@/lib/use-api-error';
import { notificationKeys, notificationsApi } from './api';

/**
 * Préférences de notification (ADR-066) : par catégorie, recevoir aussi l'e-mail. Les
 * notifications dans l'application restent toujours actives ; la sécurité ne se désactive pas.
 */
export function NotificationPreferencesCard() {
  const t = useTranslations('notifications');
  const errorMessage = useApiErrorMessage();
  const queryClient = useQueryClient();
  const prefs = useQuery({
    queryKey: notificationKeys.preferences,
    queryFn: notificationsApi.preferences,
  });
  // Choix affiché IMMÉDIATEMENT (case contrôlée), jusqu'à la réponse du serveur
  const [pending, setPending] = useState<Partial<Record<NotificationCategory, boolean>>>({});
  const save = useMutation({
    mutationFn: (next: NotificationPreference) =>
      notificationsApi.setPreferences({
        preferences: [{ category: next.category, email: next.email }],
      }),
    onSuccess: (data) => {
      queryClient.setQueryData(notificationKeys.preferences, data);
      toast.success(t('preferences.saved'));
    },
    onError: (error) => toast.error(errorMessage(error)),
    onSettled: (_data, _error, next) => setPending(({ [next.category]: _done, ...rest }) => rest),
  });
  const change = (next: NotificationPreference) => {
    setPending((p) => ({ ...p, [next.category]: next.email }));
    save.mutate(next);
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('preferences.title')}</CardTitle>
        <p className="text-sm text-muted-foreground">{t('preferences.intro')}</p>
      </CardHeader>
      <CardContent>
        <ul className="divide-y">
          {(prefs.data ?? []).map((p) => {
            const id = `notif-pref-${p.category}`;
            return (
              <li key={p.category} className="flex items-center justify-between gap-4 py-3">
                <label htmlFor={id} className="min-w-0 space-y-0.5">
                  <span className="block text-sm font-medium">{t(`categories.${p.category}`)}</span>
                  <span className="block text-xs text-muted-foreground">
                    {t(`categoryHints.${p.category}`)}
                  </span>
                </label>
                <span className="flex shrink-0 items-center gap-2 text-sm">
                  {p.locked && <Lock aria-hidden className="size-3.5 text-muted-foreground" />}
                  <input
                    id={id}
                    type="checkbox"
                    className="size-4 accent-[var(--color-primary)]"
                    checked={pending[p.category] ?? p.email}
                    disabled={p.locked}
                    aria-describedby={p.locked ? `${id}-locked` : undefined}
                    onChange={(e) => change({ ...p, email: e.target.checked })}
                  />
                  <span>{t('preferences.email')}</span>
                  {p.locked && (
                    <span id={`${id}-locked`} className="sr-only">
                      {t('preferences.locked')}
                    </span>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
        <p className="mt-3 text-xs text-muted-foreground">{t('preferences.securityNote')}</p>
      </CardContent>
    </Card>
  );
}
