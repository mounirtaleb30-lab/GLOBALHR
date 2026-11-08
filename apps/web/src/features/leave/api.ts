import {
  type AccrualRun,
  type BalanceAdjustment,
  FILE_NAME_HEADER,
  type HolidayCalendar,
  type LeaveBalance,
  type LeaveCalendar,
  type LeavePreview,
  type LeaveRequestDto,
  type LeaveRequestInput,
  type LeaveType,
  type MyLeave,
  type WorkSchedule,
} from '@ghr/contracts';
import { api, query } from '@/lib/api-client';

const L = '/api/v1/leave';
const S = '/api/v1/leave/settings';

export interface Page<T> {
  data: T[];
  page: { limit: number; nextCursor: string | null };
}

export interface EstablishmentLeaveSettings {
  establishmentId: string;
  companyId: string;
  code: string;
  name: string;
  workScheduleId: string | null;
  holidayCalendarId: string | null;
}

export const leaveKeys = {
  me: ['tenant', 'leave', 'me'] as const,
  types: ['tenant', 'leave', 'types'] as const,
  requests: (view: string, status: string, employeeId?: string) =>
    ['tenant', 'leave', 'requests', view, status, employeeId ?? ''] as const,
  preview: (input: object) => ['tenant', 'leave', 'preview', input] as const,
  calendar: (from: string, to: string) => ['tenant', 'leave', 'calendar', from, to] as const,
  balances: (employeeId: string) => ['tenant', 'leave', 'balances', employeeId] as const,
  schedules: ['tenant', 'leave', 'schedules'] as const,
  calendars: ['tenant', 'leave', 'calendars'] as const,
  establishments: ['tenant', 'leave', 'establishments'] as const,
};

export const leaveApi = {
  me: () => api<MyLeave>(`${L}/me`),
  types: () => api<LeaveType[]>(`${S}/types`),
  preview: (body: LeaveRequestInput) =>
    api<LeavePreview>(`${L}/requests/preview`, { method: 'POST', body }),
  create: (body: LeaveRequestInput) =>
    api<LeaveRequestDto>(`${L}/requests`, { method: 'POST', body }),
  requests: (view: 'mine' | 'team', status: string, employeeId?: string, cursor?: string) =>
    api<Page<LeaveRequestDto>>(
      `${L}/requests${query({ view, status: status || undefined, employeeId, cursor, limit: 25 })}`,
    ),
  requestCancellation: (id: string, reason: string) =>
    api<LeaveRequestDto>(`${L}/requests/${id}/cancellation-request`, {
      method: 'POST',
      body: { reason },
    }),
  attachDocument: (id: string, file: File) =>
    api<LeaveRequestDto>(`${L}/requests/${id}/document`, {
      method: 'POST',
      file,
      headers: { [FILE_NAME_HEADER]: encodeURIComponent(file.name) },
    }),
  runAccruals: () => api<AccrualRun>(`${L}/accruals/run`, { method: 'POST' }),
  withdraw: (id: string) =>
    api<LeaveRequestDto>(`${L}/requests/${id}/withdraw`, { method: 'POST' }),
  cancel: (id: string, comment?: string) =>
    api<LeaveRequestDto>(`${L}/requests/${id}/cancel`, {
      method: 'POST',
      body: comment ? { comment } : {},
    }),
  balances: (employeeId: string) => api<LeaveBalance[]>(`${L}/balances${query({ employeeId })}`),
  adjust: (body: BalanceAdjustment) =>
    api<LeaveBalance[]>(`${L}/balances/adjustments`, { method: 'POST', body }),
  calendar: (from: string, to: string) => api<LeaveCalendar>(`${L}/calendar${query({ from, to })}`),

  createType: (body: Record<string, unknown>) =>
    api<LeaveType>(`${S}/types`, { method: 'POST', body }),
  updateType: (id: string, body: Record<string, unknown>) =>
    api<LeaveType>(`${S}/types/${id}`, { method: 'PATCH', body }),
  schedules: () => api<WorkSchedule[]>(`${S}/schedules`),
  createSchedule: (body: Record<string, unknown>) =>
    api<WorkSchedule>(`${S}/schedules`, { method: 'POST', body }),
  updateSchedule: (id: string, body: Record<string, unknown>) =>
    api<WorkSchedule>(`${S}/schedules/${id}`, { method: 'PATCH', body }),
  calendars: () => api<HolidayCalendar[]>(`${S}/calendars`),
  createCalendar: (body: Record<string, unknown>) =>
    api<HolidayCalendar>(`${S}/calendars`, { method: 'POST', body }),
  updateCalendar: (id: string, body: Record<string, unknown>) =>
    api<HolidayCalendar>(`${S}/calendars/${id}`, { method: 'PATCH', body }),
  addHoliday: (id: string, body: Record<string, unknown>) =>
    api<HolidayCalendar>(`${S}/calendars/${id}/holidays`, { method: 'POST', body }),
  removeHoliday: (id: string, holidayId: string) =>
    api<HolidayCalendar>(`${S}/calendars/${id}/holidays/${holidayId}`, { method: 'DELETE' }),
  establishments: () => api<EstablishmentLeaveSettings[]>(`${S}/establishments`),
  setEstablishment: (
    id: string,
    body: { workScheduleId: string | null; holidayCalendarId: string | null },
  ) => api<EstablishmentLeaveSettings>(`${S}/establishments/${id}`, { method: 'PUT', body }),
};

/** Libellé d'une période « du … au … » avec demi-journées */
export const todayIso = () => new Date().toISOString().slice(0, 10);
