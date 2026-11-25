import { z } from 'zod';

/** Briques communes des temps (présences, heures supplémentaires) */
export const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
export const toMinutes = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h! * 60 + m!;
};
export const fromMinutes = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

/** Personne concernée (contrat de travail) */
export const timePersonSchema = z.object({
  employeeId: z.uuid(),
  employmentId: z.uuid(),
  displayName: z.string(),
  employeeNumber: z.string(),
  companyCode: z.string(),
});
export type TimePerson = z.infer<typeof timePersonSchema>;
