'use client';

import type { NotificationDto } from '@ghr/contracts';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, CheckCheck } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { Popover } from 'radix-ui';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { useRouter } from '@/i18n/navigation';
import { cn } from '@/lib/utils';
import { notificationKeys, notificationsApi } from './api';

/** Il y a 5 min, hier… dans la langue de l'utilisateur */
function useRelativeTime() {
  const locale = useLocale();
  return (iso: string) => {
    const seconds = Math.round((new Date(iso).getTime() - Date.now()) / 1000);
    const format = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
    const units: [Intl.RelativeTimeFormatUnit, number][] = [
      ['day', 86_400],
      ['hour', 3_600],
      ['minute', 60],
    ];
    for (const [unit, size] of units) {
      if (Math.abs(seconds) >= size) return format.format(Math.round(seconds / size), unit);
    }
    return format.format(0, 'minute');
  };
}

/**
 * Cloche des notifications (ADR-066) : nombre de non lues (actualisé toutes les minutes),
 * dernières notifications ; un clic marque comme lu et ouvre la page concernée.
 */
export function NotificationBell() {
  const t = useTranslations('notifications');
  const queryClient = useQueryClient();
  const router = useRouter();
  const relative = useRelativeTime();
  const [open, setOpen] = useState(false);

  const summary = useQuery({
    queryKey: notificationKeys.summary,
    queryFn: notificationsApi.summary,
    refetchInterval: 60_000,
  });
  const list = useInfiniteQuery({
    queryKey: notificationKeys.list,
    queryFn: ({ pageParam }) => notificationsApi.list(pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.page.nextCursor ?? undefined,
    enabled: open,
  });
  const refresh = (unread: number) => {
    queryClient.setQueryData(notificationKeys.summary, { unread });
    void queryClient.invalidateQueries({ queryKey: notificationKeys.list });
  };
  const read = useMutation({
    mutationFn: notificationsApi.read,
    onSuccess: (s) => refresh(s.unread),
  });
  const readAll = useMutation({
    mutationFn: notificationsApi.readAll,
    onSuccess: (s) => refresh(s.unread),
  });

  const unread = summary.data?.unread ?? 0;
  const items = list.data?.pages.flatMap((p) => p.data) ?? [];

  const openItem = (n: NotificationDto) => {
    if (!n.readAt) read.mutate(n.id);
    setOpen(false);
    if (n.link) router.push(n.link);
  };

  return (
    <Popover.Root
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) void summary.refetch();
      }}
    >
      <Popover.Trigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="relative"
          aria-label={unread ? t('bellUnread', { count: unread }) : t('bell')}
        >
          <Bell aria-hidden />
          {unread > 0 && (
            <span className="absolute -end-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-semibold leading-none text-white">
              {unread > 99 ? '99+' : unread}
            </span>
          )}
        </Button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="end"
          sideOffset={8}
          collisionPadding={12}
          className="z-50 w-[min(24rem,calc(100vw-1.5rem))] rounded-xl border bg-card text-card-foreground shadow-lg outline-none"
        >
          <div className="flex items-center justify-between gap-2 border-b px-4 py-3">
            <h2 className="text-sm font-semibold">{t('title')}</h2>
            <Button
              variant="ghost"
              size="sm"
              disabled={unread === 0 || readAll.isPending}
              onClick={() => readAll.mutate()}
            >
              <CheckCheck aria-hidden />
              {t('readAll')}
            </Button>
          </div>
          <div className="max-h-[min(28rem,70vh)] overflow-y-auto">
            {list.isLoading ? (
              <p className="px-4 py-6 text-center text-sm text-muted-foreground">{t('loading')}</p>
            ) : items.length === 0 ? (
              <p className="px-4 py-8 text-center text-sm text-muted-foreground">{t('empty')}</p>
            ) : (
              <ul className="divide-y" aria-label={t('title')}>
                {items.map((n) => (
                  <li key={n.id}>
                    <button
                      type="button"
                      onClick={() => openItem(n)}
                      className={cn(
                        'flex w-full gap-3 px-4 py-3 text-start transition-colors hover:bg-muted/60 focus-visible:bg-muted/60 focus-visible:outline-none',
                        !n.readAt && 'bg-primary-soft/40',
                      )}
                    >
                      <span
                        aria-hidden
                        className={cn(
                          'mt-1.5 size-2 shrink-0 rounded-full',
                          n.readAt ? 'bg-transparent' : 'bg-primary',
                        )}
                      />
                      <span className="min-w-0 flex-1 space-y-1">
                        <span className="block text-sm font-medium leading-snug">
                          {!n.readAt && <span className="sr-only">{t('unread')} — </span>}
                          {n.title}
                        </span>
                        <span className="line-clamp-2 block whitespace-pre-line text-xs text-muted-foreground">
                          {n.body}
                        </span>
                        <span className="block text-xs text-muted-foreground">
                          {t(`categories.${n.category}`)} · {relative(n.createdAt)}
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          {list.hasNextPage && (
            <div className="border-t p-2">
              <Button
                variant="ghost"
                size="sm"
                className="w-full"
                disabled={list.isFetchingNextPage}
                onClick={() => void list.fetchNextPage()}
              >
                {t('more')}
              </Button>
            </div>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
