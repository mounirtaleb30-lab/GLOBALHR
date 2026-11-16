import { MOROCCO_PACK } from './morocco.js';
import type { PayrollPack } from './types.js';

export { MOROCCO_PACK } from './morocco.js';
export * from './types.js';

/** Packs pays disponibles à l'installation, par code */
export const PAYROLL_PACKS: Readonly<Record<string, PayrollPack>> = { MA: MOROCCO_PACK };
