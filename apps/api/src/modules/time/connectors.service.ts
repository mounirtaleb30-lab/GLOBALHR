import {
  ErrorCode,
  type Badge,
  type ConnectorMapping,
  type ConnectorRun,
  INGEST_SIGNATURE_TOLERANCE_SECONDS,
  type IngestPunch,
  type IngestResult,
  type PullConfig,
  type PunchDirection,
  type TimeConnector,
  type badgeInputSchema,
  type connectorInputSchema,
  ingestPunchesSchema,
  type updateConnectorSchema,
} from '@ghr/contracts';
import { Prisma, type TenantTransaction } from '@ghr/database';
import { Inject, Injectable } from '@nestjs/common';
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { v7 as uuidv7 } from 'uuid';
import type { z } from 'zod';
import { APP_CONFIG, type AppConfig } from '../../config/app-config.js';
import { CapabilityService } from '../../core/authorization/capability.service.js';
import { currentTenantActor } from '../../core/authorization/tenant-actor.js';
import { RequestContext } from '../../core/context/request-context.js';
import { TenantDatabase } from '../../core/database/tenant-database.js';
import {
  ConflictError,
  DomainError,
  ResourceNotFoundError,
  UnauthenticatedError,
} from '../../core/errors/domain-error.js';
import { SecretBox, sha256 } from '../../core/security/crypto.js';
import { newTenantToken, tenantOfToken } from '../../core/security/mfa.js';
import { normalizeHeader, readTable } from '../../core/files/import-file.js';
import { AttendanceService } from './attendance.service.js';
import {
  type EmploymentRow,
  audit,
  employedOn,
  employmentSelect,
  isValidTimezone,
  labelsOf,
  localParts,
  timeViolation,
  timezoneOf,
  toDay,
  toPerson,
  zonedToUtc,
} from './time-common.js';

type ConnectorRow = Prisma.TimeConnectorGetPayload<{
  include: { company: { select: { id: true; code: true; legalName: true } } };
}>;
type RunKind = ConnectorRun['kind'];

/** Pointage brut reçu d'une source (avant identification) */
export interface RawPunch {
  row: number;
  externalId: string | null;
  identifier: string | null;
  at: Date | null;
  direction: PunchDirection;
  deviceId: string | null;
}

const MAX_PULL_BYTES = 5 * 1024 * 1024;
const PULL_TIMEOUT_MS = 15_000;
const secretContext = (tenantId: string, id: string) => `time-connector:${tenantId}:${id}`;
const conflict = (e: unknown, message: string): never => {
  if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')
    throw new ConflictError(message);
  throw e;
};

// ---- Lecture des valeurs reçues ------------------------------------------------------------------
const OFFSET = /(Z|[+-]\d{2}:?\d{2})$/i;
/** Instant d'une date-heure : avec décalage tel quel ; sans décalage, dans le fuseau du connecteur */
export function parseInstant(value: string, tz: string): Date | null {
  const v = value.trim();
  if (OFFSET.test(v)) {
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const m = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(v);
  if (!m) return null;
  return zonedToUtc(m[1]!, Number(m[2]) * 60 + Number(m[3]), tz);
}

/** Date selon le format du connecteur → AAAA-MM-JJ */
export function parseDate(value: string, format: ConnectorMapping['dateFormat']): string | null {
  const v = value.trim();
  const ymd = (y: string, m: string, d: string) => {
    const s = `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
    const date = new Date(`${s}T00:00:00.000Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(s) ? s : null;
  };
  let m: RegExpExecArray | null;
  if (
    (format === 'ISO' || format === 'YYYY-MM-DD') &&
    (m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(v))
  )
    return ymd(m[1]!, m[2]!, m[3]!);
  if ((m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(v)))
    return format === 'MM/DD/YYYY' ? ymd(m[3]!, m[1]!, m[2]!) : ymd(m[3]!, m[2]!, m[1]!);
  return null;
}

export function directionOf(value: unknown, mapping: ConnectorMapping | null): PunchDirection {
  if (value === undefined || value === null || value === '') return 'UNKNOWN';
  const v = String(value).trim().toUpperCase();
  const inValues = (mapping?.inValues ?? ['IN']).map((x) => x.toUpperCase());
  const outValues = (mapping?.outValues ?? ['OUT']).map((x) => x.toUpperCase());
  if (v === 'IN' || inValues.includes(v)) return 'IN';
  if (v === 'OUT' || outValues.includes(v)) return 'OUT';
  return 'UNKNOWN';
}

/** Valeur d'un champ, chemin pointé (ex. employee.badge) */
const pick = (obj: unknown, path: string | null): unknown => {
  if (!path) return undefined;
  return path
    .split('.')
    .reduce<unknown>(
      (o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined),
      obj,
    );
};

/** Un enregistrement (ligne de fichier ou objet JSON) → pointage brut, selon la correspondance */
export function mapRecord(
  record: Record<string, unknown>,
  row: number,
  mapping: ConnectorMapping,
  tz: string,
): RawPunch {
  const text = (path: string | null) => {
    const v = pick(record, path);
    return v === undefined || v === null || v === '' ? null : String(v).trim();
  };
  let at: Date | null = null;
  const stamp = text(mapping.timestamp);
  if (stamp) at = parseInstant(stamp, tz);
  else {
    const date = text(mapping.date);
    const time = text(mapping.time);
    const day = date ? parseDate(date, mapping.dateFormat) : null;
    const hm = time ? /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(time) : null;
    if (day && hm && Number(hm[1]) < 24 && Number(hm[2]) < 60)
      at = zonedToUtc(day, Number(hm[1]) * 60 + Number(hm[2]), tz);
  }
  return {
    row,
    externalId: text(mapping.externalId),
    identifier: text(mapping.identifier),
    at,
    direction: directionOf(pick(record, mapping.direction), mapping),
    deviceId: text(mapping.device),
  };
}

/** Adresse privée, de bouclage ou de service (jamais interrogée sans autorisation) */
export function isPrivateAddress(ip: string): boolean {
  const v4 = ip.startsWith('::ffff:') ? ip.slice(7) : ip;
  if (isIP(v4) === 4) {
    const [a, b] = v4.split('.').map(Number) as [number, number];
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      a >= 224
    );
  }
  const l = ip.toLowerCase();
  return (
    l === '::1' || l === '::' || l.startsWith('fc') || l.startsWith('fd') || l.startsWith('fe80')
  );
}

/**
 * Connecteurs de systèmes de pointage (ADR-071) : envoi par API (clé du connecteur + signature
 * HMAC horodatée, JSON ou CSV), fichier déposé (simulation puis intégration), API REST
 * interrogée à intervalle régulier. Chaque réception est journalisée ; les pointages sont
 * dédoublonnés par connecteur, rattachés par badge ou matricule, puis les journées passées
 * concernées sont recalculées.
 */
@Injectable()
export class ConnectorsService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly box: SecretBox,
    private readonly capabilities: CapabilityService,
    private readonly attendance: AttendanceService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  private get ingestUrl() {
    return `${this.config.WEB_ORIGIN.replace(/\/$/, '')}/api/v1/time/ingest`;
  }

  private async toConnector(tx: TenantTransaction, c: ConnectorRow): Promise<TimeConnector> {
    const last = await tx.timeConnectorRun.findFirst({
      where: { connectorId: c.id },
      orderBy: { startedAt: 'desc' },
      select: { kind: true, status: true, startedAt: true },
    });
    return {
      id: c.id,
      code: c.code,
      labels: labelsOf(c.labels),
      type: c.type,
      identifier: c.identifier,
      company: c.company
        ? { id: c.company.id, code: c.company.code, labels: { fr: c.company.legalName } }
        : null,
      timezone: c.timezone,
      mapping: (c.mapping as ConnectorMapping | null) ?? null,
      pull: (c.pull as PullConfig | null) ?? null,
      hasSecret: !!c.secretEnc,
      hasIngestKey: !!c.ingestKeyHash,
      ingestUrl: c.type === 'PUSH_API' ? this.ingestUrl : null,
      isActive: c.isActive,
      lastRun: last
        ? { kind: last.kind, status: last.status, at: last.startedAt.toISOString() }
        : null,
      cursor: c.cursor?.toISOString() ?? null,
    };
  }

  private async load(tx: TenantTransaction, id: string): Promise<ConnectorRow> {
    const c = await tx.timeConnector.findUnique({
      where: { id },
      include: { company: { select: { id: true, code: true, legalName: true } } },
    });
    if (!c) throw new ResourceNotFoundError();
    return c;
  }

  // ---- Paramétrage -------------------------------------------------------------------------
  list(): Promise<TimeConnector[]> {
    return this.db.run(async (tx) => {
      const rows = await tx.timeConnector.findMany({
        include: { company: { select: { id: true, code: true, legalName: true } } },
        orderBy: { code: 'asc' },
      });
      const out: TimeConnector[] = [];
      for (const c of rows) out.push(await this.toConnector(tx, c));
      return out;
    });
  }

  get(id: string): Promise<TimeConnector> {
    return this.db.run(async (tx) => this.toConnector(tx, await this.load(tx, id)));
  }

  private async check(
    tx: TenantTransaction,
    v: { type: string; timezone: string; companyId: string | null; pull: PullConfig | null },
  ) {
    if (!isValidTimezone(v.timezone))
      throw timeViolation('CONNECTOR_CONFIG', `Unknown time zone: ${v.timezone}`, 400);
    if (
      v.companyId &&
      !(await tx.company.findUnique({ where: { id: v.companyId }, select: { id: true } }))
    )
      throw new ResourceNotFoundError('Unknown company.');
    if (v.pull) this.checkUrlSyntax(v.pull.url);
  }

  private checkUrlSyntax(url: string) {
    const u = new URL(url);
    const insecureOk = this.config.TIME_PULL_ALLOW_PRIVATE;
    if (u.protocol !== 'https:' && !(insecureOk && u.protocol === 'http:'))
      throw timeViolation('URL_NOT_ALLOWED', 'Only HTTPS addresses can be queried.', 400);
    if (u.username || u.password)
      throw timeViolation(
        'URL_NOT_ALLOWED',
        'Put credentials in the secret, not in the address.',
        400,
      );
  }

  create(input: z.output<typeof connectorInputSchema>): Promise<TimeConnector> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      await this.check(tx, input);
      const id = uuidv7();
      const c = await tx.timeConnector
        .create({
          data: {
            id,
            tenantId: actor.tenantId,
            code: input.code,
            labels: input.labels,
            type: input.type,
            identifier: input.identifier,
            companyId: input.companyId,
            timezone: input.timezone,
            mapping: (input.mapping ?? Prisma.DbNull) as Prisma.InputJsonValue,
            pull: (input.type === 'PULL_API' ? input.pull : null) ?? Prisma.DbNull,
            secretEnc: input.secret
              ? this.box.encrypt(input.secret, secretContext(actor.tenantId, id))
              : null,
            isActive: input.isActive,
            nextPullAt: input.type === 'PULL_API' ? new Date() : null,
            createdBy: actor.userId,
          },
          include: { company: { select: { id: true, code: true, legalName: true } } },
        })
        .catch((e: unknown) => conflict(e, 'A connector with this code already exists.'));
      await audit(
        tx,
        'time.connector_created',
        { type: 'time_connector', id },
        {
          code: input.code,
          type: input.type,
        },
      );
      return this.toConnector(tx, c);
    });
  }

  update(id: string, input: z.output<typeof updateConnectorSchema>): Promise<TimeConnector> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const c = await this.load(tx, id);
      const merged = {
        type: c.type,
        timezone: input.timezone ?? c.timezone,
        companyId: input.companyId === undefined ? c.companyId : input.companyId,
        pull: input.pull === undefined ? (c.pull as PullConfig | null) : input.pull,
      };
      const mapping = input.mapping === undefined ? c.mapping : input.mapping;
      if (c.type !== 'PUSH_API' && !mapping)
        throw timeViolation('CONNECTOR_CONFIG', 'A field mapping is required.', 400);
      if (c.type === 'PULL_API' && !merged.pull)
        throw timeViolation('CONNECTOR_CONFIG', 'The API address is required.', 400);
      await this.check(tx, merged);
      const updated = await tx.timeConnector.update({
        where: { id },
        data: {
          ...(input.labels && { labels: input.labels }),
          ...(input.identifier && { identifier: input.identifier }),
          companyId: merged.companyId,
          timezone: merged.timezone,
          ...(input.mapping !== undefined && {
            mapping: (input.mapping ?? Prisma.DbNull) as Prisma.InputJsonValue,
          }),
          ...(input.pull !== undefined &&
            c.type === 'PULL_API' && { pull: input.pull ?? Prisma.DbNull }),
          ...(input.secret !== undefined && {
            secretEnc: input.secret
              ? this.box.encrypt(input.secret, secretContext(actor.tenantId, id))
              : null,
          }),
          ...(input.isActive !== undefined && { isActive: input.isActive }),
        },
        include: { company: { select: { id: true, code: true, legalName: true } } },
      });
      await audit(
        tx,
        'time.connector_updated',
        { type: 'time_connector', id },
        {
          ...input,
          secret: input.secret === undefined ? undefined : '***',
        },
      );
      return this.toConnector(tx, updated);
    });
  }

  /** Clé d'envoi (affichée une seule fois) ; une nouvelle clé invalide la précédente */
  issueKey(id: string): Promise<{ key: string; ingestUrl: string }> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const c = await this.load(tx, id);
      if (c.type !== 'PUSH_API')
        throw timeViolation('CONNECTOR_TYPE', 'Only a push connector receives a key.', 409);
      const key = newTenantToken(actor.tenantId);
      await tx.timeConnector.update({
        where: { id },
        data: { ingestKeyHash: new Uint8Array(sha256(key)) },
      });
      await audit(tx, 'time.connector_key_issued', { type: 'time_connector', id }, {});
      return { key, ingestUrl: this.ingestUrl };
    });
  }

  runs(id: string): Promise<ConnectorRun[]> {
    return this.db.run(async (tx) => {
      await this.load(tx, id);
      const rows = await tx.timeConnectorRun.findMany({
        where: { connectorId: id },
        orderBy: { startedAt: 'desc' },
        take: 50,
      });
      return rows.map((r) => ({
        id: r.id,
        kind: r.kind,
        status: r.status,
        startedAt: r.startedAt.toISOString(),
        finishedAt: r.finishedAt?.toISOString() ?? null,
        received: r.received,
        accepted: r.accepted,
        duplicates: r.duplicates,
        rejected: r.rejected,
        error: r.error,
        fileName: r.fileName,
      }));
    });
  }

  // ---- Intégration des pointages -----------------------------------------------------------
  /** Rattachement des identifiants reçus aux contrats (badge actif ou matricule) */
  private async resolve(tx: TenantTransaction, c: ConnectorRow, identifiers: string[]) {
    const out = new Map<string, EmploymentRow | 'AMBIGUOUS'>();
    const unique = [...new Set(identifiers)];
    if (!unique.length) return out;
    if (c.identifier === 'BADGE') {
      const badges = await tx.timeBadge.findMany({
        where: { code: { in: unique, mode: 'insensitive' }, isActive: true },
        select: { code: true, employment: { select: employmentSelect() } },
      });
      for (const b of badges) out.set(b.code.toLowerCase(), b.employment);
    } else {
      const rows = await tx.employment.findMany({
        where: {
          employeeNumber: { in: unique, mode: 'insensitive' },
          ...(c.companyId && { companyId: c.companyId }),
        },
        select: employmentSelect(),
      });
      for (const e of rows) {
        const k = e.employeeNumber.toLowerCase();
        out.set(k, out.has(k) ? 'AMBIGUOUS' : e);
      }
    }
    return out;
  }

  /**
   * Contrôle, dédoublonnage et enregistrement d'un lot ; en simulation, rien n'est écrit sauf
   * le journal. Les journées passées concernées sont recalculées.
   */
  async integrate(
    tx: TenantTransaction,
    c: ConnectorRow,
    raw: RawPunch[],
    opts: { kind: RunKind; simulate: boolean; fileName?: string | null; createdBy?: string | null },
  ): Promise<IngestResult> {
    const resolved = await this.resolve(
      tx,
      c,
      raw.map((r) => r.identifier).filter((v): v is string => !!v),
    );
    const rejected: IngestResult['rejected'] = [];
    const rows: Prisma.TimePunchCreateManyInput[] = [];
    const touched = new Map<string, { e: EmploymentRow; dates: Set<string> }>();
    const runId = uuidv7();
    const horizon = Date.now() + 5 * 60_000;
    const seen = new Set<string>();
    let inBatch = 0;
    for (const r of raw) {
      if (!r.identifier) {
        rejected.push({ row: r.row, reason: 'IDENTIFIER_MISSING' });
        continue;
      }
      if (!r.at) {
        rejected.push({ row: r.row, reason: 'INVALID_TIMESTAMP' });
        continue;
      }
      if (r.at.getTime() > horizon) {
        rejected.push({ row: r.row, reason: 'FUTURE_TIMESTAMP' });
        continue;
      }
      const e = resolved.get(r.identifier.toLowerCase());
      if (!e) {
        rejected.push({ row: r.row, reason: 'UNKNOWN_IDENTIFIER' });
        continue;
      }
      if (e === 'AMBIGUOUS') {
        rejected.push({ row: r.row, reason: 'AMBIGUOUS_IDENTIFIER' });
        continue;
      }
      const local = localParts(r.at, timezoneOf(e));
      if (!employedOn(e, local.date)) {
        rejected.push({ row: r.row, reason: 'NOT_EMPLOYED' });
        continue;
      }
      const dedupKey = r.externalId
        ? `x:${r.externalId}`
        : `h:${sha256(`${e.id}|${r.at.toISOString()}|${r.direction}`).toString('hex').slice(0, 32)}`;
      if (seen.has(dedupKey)) {
        inBatch++;
        continue;
      }
      seen.add(dedupKey);
      rows.push({
        tenantId: c.tenantId,
        employmentId: e.id,
        at: r.at,
        localDate: toDay(local.date),
        localMinutes: local.minutes,
        direction: r.direction,
        source: 'CONNECTOR',
        connectorId: c.id,
        runId,
        dedupKey,
        deviceId: r.deviceId,
        createdBy: opts.createdBy ?? null,
      });
      const t = touched.get(e.id) ?? { e, dates: new Set<string>() };
      t.dates.add(local.date);
      touched.set(e.id, t);
    }
    let accepted = 0;
    if (opts.simulate) {
      const existing = await tx.timePunch.count({
        where: { connectorId: c.id, dedupKey: { in: rows.map((x) => x.dedupKey!) } },
      });
      accepted = rows.length - existing;
    }
    const status = opts.simulate
      ? 'SIMULATED'
      : rejected.length && !rows.length
        ? 'FAILED'
        : rejected.length
          ? 'PARTIAL'
          : 'SUCCESS';
    await tx.timeConnectorRun.create({
      data: {
        id: runId,
        tenantId: c.tenantId,
        connectorId: c.id,
        kind: opts.kind,
        status,
        received: raw.length,
        rejected: rejected.length,
        fileName: opts.fileName ?? null,
        details: rejected.slice(0, 50) as unknown as Prisma.InputJsonValue,
        createdBy: opts.createdBy ?? null,
      },
    });
    if (!opts.simulate && rows.length) {
      accepted = (await tx.timePunch.createMany({ data: rows, skipDuplicates: true })).count;
      for (const { e, dates } of touched.values())
        await this.attendance.recompute(tx, e, [...dates]);
    }
    const duplicates = rows.length - accepted + inBatch;
    await tx.timeConnectorRun.update({
      where: { id: runId },
      data: { accepted, duplicates, finishedAt: new Date() },
    });
    return { runId, received: raw.length, accepted, duplicates, rejected };
  }

  private failRun(
    tx: TenantTransaction,
    c: ConnectorRow,
    kind: RunKind,
    error: string,
    createdBy?: string | null,
  ) {
    return tx.timeConnectorRun.create({
      data: {
        tenantId: c.tenantId,
        connectorId: c.id,
        kind,
        status: 'FAILED',
        error: error.slice(0, 500),
        finishedAt: new Date(),
        createdBy: createdBy ?? null,
      },
    });
  }

  /** Lignes d'un fichier (CSV / XLSX), colonnes selon la correspondance (insensible à la casse) */
  private async fileRecords(bytes: Buffer, mapping: ConnectorMapping) {
    const table = await readTable(bytes);
    const [header, ...body] = table;
    if (!header?.length)
      throw timeViolation('CONNECTOR_CONFIG', 'The file has no header row.', 400);
    const keys = header.map(normalizeHeader);
    const wanted = [mapping.identifier, mapping.timestamp, mapping.date, mapping.time]
      .filter((v): v is string => !!v)
      .map(normalizeHeader);
    const missing = wanted.filter((k) => !keys.includes(k));
    if (missing.length)
      throw timeViolation('CONNECTOR_CONFIG', `Missing columns: ${missing.join(', ')}`, 400);
    if (body.length > 20_000) throw timeViolation('CONNECTOR_CONFIG', 'At most 20,000 rows.', 400);
    const normalized: ConnectorMapping = {
      ...mapping,
      externalId: mapping.externalId && normalizeHeader(mapping.externalId),
      identifier: normalizeHeader(mapping.identifier),
      timestamp: mapping.timestamp && normalizeHeader(mapping.timestamp),
      date: mapping.date && normalizeHeader(mapping.date),
      time: mapping.time && normalizeHeader(mapping.time),
      direction: mapping.direction && normalizeHeader(mapping.direction),
      device: mapping.device && normalizeHeader(mapping.device),
    };
    const records = body
      .map((cells, i) => ({ cells, row: i + 2 }))
      .filter(({ cells }) => cells.some((v) => v.trim()))
      .map(({ cells, row }) => ({
        row,
        record: Object.fromEntries(keys.map((k, i) => [k, cells[i] ?? ''])) as Record<
          string,
          unknown
        >,
      }));
    return { records, mapping: normalized };
  }

  /** Fichier déposé dans l'application (simulation par défaut) */
  uploadFile(
    id: string,
    bytes: Buffer,
    fileName: string | undefined,
    simulate: boolean,
  ): Promise<IngestResult> {
    const actor = currentTenantActor();
    return this.db.run(
      async (tx) => {
        const c = await this.load(tx, id);
        if (!c.isActive)
          throw timeViolation('CONNECTOR_INACTIVE', 'This connector is inactive.', 409);
        const mapping = c.mapping as ConnectorMapping | null;
        if (!mapping)
          throw timeViolation('CONNECTOR_CONFIG', 'This connector has no field mapping.', 400);
        const { records, mapping: m } = await this.fileRecords(bytes, mapping);
        const result = await this.integrate(
          tx,
          c,
          records.map((r) => mapRecord(r.record, r.row, m, c.timezone)),
          { kind: 'FILE', simulate, fileName: fileName ?? null, createdBy: actor.userId },
        );
        await audit(
          tx,
          simulate ? 'time.connector_file_simulated' : 'time.connector_file_imported',
          {
            type: 'time_connector',
            id,
          },
          { fileName, received: result.received, accepted: result.accepted },
        );
        return result;
      },
      { timeoutMs: 120_000 },
    );
  }

  /**
   * Envoi par le système de pointage (route publique) : `Authorization: Bearer <clé>`,
   * `X-GHR-Timestamp` (secondes Unix) et `X-GHR-Signature: sha256=<HMAC-SHA256(clé,
   * "<horodatage>.<corps>")>`. Toute anomalie d'authentification répond 401 sans détail.
   */
  async ingest(input: {
    authorization: string | undefined;
    timestamp: string | undefined;
    signature: string | undefined;
    contentType: string | undefined;
    rawBody: Buffer | undefined;
    body: unknown;
  }): Promise<IngestResult> {
    const denied = () =>
      new UnauthenticatedError(ErrorCode.UNAUTHENTICATED, 'Invalid connector credentials.');
    const key = /^Bearer\s+(\S+)$/i.exec(input.authorization ?? '')?.[1];
    const tenantId = tenantOfToken(key);
    if (!key || !tenantId || !input.rawBody) throw denied();
    const ts = Number(input.timestamp);
    if (
      !Number.isInteger(ts) ||
      Math.abs(Date.now() / 1000 - ts) > INGEST_SIGNATURE_TOLERANCE_SECONDS
    )
      throw denied();
    const expected = createHmac('sha256', key).update(`${ts}.`).update(input.rawBody).digest();
    const given = /^sha256=([0-9a-f]{64})$/i.exec(input.signature ?? '')?.[1];
    if (!given || !timingSafeEqual(Buffer.from(given, 'hex'), expected)) throw denied();
    if (!(await this.capabilities.modules(tenantId)).has('time'))
      throw new DomainError(ErrorCode.MODULE_DISABLED, 403, 'The time module is not enabled.');
    const context = RequestContext.get();
    return RequestContext.run(
      {
        requestId: context?.requestId ?? randomUUID(),
        ...(context?.ip && { ip: context.ip }),
        tenantId,
      },
      () =>
        this.db.run(
          async (tx) => {
            const c = await tx.timeConnector.findUnique({
              where: { ingestKeyHash: new Uint8Array(sha256(key)) },
              include: { company: { select: { id: true, code: true, legalName: true } } },
            });
            if (!c || c.tenantId !== tenantId || c.type !== 'PUSH_API') throw denied();
            if (!c.isActive)
              throw timeViolation('CONNECTOR_INACTIVE', 'This connector is inactive.', 409);
            let raw: RawPunch[];
            if (/^text\/(csv|plain)/i.test(input.contentType ?? '')) {
              const mapping = c.mapping as ConnectorMapping | null;
              if (!mapping)
                throw timeViolation('CONNECTOR_CONFIG', 'CSV requires a field mapping.', 400);
              const { records, mapping: m } = await this.fileRecords(input.rawBody!, mapping);
              raw = records.map((r) => mapRecord(r.record, r.row, m, c.timezone));
            } else {
              const parsed = ingestPunchesSchema.safeParse(input.body);
              if (!parsed.success)
                throw timeViolation(
                  'CONNECTOR_CONFIG',
                  parsed.error.issues[0]?.message ?? 'Invalid body.',
                  400,
                );
              raw = parsed.data.punches.map((p: IngestPunch, i) => ({
                row: i + 1,
                externalId: p.externalId ?? null,
                identifier: (c.identifier === 'BADGE' ? p.badge : p.employeeNumber) ?? null,
                at: parseInstant(p.at, c.timezone),
                direction: p.direction ?? 'UNKNOWN',
                deviceId: p.deviceId ?? null,
              }));
            }
            return this.integrate(tx, c, raw, { kind: 'PUSH', simulate: false });
          },
          { timeoutMs: 120_000 },
        ),
    );
  }

  // ---- Interrogation planifiée ------------------------------------------------------------
  /** Adresse interrogeable : HTTPS, jamais vers un réseau interne (sauf autorisation explicite) */
  private async assertReachable(url: string) {
    this.checkUrlSyntax(url);
    if (this.config.TIME_PULL_ALLOW_PRIVATE) return;
    const host = new URL(url).hostname.replace(/^\[|\]$/g, '');
    const addresses = isIP(host) ? [{ address: host }] : await lookup(host, { all: true });
    if (!addresses.length || addresses.some((a) => isPrivateAddress(a.address)))
      throw timeViolation('URL_NOT_ALLOWED', 'This address points to an internal network.', 400);
  }

  private async fetchPage(c: ConnectorRow, pull: PullConfig): Promise<unknown[]> {
    await this.assertReachable(pull.url);
    const url = new URL(pull.url);
    if (pull.sinceParam && c.cursor) url.searchParams.set(pull.sinceParam, c.cursor.toISOString());
    const headers: Record<string, string> = { Accept: 'application/json' };
    const secret = c.secretEnc
      ? this.box.decrypt(c.secretEnc, secretContext(c.tenantId, c.id))
      : null;
    if (pull.authType === 'BEARER' && secret) headers['Authorization'] = `Bearer ${secret}`;
    if (pull.authType === 'BASIC' && secret)
      headers['Authorization'] =
        `Basic ${Buffer.from(`${pull.username ?? ''}:${secret}`).toString('base64')}`;
    if (pull.authType === 'API_KEY' && secret) headers[pull.headerName ?? 'X-API-Key'] = secret;
    const res = await fetch(url, {
      headers,
      redirect: 'manual',
      signal: AbortSignal.timeout(PULL_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text();
    if (text.length > MAX_PULL_BYTES) throw new Error('Response too large');
    const json: unknown = JSON.parse(text);
    const list = pull.arrayPath ? pick(json, pull.arrayPath) : json;
    if (!Array.isArray(list)) throw new Error('The response does not contain a list of punches');
    if (list.length > 20_000) throw new Error('Too many punches in one response');
    return list;
  }

  /** Interroge l'API d'un connecteur (TEST : simulation, rien n'est enregistré) */
  async pull(
    connectorId: string,
    kind: 'PULL' | 'TEST',
    createdBy: string | null = null,
  ): Promise<IngestResult> {
    // L'échec est journalisé dans sa propre transaction, puis signalé
    const outcome = await this.db.run<IngestResult | { failed: string }>(
      async (tx) => {
        const c = await this.load(tx, connectorId);
        if (c.type !== 'PULL_API')
          throw timeViolation('CONNECTOR_TYPE', 'This connector does not query an API.', 409);
        if (!c.isActive && kind === 'PULL')
          throw timeViolation('CONNECTOR_INACTIVE', 'This connector is inactive.', 409);
        const pull = c.pull as PullConfig;
        const mapping = c.mapping as ConnectorMapping;
        let list: unknown[];
        try {
          list = await this.fetchPage(c, pull);
        } catch (e) {
          if (e instanceof DomainError) throw e;
          const message = e instanceof Error ? e.message : String(e);
          await this.failRun(tx, c, kind, message, createdBy);
          if (kind === 'PULL')
            await tx.timeConnector.update({
              where: { id: c.id },
              data: {
                nextPullAt: new Date(Date.now() + pull.intervalMinutes * 60_000),
                leaseUntil: null,
                leaseOwner: null,
              },
            });
          return { failed: message };
        }
        const raw = list.map((item, i) =>
          mapRecord((item ?? {}) as Record<string, unknown>, i + 1, mapping, c.timezone),
        );
        const result = await this.integrate(tx, c, raw, {
          kind,
          simulate: kind === 'TEST',
          createdBy,
        });
        if (kind === 'PULL') {
          const latest = raw.reduce<Date | null>(
            (m, r) => (r.at && (!m || r.at > m) ? r.at : m),
            c.cursor,
          );
          await tx.timeConnector.update({
            where: { id: c.id },
            data: {
              cursor: latest,
              nextPullAt: new Date(Date.now() + pull.intervalMinutes * 60_000),
              leaseUntil: null,
              leaseOwner: null,
            },
          });
        }
        return result;
      },
      { timeoutMs: 120_000 },
    );
    if ('failed' in outcome)
      throw timeViolation('PULL_FAILED', `The API could not be read: ${outcome.failed}`, 502);
    return outcome;
  }

  /** Connecteurs à interroger (bail : un seul traitement à la fois) */
  async claimDue(owner: string): Promise<string[]> {
    return this.db.run(async (tx) => {
      const now = new Date();
      const due = await tx.timeConnector.findMany({
        where: {
          type: 'PULL_API',
          isActive: true,
          nextPullAt: { lte: now },
          OR: [{ leaseUntil: null }, { leaseUntil: { lt: now } }],
        },
        select: { id: true },
        take: 20,
      });
      const claimed: string[] = [];
      for (const { id } of due) {
        const r = await tx.timeConnector.updateMany({
          where: { id, OR: [{ leaseUntil: null }, { leaseUntil: { lt: now } }] },
          data: { leaseUntil: new Date(now.getTime() + 5 * 60_000), leaseOwner: owner },
        });
        if (r.count) claimed.push(id);
      }
      return claimed;
    });
  }

  // ---- Badges -------------------------------------------------------------------------------
  badges(employmentId?: string): Promise<Badge[]> {
    return this.db.run(async (tx) => {
      const rows = await tx.timeBadge.findMany({
        where: employmentId ? { employmentId } : { isActive: true },
        include: { employment: { select: employmentSelect() } },
        orderBy: { createdAt: 'desc' },
        take: 1000,
      });
      return rows.map((b) => ({
        id: b.id,
        person: toPerson(b.employment),
        code: b.code,
        isActive: b.isActive,
        createdAt: b.createdAt.toISOString(),
      }));
    });
  }

  addBadge(input: z.output<typeof badgeInputSchema>): Promise<Badge[]> {
    const actor = currentTenantActor();
    return this.db
      .run(async (tx) => {
        const e = await tx.employment.findUnique({
          where: { id: input.employmentId },
          select: { id: true },
        });
        if (!e) throw new ResourceNotFoundError('Unknown employment.');
        const b = await tx.timeBadge
          .create({
            data: {
              tenantId: actor.tenantId,
              employmentId: input.employmentId,
              code: input.code,
              createdBy: actor.userId,
            },
          })
          .catch((err: unknown) => {
            if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002')
              throw timeViolation('BADGE_TAKEN', 'This badge is already assigned.', 409);
            throw err;
          });
        await audit(tx, 'time.badge_added', { type: 'time_badge', id: b.id }, input);
      })
      .then(() => this.badges(input.employmentId));
  }

  deactivateBadge(id: string): Promise<Badge[]> {
    return this.db
      .run(async (tx) => {
        const b = await tx.timeBadge.findUnique({ where: { id } });
        if (!b) throw new ResourceNotFoundError();
        await tx.timeBadge.update({
          where: { id },
          data: { isActive: false, deactivatedAt: new Date() },
        });
        await audit(tx, 'time.badge_deactivated', { type: 'time_badge', id }, {});
        return b.employmentId;
      })
      .then((employmentId) => this.badges(employmentId));
  }
}
