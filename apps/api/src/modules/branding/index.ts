import { brandingSchema, updateBrandingSchema } from '@ghr/contracts';
import {
  Body,
  Controller,
  Delete,
  Get,
  Module,
  Param,
  Put,
  Req,
  Res,
  StreamableFile,
} from '@nestjs/common';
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
import { Public, TenantAccess } from '../../core/auth/access.decorators.js';
import { binaryBody, rawBody } from '../../core/files/raw-body.js';
import { openApiSchema } from '../../core/openapi/zod-openapi.js';
import { BrandingService, type LogoFile } from './branding.service.js';

const ok = { schema: openApiSchema(brandingSchema) };
const slugParam = { schema: z.string().regex(/^[a-z0-9][a-z0-9-]{1,62}$/) };

/** Image du logo : type fixe (ré-encodé), aucun rendu actif, mise en cache courte */
export function sendLogo(res: Response, file: LogoFile, cache: string): StreamableFile {
  res.setHeader('Content-Type', 'image/png');
  res.setHeader('Cache-Control', cache);
  res.setHeader('ETag', `"${file.version}"`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  return new StreamableFile(file.bytes, { length: file.bytes.length });
}

/** Identité visuelle de l'espace client (ADR-061) */
@ApiTags('branding')
@Controller({ path: 'branding' })
export class BrandingController {
  constructor(private readonly branding: BrandingService) {}

  @Get()
  @TenantAccess()
  @ApiOkResponse(ok)
  get() {
    return this.branding.get();
  }

  @Put()
  @TenantAccess('tenant.branding:manage')
  @ApiOperation({ summary: 'Couleur principale (#rrggbb) ; null : couleur de la plateforme' })
  @ApiOkResponse(ok)
  setColor(@Body({ schema: updateBrandingSchema }) body: z.infer<typeof updateBrandingSchema>) {
    return this.branding.setColor(body.primaryColor);
  }

  @Put('logo')
  @TenantAccess('tenant.branding:manage')
  @ApiOperation({
    summary:
      'Logo (PNG ou JPEG, 2 Mo au plus) : ré-encodé en PNG, 512 px au plus, transparence conservée',
  })
  @ApiConsumes('application/octet-stream')
  @ApiBody(binaryBody)
  @ApiOkResponse(ok)
  setLogo(@Req() req: Request) {
    return this.branding.setLogo(rawBody(req));
  }

  @Delete('logo')
  @TenantAccess('tenant.branding:manage')
  @ApiOkResponse(ok)
  removeLogo() {
    return this.branding.setLogo(null);
  }

  @Get('logo')
  @TenantAccess()
  @ApiProduces('image/png')
  async logo(@Res({ passthrough: true }) res: Response) {
    return sendLogo(res, await this.branding.logo(), 'private, max-age=300');
  }
}

/** Page de connexion d'un client : identité visuelle sans authentification */
@ApiTags('branding')
@Controller({ path: 'public/tenants' })
export class PublicBrandingController {
  constructor(private readonly branding: BrandingService) {}

  @Get(':slug/branding')
  @Public()
  @ApiOperation({
    summary:
      'Identité visuelle d’un client actif (page de connexion) ; client inconnu : identité de la plateforme',
  })
  @ApiOkResponse(ok)
  get(@Param('slug', slugParam) slug: string) {
    return this.branding.publicBranding(slug);
  }

  @Get(':slug/logo')
  @Public()
  @ApiProduces('image/png')
  async logo(@Param('slug', slugParam) slug: string, @Res({ passthrough: true }) res: Response) {
    return sendLogo(res, await this.branding.publicLogo(slug), 'public, max-age=300');
  }
}

@Module({
  controllers: [BrandingController, PublicBrandingController],
  providers: [BrandingService],
  exports: [BrandingService],
})
export class BrandingModule {}

export { BrandingService, brandingWrites, processLogo, toBranding } from './branding.service.js';
