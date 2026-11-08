import {
  CUSTOM_FIELD_ENTITY_TYPES,
  type CustomFieldEntity,
  createCustomFieldSchema,
  customFieldSchema,
  customFormSchema,
  formLayoutSchema,
  type Menu,
  menuSchema,
  menuSettingsSchema,
  updateCustomFieldSchema,
  userMenuResponseSchema,
} from '@ghr/contracts';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Module,
  Param,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { RecentAuth, RequiresModule, TenantAccess } from '../../core/auth/access.decorators.js';
import { openApiSchema } from '../../core/openapi/zod-openapi.js';
import { BuilderService } from './builder.service.js';
import { EntityAttributesService } from './entity-attributes.service.js';
import { MenuService } from './menu.service.js';

const entity = {
  schema: z.enum(CUSTOM_FIELD_ENTITY_TYPES as [CustomFieldEntity, ...CustomFieldEntity[]]),
};
const entityQuery = z.object({ entity: entity.schema });

/** Paramétrage no-code (module soumis à licence « builder ») : /api/v1/builder */
@ApiTags('builder')
@Controller({ path: 'builder' })
@RequiresModule('builder')
export class BuilderController {
  constructor(private readonly builder: BuilderService) {}

  @Get('fields')
  @TenantAccess('builder.field:manage')
  @ApiOkResponse({ schema: openApiSchema(z.array(customFieldSchema)) })
  fields(@Query({ schema: entityQuery }) query: z.infer<typeof entityQuery>) {
    return this.builder.fields(query.entity);
  }

  @Post('fields')
  @TenantAccess('builder.field:manage')
  @ApiOperation({ summary: 'Crée un champ personnalisé (clé et type immuables)' })
  @ApiCreatedResponse({ schema: openApiSchema(customFieldSchema) })
  createField(
    @Body({ schema: createCustomFieldSchema }) body: z.infer<typeof createCustomFieldSchema>,
  ) {
    return this.builder.createField(body);
  }

  @Patch('fields/:id')
  @TenantAccess('builder.field:manage')
  @ApiOperation({ summary: 'Modifie, archive ou restaure un champ (les valeurs sont conservées)' })
  @ApiOkResponse({ schema: openApiSchema(customFieldSchema) })
  updateField(
    @Param('id', { schema: z.uuid() }) id: string,
    @Body({ schema: updateCustomFieldSchema }) body: z.infer<typeof updateCustomFieldSchema>,
  ) {
    return this.builder.updateField(id, body);
  }

  @Get('forms/:entity')
  @TenantAccess('builder.form:manage')
  @ApiOkResponse({ schema: openApiSchema(customFormSchema) })
  form(@Param('entity', entity) entityType: CustomFieldEntity) {
    return this.builder.form(entityType);
  }

  @Put('forms/:entity/draft')
  @TenantAccess('builder.form:manage')
  @ApiOperation({ summary: 'Enregistre le brouillon de mise en page (anomalies renvoyées)' })
  @ApiOkResponse({ schema: openApiSchema(customFormSchema) })
  saveDraft(
    @Param('entity', entity) entityType: CustomFieldEntity,
    @Body({ schema: z.strictObject({ layout: formLayoutSchema }) })
    body: { layout: z.infer<typeof formLayoutSchema> },
  ) {
    return this.builder.saveDraft(entityType, body.layout);
  }

  @Delete('forms/:entity/draft')
  @TenantAccess('builder.form:manage')
  @ApiOkResponse({ schema: openApiSchema(customFormSchema) })
  discardDraft(@Param('entity', entity) entityType: CustomFieldEntity) {
    return this.builder.discardDraft(entityType);
  }

  @Post('forms/:entity/publish')
  @HttpCode(200)
  @TenantAccess('builder.form:manage')
  @RecentAuth()
  @ApiOperation({ summary: 'Publie la mise en page en version immuable' })
  @ApiOkResponse({ schema: openApiSchema(customFormSchema) })
  publish(@Param('entity', entity) entityType: CustomFieldEntity) {
    return this.builder.publish(entityType);
  }
}

/** Menu de navigation personnalisé (T4-07) : /api/v1/builder/menu */
@ApiTags('builder')
@Controller({ path: 'builder/menu' })
@RequiresModule('builder')
export class MenuController {
  constructor(private readonly menus: MenuService) {}

  @Get()
  @TenantAccess('builder.menu:manage')
  @ApiOkResponse({ schema: openApiSchema(menuSettingsSchema) })
  settings() {
    return this.menus.settings();
  }

  @Put()
  @TenantAccess('builder.menu:manage')
  @ApiOperation({
    summary: 'Remplace le menu (pages du catalogue et liens HTTPS ; 2 niveaux au plus)',
  })
  @ApiOkResponse({ schema: openApiSchema(menuSettingsSchema) })
  save(@Body({ schema: menuSchema }) body: Menu) {
    return this.menus.save(body);
  }

  @Delete()
  @TenantAccess('builder.menu:manage')
  @ApiOperation({ summary: 'Revient au menu standard' })
  @ApiOkResponse({ schema: openApiSchema(menuSettingsSchema) })
  reset() {
    return this.menus.reset();
  }
}

/** Menu de l'utilisateur connecté (tout utilisateur ; filtré selon ses droits) */
@ApiTags('account')
@Controller({ path: 'account/menu' })
export class AccountMenuController {
  constructor(private readonly menus: MenuService) {}

  @Get()
  @TenantAccess()
  @ApiOperation({
    summary: 'Menu personnalisé filtré selon les droits (null : menu standard)',
  })
  @ApiOkResponse({ schema: openApiSchema(userMenuResponseSchema) })
  async menu() {
    // Corps JSON explicite : un `null` brut serait renvoyé sans contenu
    return { menu: await this.menus.forCurrentUser() };
  }
}

@Module({
  controllers: [BuilderController, MenuController, AccountMenuController],
  providers: [BuilderService, EntityAttributesService, MenuService],
  exports: [EntityAttributesService],
})
export class BuilderModule {}

export { EntityAttributesService } from './entity-attributes.service.js';
