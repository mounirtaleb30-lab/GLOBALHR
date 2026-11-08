import {
  clientListQuerySchema,
  clientSchema,
  createClientSchema,
  pageOfItems,
  updateClientSchema,
} from '@ghr/contracts';
import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { PlatformAccess } from '../../../core/auth/access.decorators.js';
import { openApiSchema } from '../../../core/openapi/zod-openapi.js';
import { ClientsService } from './clients.service.js';

const id = { schema: z.uuid() };

@ApiTags('platform · clients')
@Controller({ path: 'platform/clients' })
export class ClientsController {
  constructor(private readonly clients: ClientsService) {}

  @Get()
  @PlatformAccess()
  @ApiOkResponse({ schema: openApiSchema(pageOfItems(clientSchema)) })
  list(@Query({ schema: clientListQuerySchema }) query: z.infer<typeof clientListQuerySchema>) {
    return this.clients.list(query);
  }

  @Get(':id')
  @PlatformAccess()
  @ApiOkResponse({ schema: openApiSchema(clientSchema) })
  get(@Param('id', id) clientId: string) {
    return this.clients.get(clientId);
  }

  @Post()
  @PlatformAccess('SUPERADMIN')
  @ApiOkResponse({ schema: openApiSchema(clientSchema) })
  create(@Body({ schema: createClientSchema }) body: z.infer<typeof createClientSchema>) {
    return this.clients.create(body);
  }

  @Patch(':id')
  @PlatformAccess('SUPERADMIN')
  @ApiOkResponse({ schema: openApiSchema(clientSchema) })
  update(
    @Param('id', id) clientId: string,
    @Body({ schema: updateClientSchema }) body: z.infer<typeof updateClientSchema>,
  ) {
    return this.clients.update(clientId, body);
  }
}
