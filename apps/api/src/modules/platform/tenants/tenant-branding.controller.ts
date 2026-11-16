import { brandingSchema, updateBrandingSchema } from '@ghr/contracts';
import { setTenantContext } from '@ghr/database';
import { Body, Controller, Delete, Get, Injectable, Param, Put, Req, Res } from '@nestjs/common';
import {
  ApiBody,
  ApiConsumes,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiTags,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { PlatformAccess } from '../../../core/auth/access.decorators.js';
import { PlatformPrismaService } from '../../../core/database/platform-prisma.service.js';
import { ResourceNotFoundError } from '../../../core/errors/domain-error.js';
import { binaryBody, rawBody } from '../../../core/files/raw-body.js';
import { openApiSchema } from '../../../core/openapi/zod-openapi.js';
import { brandingWrites, processLogo, sendLogo, toBranding } from '../../branding/index.js';
import { PlatformAuditService } from '../shared/platform-audit.service.js';
import { recordTenantAudit } from '../shared/tenant-audit.js';

const uuid = { schema: z.uuid() };
const ok = { schema: openApiSchema(brandingSchema) };

/**
 * Identité visuelle d'un client par le SuperAdmin (ADR-061) : mêmes règles que dans l'espace
 * client (logo ré-encodé, couleur #rrggbb) ; tracée au journal de la plateforme ET au journal
 * du client (acteur SYSTEM, compte plateforme indiqué).
 */
@Injectable()
export class PlatformBrandingService {
  constructor(
    private readonly db: PlatformPrismaService,
    private readonly audit: PlatformAuditService,
  ) {}

  private async inTenant<T>(
    tenantId: string,
    fn: (
      tx: Parameters<Parameters<PlatformPrismaService['client']['$transaction']>[0]>[0],
    ) => Promise<T>,
  ): Promise<T> {
    const tenant = await this.db.client.tenant.findUnique({ where: { id: tenantId } });
    if (!tenant) throw new ResourceNotFoundError();
    return this.db.client.$transaction(async (tx) => {
      await setTenantContext(tx, { tenantId });
      return fn(tx);
    });
  }

  get(tenantId: string) {
    return this.inTenant(tenantId, async (tx) =>
      toBranding(
        await tx.tenantBranding.findUnique({
          where: { tenantId },
          select: { primaryColor: true, logoVersion: true },
        }),
      ),
    );
  }

  setColor(tenantId: string, primaryColor: string | null) {
    return this.inTenant(tenantId, async (tx) => {
      const row = await brandingWrites.color(tx, tenantId, primaryColor, null);
      await this.trace(tx, tenantId, 'branding.color_updated', { primaryColor });
      return toBranding(row);
    });
  }

  setLogo(tenantId: string, bytes: Buffer | null) {
    const png = bytes ? processLogo(bytes) : null;
    return this.inTenant(tenantId, async (tx) => {
      const row = await brandingWrites.logo(tx, tenantId, png, null);
      await this.trace(
        tx,
        tenantId,
        png ? 'branding.logo_updated' : 'branding.logo_removed',
        png ? { size: png.length } : {},
      );
      return toBranding(row);
    });
  }

  logo(tenantId: string) {
    return this.inTenant(tenantId, async (tx) => {
      const row = await tx.tenantBranding.findUnique({
        where: { tenantId },
        select: { logo: true, logoVersion: true },
      });
      if (!row?.logo || !row.logoVersion) throw new ResourceNotFoundError();
      return { bytes: Buffer.from(row.logo), version: row.logoVersion };
    });
  }

  private async trace(
    tx: Parameters<Parameters<PlatformPrismaService['client']['$transaction']>[0]>[0],
    tenantId: string,
    action: string,
    after: object,
  ) {
    await this.audit.record(
      {
        action: `tenant.${action}`,
        outcome: 'SUCCESS',
        entityType: 'tenant',
        entityId: tenantId,
        tenantId,
      },
      tx,
    );
    await recordTenantAudit(tx, {
      tenantId,
      action,
      entityType: 'tenant',
      entityId: tenantId,
      after,
    });
  }
}

@ApiTags('platform')
@Controller({ path: 'platform/tenants' })
export class PlatformBrandingController {
  constructor(private readonly branding: PlatformBrandingService) {}

  @Get(':id/branding')
  @PlatformAccess()
  @ApiOkResponse(ok)
  get(@Param('id', uuid) id: string) {
    return this.branding.get(id);
  }

  @Put(':id/branding')
  @PlatformAccess('SUPERADMIN')
  @ApiOperation({ summary: 'Couleur principale d’un client (#rrggbb ; null : plateforme)' })
  @ApiOkResponse(ok)
  setColor(
    @Param('id', uuid) id: string,
    @Body({ schema: updateBrandingSchema }) body: z.infer<typeof updateBrandingSchema>,
  ) {
    return this.branding.setColor(id, body.primaryColor);
  }

  @Put(':id/branding/logo')
  @PlatformAccess('SUPERADMIN')
  @ApiOperation({ summary: 'Logo d’un client (PNG ou JPEG, 2 Mo au plus ; ré-encodé)' })
  @ApiConsumes('application/octet-stream')
  @ApiBody(binaryBody)
  @ApiOkResponse(ok)
  setLogo(@Param('id', uuid) id: string, @Req() req: Request) {
    return this.branding.setLogo(id, rawBody(req));
  }

  @Delete(':id/branding/logo')
  @PlatformAccess('SUPERADMIN')
  @ApiOkResponse(ok)
  removeLogo(@Param('id', uuid) id: string) {
    return this.branding.setLogo(id, null);
  }

  @Get(':id/branding/logo')
  @PlatformAccess()
  @ApiProduces('image/png')
  async logo(@Param('id', uuid) id: string, @Res({ passthrough: true }) res: Response) {
    return sendLogo(res, await this.branding.logo(id), 'private, max-age=60');
  }
}
