import {
  BANK_ACCOUNT_SCHEMES,
  type ChangePersonalInfo,
  ErrorCode,
  GENDERS,
  IDENTITY_DOCUMENT_TYPES,
  IMPORT_CLEAR_VALUE,
  IMPORT_CUSTOM_PREFIX,
  IMPORT_ITEM_PREFIX,
  MARITAL_STATUSES,
  changeAssignmentSchema,
  changePersonalInfoSchema,
  createBankAccountSchema,
  createIdentityDocumentSchema,
  createPayItemSchema,
  createPayProfileSchema,
  hireEmployeeSchema,
  normalizeDocumentNumber,
} from '@ghr/contracts';
import type { TenantTransaction } from '@ghr/database';
import { currentTenantActor } from '../../core/authorization/tenant-actor.js';
import { ForbiddenError, ResourceNotFoundError } from '../../core/errors/domain-error.js';
import type { TenantDataCipher } from '../../core/security/tenant-data-cipher.js';
import { accessibleAmong } from '../employee/index.js';
import {
  ASSIGNMENT_COLUMNS,
  EMPLOYEE_COLUMNS,
  type ImportHandler,
  type ImportServices,
  type Values,
  choice,
  companyId,
  date,
  optional,
  parseBoolean,
  parseDate,
  parseFte,
  parseNumber,
  ref,
  rowError,
  text,
  validate,
} from './import-handlers.js';

const iso = (d: Date) => d.toISOString().slice(0, 10);
const day = (v: string) => new Date(`${v}T00:00:00.000Z`);

/** Libellé de la ligne : société · matricule · nom (aucune donnée confidentielle) */
export const recordLabel = (v: Values) =>
  [
    text(v, 'company_code'),
    text(v, 'employee_number'),
    `${text(v, 'first_name')} ${text(v, 'last_name')}`.trim(),
  ]
    .filter(Boolean)
    .join(' · ')
    .slice(0, 200);

const PERSONAL_COLUMNS = {
  firstName: 'first_name',
  lastName: 'last_name',
  preferredName: 'preferred_name',
  birthLastName: 'birth_last_name',
  nationalityCode: 'nationality_code',
  birthDate: 'birth_date',
  gender: 'gender',
  maritalStatus: 'marital_status',
  personalEmail: 'personal_email',
  personalPhone: 'personal_phone',
} as const;
type PersonalKey = keyof typeof PERSONAL_COLUMNS;

const PAY_COLUMNS = ['base_salary', 'currency', 'dependents', 'pension_rate'] as const;
const BANK_COLUMNS = ['bank_scheme', 'bank_account', 'bank_bic', 'bank_holder_name', 'bank_name'];
const ID_COLUMNS = ['id_type', 'id_number', 'id_country', 'id_expiry_date'];

const filled = (v: Values, columns: readonly string[]) => columns.some((c) => text(v, c));
const itemColumns = (v: Values) =>
  Object.keys(v).filter((k) => k.startsWith(IMPORT_ITEM_PREFIX) && text(v, k));
const customColumns = (v: Values) =>
  Object.keys(v).filter((k) => k.startsWith(IMPORT_CUSTOM_PREFIX) && text(v, k));

/** Valeur d'une donnée d'identité : « - » l'efface (mise à jour) */
function personalValue(v: Values, key: PersonalKey, clearable: boolean): unknown {
  const column = PERSONAL_COLUMNS[key];
  const raw = text(v, column);
  if (!raw) return undefined;
  if (raw === IMPORT_CLEAR_VALUE) {
    if (!clearable || key === 'firstName' || key === 'lastName') {
      throw rowError(column, 'INVALID_VALUE', 'A value is expected.');
    }
    return null;
  }
  switch (key) {
    case 'birthDate':
      return parseDate(raw, column);
    case 'gender':
      return choice(raw, GENDERS, column);
    case 'maritalStatus':
      return choice(raw, MARITAL_STATUSES, column);
    case 'nationalityCode':
      return raw.toUpperCase();
    default:
      return raw;
  }
}

/** Valeur d'un champ personnalisé selon son type ; « - » l'efface */
function customValue(
  raw: string,
  column: string,
  field: { fieldType: string; options: unknown },
): unknown {
  if (raw === IMPORT_CLEAR_VALUE) return null;
  const choices = ((
    field.options as { choices?: { value: string; labels?: Record<string, string> }[] }
  )?.choices ?? []) as { value: string; labels?: Record<string, string> }[];
  // Valeur ou libellé d'un choix (insensible à la casse)
  const pick = (value: string) =>
    choices.find(
      (c) =>
        c.value.toLowerCase() === value.toLowerCase() ||
        Object.values(c.labels ?? {}).some((l) => l.toLowerCase() === value.toLowerCase()),
    )?.value ?? value;
  switch (field.fieldType) {
    case 'NUMBER':
      return parseNumber(raw, column);
    case 'DATE':
      return parseDate(raw, column);
    case 'BOOLEAN':
      return parseBoolean(raw, column);
    case 'SELECT':
      return pick(raw);
    case 'MULTI_SELECT':
      return raw
        .split(';')
        .map((x) => x.trim())
        .filter(Boolean)
        .map(pick);
    default:
      return raw;
  }
}

async function customAttributes(tx: TenantTransaction, v: Values) {
  const columns = customColumns(v);
  if (!columns.length) return undefined;
  const fields = await tx.customField.findMany({
    where: { entityType: 'EMPLOYEE', isActive: true },
    select: { key: true, fieldType: true, options: true },
  });
  const byKey = new Map(fields.map((f) => [f.key.toLowerCase(), f]));
  const out: Record<string, unknown> = {};
  for (const column of columns) {
    const field = byKey.get(column.slice(IMPORT_CUSTOM_PREFIX.length));
    if (!field || field.fieldType === 'COMPUTED') {
      throw rowError(column, 'UNKNOWN_COLUMN', 'Unknown custom field.');
    }
    out[field.key] = customValue(text(v, column), column, field);
  }
  return out;
}

/** Montants des éléments fixes : code RECURRING → montant (ou null : arrêt) */
function itemValues(v: Values) {
  return itemColumns(v).map((column) => {
    const raw = text(v, column);
    const code = column.slice(IMPORT_ITEM_PREFIX.length).toUpperCase();
    if (raw === IMPORT_CLEAR_VALUE) return { column, code, amount: null };
    const amount = parseNumber(raw, column);
    if (amount <= 0) throw rowError(column, 'INVALID_VALUE', 'Expected a positive amount.');
    return { column, code, amount: amount.toFixed(2) };
  });
}

async function needsPayroll(s: ImportServices, v: Values) {
  if (
    (filled(v, PAY_COLUMNS) || itemColumns(v).length || filled(v, BANK_COLUMNS)) &&
    !(await s.modules()).has('payroll')
  ) {
    throw rowError(null, ErrorCode.MODULE_DISABLED, 'The payroll module is not enabled.');
  }
}

/** Coordonnées bancaires de la ligne (demande soumise à validation par une autre personne) */
function bankInput(v: Values) {
  if (!filled(v, BANK_COLUMNS)) return null;
  return validate(
    createBankAccountSchema,
    {
      scheme: choice(optional(v, 'bank_scheme') ?? 'IBAN', BANK_ACCOUNT_SCHEMES, 'bank_scheme'),
      identifier: text(v, 'bank_account'),
      bic: optional(v, 'bank_bic') ?? null,
      holderName:
        optional(v, 'bank_holder_name') ??
        `${text(v, 'first_name')} ${text(v, 'last_name')}`.trim(),
      bankName: optional(v, 'bank_name') ?? null,
    },
    {
      scheme: 'bank_scheme',
      identifier: 'bank_account',
      bic: 'bank_bic',
      holderName: 'bank_holder_name',
      bankName: 'bank_name',
    },
  );
}

function identityInput(v: Values) {
  if (!filled(v, ID_COLUMNS)) return null;
  return validate(
    createIdentityDocumentSchema,
    {
      docType: choice(optional(v, 'id_type'), IDENTITY_DOCUMENT_TYPES, 'id_type'),
      number: text(v, 'id_number'),
      issuingCountry: text(v, 'id_country').toUpperCase(),
      expiresOn: date(v, 'id_expiry_date') ?? null,
    },
    {
      docType: 'id_type',
      number: 'id_number',
      issuingCountry: 'id_country',
      expiresOn: 'id_expiry_date',
    },
  );
}

const PAY_FIELD_COLUMNS = {
  validFrom: 'effective_date',
  baseSalary: 'base_salary',
  currency: 'currency',
  dependents: 'dependents',
  pensionRate: 'pension_rate',
};

/**
 * Dossier complet du collaborateur (ADR-079). Matricule connu dans la société : mise à jour
 * des seules colonnes renseignées, à la date d'effet, en ne changeant que ce qui diffère ;
 * sinon : embauche (identité, affectation, contrat, champs personnalisés), puis paie,
 * éléments fixes, coordonnées bancaires (DEMANDE à valider par une autre personne) et pièce
 * d'identité. Chaque partie passe par son service métier : mêmes droits, mêmes règles
 * (séparation des tâches sur sa propre paie comprise), même journal.
 */
export function employeeRecordsHandler(
  s: ImportServices & { cipher: TenantDataCipher },
): ImportHandler {
  /** Paie, éléments fixes, banque et pièce d'identité (création comme mise à jour) */
  const applyRest = async (
    tx: TenantTransaction,
    v: Values,
    employment: { id: string; employeeId: string },
    from: string,
    update: boolean,
  ) => {
    // Paie : nouvelle situation seulement si elle diffère de celle en vigueur
    // Comparaison avec les valeurs enregistrées : seulement avec le droit de les gérer
    if (filled(v, PAY_COLUMNS) || itemColumns(v).length) {
      await s.payProfiles.employmentFor(tx, employment.id, 'payroll.profile:manage');
    }
    if (filled(v, PAY_COLUMNS)) {
      const current = update ? await s.payProfiles.at(tx, employment.id, from) : null;
      const salary = text(v, 'base_salary');
      const next = {
        validFrom: from,
        baseSalary: salary ? parseNumber(salary, 'base_salary').toFixed(2) : current?.baseSalary,
        currency: optional(v, 'currency')?.toUpperCase() ?? current?.currency,
        dependents: text(v, 'dependents')
          ? parseNumber(text(v, 'dependents'), 'dependents')
          : (current?.dependents ?? 0),
        pensionRate: text(v, 'pension_rate')
          ? String(parseNumber(text(v, 'pension_rate'), 'pension_rate'))
          : (current?.pensionRate ?? '0'),
        reason: 'Import',
      };
      if (!next.baseSalary) {
        throw rowError('base_salary', 'REQUIRED', 'A base salary is required (no pay data yet).');
      }
      const same =
        current &&
        Number(current.baseSalary) === Number(next.baseSalary) &&
        (!next.currency || current.currency === next.currency) &&
        current.dependents === next.dependents &&
        Number(current.pensionRate) === Number(next.pensionRate);
      if (!same) {
        if (current && current.validFrom === from) {
          throw rowError(
            'effective_date',
            ErrorCode.CONFLICT,
            'A pay situation already starts on this date: correct it on the record.',
          );
        }
        const input = validate(createPayProfileSchema, next, PAY_FIELD_COLUMNS);
        await s.payProfiles.create(employment.id, input);
      }
    }
    // Éléments fixes : nouveau montant à la date, ou arrêt (« - »)
    for (const item of itemValues(v)) {
      const rows = await tx.employeePayItem.findMany({
        where: { employmentId: employment.id, code: item.code },
        orderBy: { validFrom: 'desc' },
      });
      const latest = rows[0];
      const running = latest && (latest.validTo === null || latest.validTo > day(from));
      if (item.amount === null) {
        if (!latest || !running) continue;
        await s.payItems.end(employment.id, latest.id, from);
        continue;
      }
      if (running && latest.validFrom <= day(from)) {
        const amount = await s.cipher.decrypt(
          tx,
          currentTenantActor().tenantId,
          latest.amountEnc,
          `pay-item:${latest.id}`,
        );
        if (Number(amount) === Number(item.amount)) continue;
      }
      const input = validate(
        createPayItemSchema,
        { code: item.code, validFrom: from, amount: item.amount, reason: 'Import' },
        { code: item.column, amount: item.column, validFrom: 'effective_date' },
      );
      await s.payItems.create(employment.id, input);
    }
    // Coordonnées bancaires : demande si elles diffèrent du compte validé
    const bank = bankInput(v);
    if (bank) {
      await s.payProfiles.employmentFor(tx, employment.id, 'payroll.bank:manage');
      const { active } = await s.bankAccounts.forTransfers(tx, [employment.id]);
      const current = active.get(employment.id);
      if (current?.identifier !== bank.identifier) {
        await s.bankAccounts.request(employment.id, bank);
      }
    }
    // Pièce d'identité : ajoutée si ce numéro n'est pas déjà enregistré
    const identity = identityInput(v);
    if (identity) {
      const restricted = await accessibleAmong(tx, 'employee.record:read_restricted', [
        employment.employeeId,
      ]);
      if (!restricted.has(employment.employeeId)) {
        throw new ForbiddenError('Restricted (C3) data requires the corresponding rights.');
      }
      const bidx = await s.cipher.blindIndex(
        tx,
        currentTenantActor().tenantId,
        'identity-number',
        normalizeDocumentNumber(identity.number),
      );
      const known = await tx.employeeIdentityDocument.count({
        where: {
          employeeId: employment.employeeId,
          docType: identity.docType,
          numberBidx: new Uint8Array(bidx),
        },
      });
      if (!known) await s.employees.addIdentityDocument(employment.employeeId, identity);
    }
  };

  const create = async (tx: TenantTransaction, v: Values, company: string) => {
    const contractTypeId = await ref(tx, company, v, 'contract_type_code');
    const personal = Object.fromEntries(
      (Object.keys(PERSONAL_COLUMNS) as PersonalKey[])
        .map((k) => [k, personalValue(v, k, false)] as const)
        .filter(([, x]) => x !== undefined),
    );
    const custom = await customAttributes(tx, v);
    const input = validate(
      hireEmployeeSchema,
      {
        companyId: company,
        employeeNumber: optional(v, 'employee_number'),
        firstName: text(v, 'first_name'),
        lastName: text(v, 'last_name'),
        ...personal,
        hireDate: date(v, 'hire_date'),
        seniorityDate: date(v, 'seniority_date'),
        assignment: {
          orgUnitId: (await ref(tx, company, v, 'unit_code')) ?? null,
          establishmentId: (await ref(tx, company, v, 'establishment_code')) ?? null,
          managerEmploymentId: (await ref(tx, company, v, 'manager_employee_number')) ?? null,
          costCenterId: (await ref(tx, company, v, 'cost_center_code')) ?? null,
          jobId: (await ref(tx, company, v, 'job_code')) ?? null,
          fte: text(v, 'fte') ? parseFte(text(v, 'fte'), 'fte') : 1,
        },
        ...(contractTypeId
          ? {
              contract: {
                contractTypeId,
                endDate: date(v, 'contract_end_date') ?? null,
                probationEndDate: date(v, 'probation_end_date') ?? null,
              },
            }
          : {}),
        ...(custom ? { customAttributes: custom } : {}),
      },
      EMPLOYEE_COLUMNS,
    );
    const employee = await s.employees.hire(input);
    const employment = await tx.employment.findFirstOrThrow({
      where: { employeeId: employee.id, companyId: company },
      select: { id: true, employeeId: true },
    });
    const from = date(v, 'effective_date') ?? input.hireDate;
    if (from < input.hireDate) {
      throw rowError(
        'effective_date',
        'INVALID_DATE',
        'The effective date precedes the hire date.',
      );
    }
    if (itemValues(v).some((i) => i.amount === null)) {
      throw rowError(null, 'INVALID_VALUE', '"-" stops a pay item of an existing record only.');
    }
    await applyRest(tx, v, employment, from, false);
    return employee.id;
  };

  const update = async (
    tx: TenantTransaction,
    v: Values,
    employment: { id: string; employeeId: string; hireDate: Date; seniorityDate: Date },
  ) => {
    // Dossier existant : il doit relever du périmètre de gestion de l'auteur
    const managed = await accessibleAmong(tx, 'employee.record:manage', [employment.employeeId]);
    if (!managed.has(employment.employeeId)) throw new ResourceNotFoundError();
    const effective = date(v, 'effective_date');
    const dated =
      (Object.values(PERSONAL_COLUMNS) as string[]).some((c) => text(v, c)) ||
      Object.values(ASSIGNMENT_COLUMNS).some((c) => text(v, c)) ||
      filled(v, PAY_COLUMNS) ||
      itemColumns(v).length > 0 ||
      !!text(v, 'contract_type_code');
    if (dated && !effective) {
      throw rowError(
        'effective_date',
        'REQUIRED',
        'An effective date is required to update a record.',
      );
    }
    // Dates de l'emploi : jamais modifiées par import
    for (const [column, value] of [
      ['hire_date', employment.hireDate],
      ['seniority_date', employment.seniorityDate],
    ] as const) {
      const given = date(v, column);
      if (given && given !== iso(value)) {
        throw rowError(
          column,
          'IMMUTABLE',
          'This date of an existing record cannot be changed by import.',
        );
      }
    }
    if (effective && day(effective) < employment.hireDate) {
      throw rowError(
        'effective_date',
        'INVALID_DATE',
        'The effective date precedes the hire date.',
      );
    }
    // Identité : seules les valeurs différentes de la version en vigueur
    const changes: Record<string, unknown> = {};
    const version = effective
      ? await tx.employeePersonalInfo.findFirst({
          where: {
            employeeId: employment.employeeId,
            validFrom: { lte: day(effective) },
            OR: [{ validTo: null }, { validTo: { gt: day(effective) } }],
          },
        })
      : null;
    for (const key of Object.keys(PERSONAL_COLUMNS) as PersonalKey[]) {
      const value = personalValue(v, key, true);
      if (value === undefined) continue;
      const stored = version?.[key] ?? null;
      const current = stored instanceof Date ? iso(stored) : stored;
      const same =
        typeof value === 'string' && typeof current === 'string'
          ? value.toLowerCase() === current.toLowerCase()
          : value === current;
      if (!same) changes[key] = value;
    }
    if (Object.keys(changes).length) {
      const input = validate(
        changePersonalInfoSchema,
        { effectiveDate: effective, ...changes },
        { effectiveDate: 'effective_date', ...PERSONAL_COLUMNS },
      );
      await s.employees.changePersonal(employment.employeeId, input as ChangePersonalInfo);
    }
    // Affectation : valeurs différentes de l'affectation en vigueur (« - » retire)
    const company = await companyId(tx, v);
    const assignment = effective
      ? await tx.employeeAssignment.findFirst({
          where: {
            employmentId: employment.id,
            validFrom: { lte: day(effective) },
            OR: [{ validTo: null }, { validTo: { gt: day(effective) } }],
          },
        })
      : null;
    const wanted = {
      orgUnitId: await ref(tx, company, v, 'unit_code', true),
      establishmentId: await ref(tx, company, v, 'establishment_code', true),
      managerEmploymentId: await ref(tx, company, v, 'manager_employee_number', true),
      costCenterId: await ref(tx, company, v, 'cost_center_code', true),
      jobId: await ref(tx, company, v, 'job_code', true),
      fte: text(v, 'fte') ? parseFte(text(v, 'fte'), 'fte') : undefined,
    };
    const moved = Object.fromEntries(
      Object.entries(wanted).filter(([k, x]) => {
        if (x === undefined) return false;
        const current = assignment?.[k as keyof typeof wanted] ?? null;
        return k === 'fte' ? Number(current) !== x : current !== x;
      }),
    );
    if (Object.keys(moved).length) {
      const input = validate(
        changeAssignmentSchema,
        { effectiveDate: effective, ...moved },
        { effectiveDate: 'effective_date', ...ASSIGNMENT_COLUMNS },
      );
      await s.employees.changeAssignment(employment.id, input);
    }
    // Contrat : créé s'il n'y en a aucun en vigueur ; un contrat différent se modifie sur la fiche
    const contractTypeId = await ref(tx, company, v, 'contract_type_code');
    if (contractTypeId && effective) {
      const contract = await tx.employeeContract.findFirst({
        where: {
          employmentId: employment.id,
          status: { not: 'CANCELLED' },
          startDate: { lte: day(effective) },
          OR: [{ endDate: null }, { endDate: { gte: day(effective) } }],
        },
      });
      if (!contract) {
        await s.lifecycle.createContract(employment.id, {
          contractTypeId,
          startDate: effective,
          endDate: date(v, 'contract_end_date') ?? null,
          probationEndDate: date(v, 'probation_end_date') ?? null,
        });
      } else if (contract.contractTypeId !== contractTypeId) {
        throw rowError(
          'contract_type_code',
          'CONTRACT_CHANGE',
          'A different contract is in force: amend or renew it on the record.',
        );
      }
    }
    // Champs personnalisés : fusion avec les valeurs enregistrées
    const custom = await customAttributes(tx, v);
    if (custom) {
      const employee = await tx.employee.findUniqueOrThrow({
        where: { id: employment.employeeId },
        select: { customAttributes: true },
      });
      const stored = (employee.customAttributes ?? {}) as Record<string, unknown>;
      const changed = Object.entries(custom).some(
        ([k, x]) => JSON.stringify(stored[k] ?? null) !== JSON.stringify(x),
      );
      if (changed) {
        const fields = await tx.customField.findMany({
          where: { entityType: 'EMPLOYEE', isActive: true, fieldType: { not: 'COMPUTED' } },
          select: { key: true },
        });
        const active = new Set(fields.map((f) => f.key));
        const merged = Object.fromEntries(
          Object.entries({ ...stored, ...custom }).filter(([k, x]) => active.has(k) && x !== null),
        );
        await s.employees.update(employment.employeeId, { customAttributes: merged });
      }
    }
    await applyRest(tx, v, employment, effective ?? iso(new Date()), true);
    return employment.employeeId;
  };

  return {
    label: recordLabel,
    columns: {
      ...EMPLOYEE_COLUMNS,
      effectiveDate: 'effective_date',
      baseSalary: 'base_salary',
      currency: 'currency',
      dependents: 'dependents',
      pensionRate: 'pension_rate',
      docType: 'id_type',
      number: 'id_number',
      issuingCountry: 'id_country',
      expiresOn: 'id_expiry_date',
    },
    apply: async (tx, v) => {
      await needsPayroll(s, v);
      const company = await companyId(tx, v);
      const number = text(v, 'employee_number');
      const existing = number
        ? await tx.employment.findFirst({
            where: { companyId: company, employeeNumber: number },
            select: { id: true, employeeId: true, hireDate: true, seniorityDate: true },
          })
        : null;
      return existing ? update(tx, v, existing) : create(tx, v, company);
    },
  };
}
