import { BRANDING_LIMITS, type Branding } from '@ghr/contracts';
import { runInTenantContext, type TenantTransaction } from '@ghr/database';
import { Injectable } from '@nestjs/common';
import { v7 as uuidv7 } from 'uuid';
import { recordUserAudit } from '../../core/audit/tenant-audit.js';
import { currentTenantActor } from '../../core/authorization/tenant-actor.js';
import { PrismaService } from '../../core/database/prisma.service.js';
import { TenantDatabase } from '../../core/database/tenant-database.js';
import { ResourceNotFoundError } from '../../core/errors/domain-error.js';
import { FileRejectedError, detectType } from '../../core/files/file-inspection.js';
import { reencodeLogo } from '../../core/files/photo.js';

export interface BrandingRow {
  primaryColor: string | null;
  logoVersion: string | null;
}

export interface LogoFile {
  bytes: Buffer;
  version: string;
}

export const toBranding = (row: BrandingRow | null): Branding => ({
  primaryColor: row?.primaryColor ?? null,
  logoVersion: row?.logoVersion ?? null,
});

/**
 * Logo reçu : PNG ou JPEG réel (signature), taille bornée, ré-encodé en PNG à partir des
 * seuls pixels (ADR-061) ; aucun contenu d'origine n'est conservé.
 */
export function processLogo(bytes: Buffer): Buffer {
  if (bytes.length === 0 || bytes.length > BRANDING_LIMITS.logoInputMaxBytes) {
    throw new FileRejectedError(
      `The logo must be a non-empty image of at most ${BRANDING_LIMITS.logoInputMaxBytes / 1024 / 1024} MB.`,
    );
  }
  const type = detectType(bytes);
  if (type !== 'image/png' && type !== 'image/jpeg') {
    throw new FileRejectedError('The logo must be a PNG or JPEG image.');
  }
  return reencodeLogo(bytes, type, BRANDING_LIMITS.logoMaxSide);
}

/** Écritures communes (client ou SuperAdmin), dans une transaction sous contexte du tenant */
export const brandingWrites: {
  color: (
    tx: TenantTransaction,
    tenantId: string,
    primaryColor: string | null,
    by: string | null,
  ) => Promise<BrandingRow>;
  logo: (
    tx: TenantTransaction,
    tenantId: string,
    png: Buffer | null,
    by: string | null,
  ) => Promise<BrandingRow>;
} = {
  color: (
    tx: TenantTransaction,
    tenantId: string,
    primaryColor: string | null,
    by: string | null,
  ) =>
    tx.tenantBranding.upsert({
      where: { tenantId },
      create: { tenantId, primaryColor, updatedBy: by },
      update: { primaryColor, updatedBy: by },
      select: { primaryColor: true, logoVersion: true },
    }),
  logo: (tx: TenantTransaction, tenantId: string, png: Buffer | null, by: string | null) => {
    const data = png
      ? { logo: new Uint8Array(png), logoMime: 'image/png', logoVersion: uuidv7(), updatedBy: by }
      : { logo: null, logoMime: null, logoVersion: null, updatedBy: by };
    return tx.tenantBranding.upsert({
      where: { tenantId },
      create: { tenantId, ...data },
      update: data,
      select: { primaryColor: true, logoVersion: true },
    });
  },
};

/**
 * Identité visuelle du client (ADR-061) : couleur principale et logo, modifiables par le
 * détenteur de `tenant.branding:manage` (et par le SuperAdmin, module plateforme), lisibles par
 * tout utilisateur du client et, sans connexion, par la page de connexion du client.
 */
@Injectable()
export class BrandingService {
  constructor(
    private readonly db: TenantDatabase,
    private readonly prisma: PrismaService,
  ) {}

  get(): Promise<Branding> {
    return this.db.run(async (tx) =>
      toBranding(
        await tx.tenantBranding.findUnique({
          where: { tenantId: currentTenantActor().tenantId },
          select: { primaryColor: true, logoVersion: true },
        }),
      ),
    );
  }

  setColor(primaryColor: string | null): Promise<Branding> {
    const actor = currentTenantActor();
    return this.db.run(async (tx) => {
      const before = await tx.tenantBranding.findUnique({
        where: { tenantId: actor.tenantId },
        select: { primaryColor: true },
      });
      const row = await brandingWrites.color(tx, actor.tenantId, primaryColor, actor.userId);
      await recordUserAudit(tx, actor.tenantId, {
        module: 'core',
        action: 'branding.color_updated',
        entityType: 'tenant',
        entityId: actor.tenantId,
        before: { primaryColor: before?.primaryColor ?? null },
        after: { primaryColor },
      });
      return toBranding(row);
    });
  }

  setLogo(bytes: Buffer | null): Promise<Branding> {
    const actor = currentTenantActor();
    // Contrôle et ré-encodage HORS transaction (calcul) ; rien n'est écrit si l'image est refusée
    const png = bytes ? processLogo(bytes) : null;
    return this.db.run(async (tx) => {
      const row = await brandingWrites.logo(tx, actor.tenantId, png, actor.userId);
      await recordUserAudit(tx, actor.tenantId, {
        module: 'core',
        action: png ? 'branding.logo_updated' : 'branding.logo_removed',
        entityType: 'tenant',
        entityId: actor.tenantId,
        after: png ? { size: png.length, logoVersion: row.logoVersion } : null,
      });
      return toBranding(row);
    });
  }

  logo(): Promise<LogoFile> {
    return this.db.run(async (tx) => {
      const row = await tx.tenantBranding.findUnique({
        where: { tenantId: currentTenantActor().tenantId },
        select: { logo: true, logoVersion: true },
      });
      if (!row?.logo || !row.logoVersion) throw new ResourceNotFoundError();
      return { bytes: Buffer.from(row.logo), version: row.logoVersion };
    });
  }

  // ---- Page de connexion (sans authentification) -------------------------------------
  /** Client ACTIF par son identifiant ; inconnu ou non actif : identité de la plateforme */
  private async activeTenant(slug: string): Promise<string | null> {
    const tenant = await this.prisma.client.tenant.findFirst({
      where: { slug, status: 'ACTIVE' },
      select: { id: true },
    });
    return tenant?.id ?? null;
  }

  async publicBranding(slug: string): Promise<Branding> {
    const tenantId = await this.activeTenant(slug);
    if (!tenantId) return toBranding(null);
    return runInTenantContext(this.prisma.client, { tenantId }, async (tx) =>
      toBranding(
        await tx.tenantBranding.findUnique({
          where: { tenantId },
          select: { primaryColor: true, logoVersion: true },
        }),
      ),
    );
  }

  async publicLogo(slug: string): Promise<LogoFile> {
    const tenantId = await this.activeTenant(slug);
    if (!tenantId) throw new ResourceNotFoundError();
    const row = await runInTenantContext(this.prisma.client, { tenantId }, (tx) =>
      tx.tenantBranding.findUnique({
        where: { tenantId },
        select: { logo: true, logoVersion: true },
      }),
    );
    if (!row?.logo || !row.logoVersion) throw new ResourceNotFoundError();
    return { bytes: Buffer.from(row.logo), version: row.logoVersion };
  }
}
