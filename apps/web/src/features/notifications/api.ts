import type {
  EmailLogEntry,
  EmailStatus,
  Locale,
  MailServer,
  NotificationDto,
  NotificationEventType,
  NotificationPreference,
  NotificationPreview,
  NotificationSettings,
  NotificationSummary,
  NotificationTemplate,
  ReminderRun,
  SaveMailServer,
  SaveNotificationTemplate,
  UpdateNotificationPreferences,
  UpdateNotificationSettings,
} from '@ghr/contracts';
import { api, query } from '@/lib/api-client';

const A = '/api/v1/account';
const N = '/api/v1/notifications';

export interface Page<T> {
  data: T[];
  page: { limit: number; nextCursor: string | null };
}

export const notificationKeys = {
  all: ['tenant', 'notifications'] as const,
  summary: ['tenant', 'notifications', 'summary'] as const,
  list: ['tenant', 'notifications', 'list'] as const,
  preferences: ['tenant', 'notifications', 'preferences'] as const,
  templates: ['tenant', 'notifications', 'templates'] as const,
  settings: ['tenant', 'notifications', 'settings'] as const,
  mailServer: ['tenant', 'notifications', 'mail-server'] as const,
  emails: (status: string) => ['tenant', 'notifications', 'emails', status] as const,
};

export const notificationsApi = {
  summary: () => api<NotificationSummary>(`${A}/notifications/summary`),
  list: (cursor?: string) =>
    api<Page<NotificationDto>>(`${A}/notifications${query({ limit: 15, cursor })}`),
  read: (id: string) =>
    api<NotificationSummary>(`${A}/notifications/${id}/read`, { method: 'POST' }),
  readAll: () => api<NotificationSummary>(`${A}/notifications/read-all`, { method: 'POST' }),
  preferences: () => api<NotificationPreference[]>(`${A}/notification-preferences`),
  setPreferences: (body: UpdateNotificationPreferences) =>
    api<NotificationPreference[]>(`${A}/notification-preferences`, { method: 'PUT', body }),

  templates: () => api<NotificationTemplate[]>(`${N}/templates`),
  saveTemplate: (
    eventType: NotificationEventType,
    locale: Locale,
    body: SaveNotificationTemplate,
  ) => api<NotificationTemplate>(`${N}/templates/${eventType}/${locale}`, { method: 'PUT', body }),
  resetTemplate: (eventType: NotificationEventType, locale: Locale) =>
    api<NotificationTemplate>(`${N}/templates/${eventType}/${locale}`, { method: 'DELETE' }),
  preview: (
    body: SaveNotificationTemplate & { eventType: NotificationEventType; locale: Locale },
  ) => api<NotificationPreview>(`${N}/templates/preview`, { method: 'POST', body }),
  settings: () => api<NotificationSettings>(`${N}/settings`),
  saveSettings: (body: UpdateNotificationSettings) =>
    api<NotificationSettings>(`${N}/settings`, { method: 'PUT', body }),
  emails: (status: EmailStatus | '', cursor?: string) =>
    api<Page<EmailLogEntry>>(
      `${N}/emails${query({ limit: 50, status: status || undefined, cursor })}`,
    ),
  mailServer: () => api<MailServer>(`${N}/mail-server`),
  saveMailServer: (body: SaveMailServer) =>
    api<MailServer>(`${N}/mail-server`, { method: 'PUT', body }),
  testMailServer: () => api<MailServer>(`${N}/mail-server/test`, { method: 'POST' }),
  enableMailServer: () => api<MailServer>(`${N}/mail-server/enable`, { method: 'POST' }),
  disableMailServer: () => api<MailServer>(`${N}/mail-server/disable`, { method: 'POST' }),
  removeMailServer: () => api<MailServer>(`${N}/mail-server`, { method: 'DELETE' }),
  runReminders: () => api<ReminderRun>('/api/v1/workflow/reminders/run', { method: 'POST' }),
};
