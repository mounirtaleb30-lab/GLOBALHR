import type { ImportKind } from '@ghr/contracts';
import type { TenantDataCipher } from '../../core/security/tenant-data-cipher.js';
import { employeeRecordsHandler, recordLabel } from './import-employee-records.js';
import {
  BASE_IMPORT_LABELS,
  type ImportHandler,
  type ImportServices,
  type Values,
  importHandlers,
} from './import-handlers.js';
import { TRAINING_IMPORT_LABELS, trainingHandlers } from './import-training.js';

/** Libellé d'identification de chaque ligne (rapport) : codes et noms, rien de confidentiel */
export const IMPORT_LABELS: Record<ImportKind, (v: Values) => string> = {
  ...BASE_IMPORT_LABELS,
  EMPLOYEE_RECORDS: recordLabel,
  ...TRAINING_IMPORT_LABELS,
};

/** Tous les types d'import (socle ADR-056, dossier complet et formation ADR-079) */
export function allImportHandlers(
  s: ImportServices & { cipher: TenantDataCipher },
): Record<ImportKind, ImportHandler> {
  return {
    ...importHandlers(s),
    EMPLOYEE_RECORDS: employeeRecordsHandler(s),
    ...trainingHandlers(s),
  };
}
