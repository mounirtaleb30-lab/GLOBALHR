import {
  type MailServerTestFailure,
  type PlatformMailServer,
  platformMailServerSchema,
} from '@ghr/contracts';
import { setTenantContext } from '@ghr/database';
import { Controller, Get, Injectable, Param } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { PlatformAccess } from '../../../core/auth/access.decorators.js';
import { PlatformPrismaService } from '../../../core/database/platform-prisma.service.js';
import { ResourceNotFoundError } from '../../../core/errors/domain-error.js';
import { openApiSchema } from '../../../core/openapi/zod-openapi.js';

/**
 * État du serveur d'envoi d'un client, vu par le SuperAdmin (ADR-084) : LECTURE SEULE et sans
 * identifiant ni mot de passe (le rôle ghr_platform n'a accès qu'à ces colonnes). Le réglage
 * appartient au client : la plateforme ne détient pas ses clés de données.
 */
@Injectable()
export class PlatformMailServerService {
  constructor(private readonly db: PlatformPrismaService) {}

  async get(tenantId: string): Promise<PlatformMailServer> {
    const tenant = await this.db.client.tenant.findUnique({
      where: { id: tenantId },
      select: { id: true },
    });
    if (!tenant) throw new ResourceNotFoundError();
    const row = await this.db.client.$transaction(async (tx) => {
      await setTenantContext(tx, { tenantId });
      return tx.tenantMailServer.findUnique({
        where: { tenantId },
        select: {
          enabled: true,
          host: true,
          fromAddress: true,
          lastTestAt: true,
          lastTestOk: true,
          lastTestCode: true,
          lastTestInfo: true,
        },
      });
    });
    return {
      configured: !!row,
      enabled: row?.enabled ?? false,
      host: row?.host ?? null,
      fromAddress: row?.fromAddress ?? null,
      lastTest: row?.lastTestAt
        ? {
            at: row.lastTestAt.toISOString(),
            ok: !!row.lastTestOk,
            failure: (row.lastTestCode as MailServerTestFailure | null) ?? null,
            detail: row.lastTestInfo,
          }
        : null,
    };
  }
}

@ApiTags('platform')
@Controller({ path: 'platform/tenants' })
export class PlatformMailServerController {
  constructor(private readonly servers: PlatformMailServerService) {}

  @Get(':id/mail-server')
  @PlatformAccess()
  @ApiOperation({ summary: 'Serveur d’envoi du client : état seulement (aucun identifiant)' })
  @ApiOkResponse({ schema: openApiSchema(platformMailServerSchema) })
  get(@Param('id', { schema: z.uuid() }) id: string) {
    return this.servers.get(id);
  }
}
