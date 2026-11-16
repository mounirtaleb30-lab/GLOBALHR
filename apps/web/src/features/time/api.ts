import type {
  AttendanceDay,
  Badge,
  ConnectorRun,
  IngestResult,
  MyToday,
  Planning,
  PlanningDay,
  Punch,
  Schedule,
  ScheduleAssignment,
  ShiftType,
  TimeConnector,
  TimeSettings,
  Timesheet,
} from '@ghr/contracts';
import { api, query } from '@/lib/api-client';

const T = '/api/v1/time';

export const timeKeys = {
  settings: ['tenant', 'time', 'settings'] as const,
  schedules: ['tenant', 'time', 'schedules'] as const,
  shiftTypes: ['tenant', 'time', 'shift-types'] as const,
  planning: (from: string) => ['tenant', 'time', 'planning', from] as const,
  myPlanning: (from: string) => ['tenant', 'time', 'my-planning', from] as const,
  assignments: (id: string) => ['tenant', 'time', 'assignments', id] as const,
  today: ['tenant', 'time', 'today'] as const,
  myAttendance: (from: string) => ['tenant', 'time', 'my-attendance', from] as const,
  attendance: (q: object) => ['tenant', 'time', 'attendance', q] as const,
  myTimesheet: (week: string) => ['tenant', 'time', 'my-timesheet', week] as const,
  pending: ['tenant', 'time', 'timesheets', 'pending'] as const,
  connectors: ['tenant', 'time', 'connectors'] as const,
  connector: (id: string) => ['tenant', 'time', 'connector', id] as const,
  runs: (id: string) => ['tenant', 'time', 'connector', id, 'runs'] as const,
  badges: ['tenant', 'time', 'badges'] as const,
};

const send = <T>(path: string, method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', body?: unknown) =>
  api<T>(path, { method, ...(body === undefined ? {} : { body }) });

export const timeApi = {
  settings: () => api<TimeSettings>(`${T}/settings`),
  saveSettings: (body: object) => send<TimeSettings>(`${T}/settings`, 'PUT', body),
  schedules: () => api<Schedule[]>(`${T}/schedules`),
  saveSchedule: (id: string | null, body: object) =>
    id
      ? send<Schedule>(`${T}/schedules/${id}`, 'PATCH', body)
      : send<Schedule>(`${T}/schedules`, 'POST', body),
  shiftTypes: () => api<ShiftType[]>(`${T}/shift-types`),
  saveShiftType: (id: string | null, body: object) =>
    id
      ? send<ShiftType>(`${T}/shift-types/${id}`, 'PATCH', body)
      : send<ShiftType>(`${T}/shift-types`, 'POST', body),

  planning: (from: string, to: string) => api<Planning>(`${T}/planning${query({ from, to })}`),
  myPlanning: (from: string, to: string) => api<Planning>(`${T}/me/planning${query({ from, to })}`),
  setDay: (employmentId: string, body: object) =>
    send<PlanningDay>(`${T}/planning/${employmentId}/days`, 'PUT', body),
  resetDay: (employmentId: string, date: string) =>
    send<PlanningDay>(`${T}/planning/${employmentId}/days/${date}`, 'DELETE'),
  assignments: (employmentId: string) =>
    api<ScheduleAssignment[]>(`${T}/assignments${query({ employmentId })}`),
  assign: (body: object) => send<ScheduleAssignment[]>(`${T}/assignments`, 'POST', body),

  today: () => api<MyToday>(`${T}/me/today`),
  punch: (direction: 'IN' | 'OUT') => send<MyToday>(`${T}/me/punch`, 'POST', { direction }),
  myAttendance: (from: string, to: string) =>
    api<AttendanceDay[]>(`${T}/me/attendance${query({ from, to })}`),
  attendance: (q: { from: string; to: string; onlyAnomalies?: boolean }) =>
    api<AttendanceDay[]>(
      `${T}/attendance${query({ from: q.from, to: q.to, ...(q.onlyAnomalies && { onlyAnomalies: 'true' }) })}`,
    ),
  addPunch: (body: object) => send<Punch>(`${T}/punches`, 'POST', body),
  cancelPunch: (id: string, reason: string) =>
    send<Punch>(`${T}/punches/${id}/cancel`, 'POST', { reason }),
  resolve: (employmentId: string, date: string, body: object) =>
    send<AttendanceDay>(`${T}/days/${employmentId}/${date}/resolve`, 'POST', body),
  compute: (from: string, to: string) =>
    send<{ employments: number; days: number }>(`${T}/days/compute`, 'POST', { from, to }),

  myTimesheet: (week: string) => api<Timesheet>(`${T}/me/timesheets/${week}`),
  saveTimesheet: (week: string, body: object) =>
    send<Timesheet>(`${T}/me/timesheets/${week}`, 'PUT', body),
  submitTimesheet: (week: string) => send<Timesheet>(`${T}/me/timesheets/${week}/submit`, 'POST'),
  pending: () => api<Timesheet[]>(`${T}/timesheets/pending`),
  decide: (id: string, body: object) =>
    send<Timesheet>(`${T}/timesheets/${id}/decide`, 'POST', body),

  connectors: () => api<TimeConnector[]>(`${T}/connectors`),
  connector: (id: string) => api<TimeConnector>(`${T}/connectors/${id}`),
  saveConnector: (id: string | null, body: object) =>
    id
      ? send<TimeConnector>(`${T}/connectors/${id}`, 'PATCH', body)
      : send<TimeConnector>(`${T}/connectors`, 'POST', body),
  issueKey: (id: string) =>
    send<{ key: string; ingestUrl: string }>(`${T}/connectors/${id}/key`, 'POST'),
  uploadFile: (id: string, file: File, simulate: boolean) =>
    api<IngestResult>(`${T}/connectors/${id}/file${query({ simulate: String(simulate) })}`, {
      method: 'POST',
      file,
      headers: { 'X-File-Name': encodeURIComponent(file.name) },
    }),
  pull: (id: string, test: boolean) =>
    send<IngestResult>(`${T}/connectors/${id}/${test ? 'test' : 'pull'}`, 'POST'),
  runs: (id: string) => api<ConnectorRun[]>(`${T}/connectors/${id}/runs`),
  badges: () => api<Badge[]>(`${T}/badges`),
  addBadge: (body: object) => send<Badge[]>(`${T}/badges`, 'POST', body),
  deactivateBadge: (id: string) => send<Badge[]>(`${T}/badges/${id}/deactivate`, 'POST'),
};

/** Durée en minutes → « 7 h 30 » */
export const formatMinutes = (m: number) =>
  `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`;

/** Lundi de la semaine d'une date (AAAA-MM-JJ) et décalage de jours */
export const isoToday = () => new Date().toISOString().slice(0, 10);
export const shift = (iso: string, days: number) => {
  const d = new Date(`${iso}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
