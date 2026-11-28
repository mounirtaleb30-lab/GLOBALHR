import {
  emailLogEntrySchema,
  mailServerSchema,
  saveMailServerSchema,
  emailLogQuerySchema,
  notificationListQuerySchema,
  notificationPreferenceSchema,
  notificationPreviewSchema,
  notificationSchema,
  notificationSettingsSchema,
  notificationSummarySchema,
  notificationTemplateParamsSchema,
  notificationTemplateSchema,
  notificationTextSchema,
  pageOf,
  previewNotificationSchema,
  updateNotificationPreferencesSchema,
  updateNotificationSettingsSchema,
} from '@ghr/contracts';
import {
  Body,
  Controller,
  Delete,
  Get,
  Global,
  HttpCode,
  Module,
  Param,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { RecentAuth, TenantAccess } from '../../core/auth/access.decorators.js';
import { openApiSchema } from '../../core/openapi/zod-openapi.js';
import { MailRunner } from './mail-runner.js';
import { MailTransport } from './mail-transport.js';
import { NotificationAdminService } from './notification-admin.service.js';
import { NotificationsService } from './notifications.service.js';
import { TenantMailServerService } from './tenant-mail-server.service.js';

const uuid = { schema: z.uuid() };
const summary = { schema: openApiSchema(notificationSummarySchema) };
const preferences = { schema: openApiSchema(z.array(notificationPreferenceSchema)) };
const MANAGE = 'notification.settings:manage' as const;

/** Mes notifications (tout utilisateur connecté) : /api/v1/account/notifications */
@ApiTags('notifications')
@Controller({ path: 'account' })
export class AccountNotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get('notifications')
  @TenantAccess()
  @ApiOperation({ summary: 'Mes notifications, de la plus récente à la plus ancienne' })
  @ApiOkResponse({ schema: openApiSchema(pageOf(notificationSchema)) })
  list(
    @Query({ schema: notificationListQuerySchema })
    query: z.output<typeof notificationListQuerySchema>,
  ) {
    return this.notifications.list(query);
  }

  @Get('notifications/summary')
  @TenantAccess()
  @ApiOkResponse(summary)
  summary() {
    return this.notifications.summary();
  }

  @Post('notifications/read-all')
  @HttpCode(200)
  @TenantAccess()
  @ApiOkResponse(summary)
  readAll() {
    return this.notifications.markAllRead();
  }

  @Post('notifications/:id/read')
  @HttpCode(200)
  @TenantAccess()
  @ApiOkResponse(summary)
  read(@Param('id', uuid) id: string) {
    return this.notifications.markRead(id);
  }

  @Get('notification-preferences')
  @TenantAccess()
  @ApiOperation({ summary: 'E-mails reçus par catégorie (la sécurité ne se désactive pas)' })
  @ApiOkResponse(preferences)
  preferences() {
    return this.notifications.preferences();
  }

  @Put('notification-preferences')
  @TenantAccess()
  @ApiOkResponse(preferences)
  setPreferences(
    @Body({ schema: updateNotificationPreferencesSchema })
    body: z.infer<typeof updateNotificationPreferencesSchema>,
  ) {
    return this.notifications.setPreferences(body);
  }
}

/** Paramétrage des notifications du client : /api/v1/notifications */
@ApiTags('notifications')
@Controller({ path: 'notifications' })
export class NotificationAdminController {
  constructor(private readonly admin: NotificationAdminService) {}

  @Get('templates')
  @TenantAccess(MANAGE)
  @ApiOperation({
    summary: 'Textes de chaque notification (standard ou personnalisés), par langue',
  })
  @ApiOkResponse({ schema: openApiSchema(z.array(notificationTemplateSchema)) })
  templates() {
    return this.admin.templates();
  }

  @Put('templates/:eventType/:locale')
  @TenantAccess(MANAGE)
  @ApiOperation({ summary: 'Personnalise le texte d’une notification dans une langue' })
  @ApiOkResponse({ schema: openApiSchema(notificationTemplateSchema) })
  save(
    @Param('eventType', { schema: notificationTemplateParamsSchema.shape.eventType })
    eventType: z.infer<typeof notificationTemplateParamsSchema>['eventType'],
    @Param('locale', { schema: notificationTemplateParamsSchema.shape.locale })
    locale: z.infer<typeof notificationTemplateParamsSchema>['locale'],
    @Body({ schema: notificationTextSchema }) body: z.infer<typeof notificationTextSchema>,
  ) {
    return this.admin.save(eventType, locale, body);
  }

  @Delete('templates/:eventType/:locale')
  @TenantAccess(MANAGE)
  @ApiOperation({ summary: 'Retour au texte standard' })
  @ApiOkResponse({ schema: openApiSchema(notificationTemplateSchema) })
  reset(
    @Param('eventType', { schema: notificationTemplateParamsSchema.shape.eventType })
    eventType: z.infer<typeof notificationTemplateParamsSchema>['eventType'],
    @Param('locale', { schema: notificationTemplateParamsSchema.shape.locale })
    locale: z.infer<typeof notificationTemplateParamsSchema>['locale'],
  ) {
    return this.admin.reset(eventType, locale);
  }

  @Post('templates/preview')
  @HttpCode(200)
  @TenantAccess(MANAGE)
  @ApiOperation({ summary: 'Aperçu d’un texte sur des données d’exemple (e-mail compris)' })
  @ApiOkResponse({ schema: openApiSchema(notificationPreviewSchema) })
  preview(
    @Body({ schema: previewNotificationSchema }) body: z.infer<typeof previewNotificationSchema>,
  ) {
    return this.admin.preview(body);
  }

  @Get('settings')
  @TenantAccess(MANAGE)
  @ApiOkResponse({ schema: openApiSchema(notificationSettingsSchema) })
  settings() {
    return this.admin.settings();
  }

  @Put('settings')
  @TenantAccess(MANAGE)
  @ApiOperation({ summary: 'Relances des validations (délai, fréquence, nombre)' })
  @ApiOkResponse({ schema: openApiSchema(notificationSettingsSchema) })
  updateSettings(
    @Body({ schema: updateNotificationSettingsSchema })
    body: z.infer<typeof updateNotificationSettingsSchema>,
  ) {
    return this.admin.updateSettings(body);
  }

  @Get('emails')
  @TenantAccess(MANAGE)
  @ApiOperation({ summary: 'Journal des envois d’e-mails (métadonnées, sans contenu)' })
  @ApiOkResponse({ schema: openApiSchema(pageOf(emailLogEntrySchema)) })
  emails(@Query({ schema: emailLogQuerySchema }) query: z.infer<typeof emailLogQuerySchema>) {
    return this.admin.emails(query);
  }
}

const mailServer = { schema: openApiSchema(mailServerSchema) };

/** Serveur d'envoi propre au client (ADR-084) : /api/v1/notifications/mail-server */
@ApiTags('notifications')
@Controller({ path: 'notifications/mail-server' })
export class MailServerController {
  constructor(private readonly servers: TenantMailServerService) {}

  @Get()
  @TenantAccess(MANAGE)
  @ApiOperation({ summary: 'Serveur d’envoi du client (le mot de passe n’est jamais renvoyé)' })
  @ApiOkResponse(mailServer)
  get() {
    return this.servers.get();
  }

  @Put()
  @TenantAccess(MANAGE)
  @RecentAuth()
  @ApiOperation({
    summary: 'Enregistre le serveur (toute modification le désactive jusqu’au prochain test)',
  })
  @ApiOkResponse(mailServer)
  save(@Body({ schema: saveMailServerSchema }) body: z.infer<typeof saveMailServerSchema>) {
    return this.servers.save(body);
  }

  @Post('test')
  @HttpCode(200)
  @TenantAccess(MANAGE)
  @ApiOperation({ summary: 'E-mail de test à la personne connectée (résultat conservé)' })
  @ApiOkResponse(mailServer)
  test() {
    return this.servers.test();
  }

  @Post('enable')
  @HttpCode(200)
  @TenantAccess(MANAGE)
  @RecentAuth()
  @ApiOperation({ summary: 'Envoie les e-mails du client par ce serveur (après un test réussi)' })
  @ApiOkResponse(mailServer)
  enable() {
    return this.servers.setEnabled(true);
  }

  @Post('disable')
  @HttpCode(200)
  @TenantAccess(MANAGE)
  @ApiOperation({ summary: 'Revient au serveur de l’installation (réglages conservés)' })
  @ApiOkResponse(mailServer)
  disable() {
    return this.servers.setEnabled(false);
  }

  @Delete()
  @TenantAccess(MANAGE)
  @ApiOperation({ summary: 'Supprime les réglages (mot de passe compris)' })
  @ApiOkResponse(mailServer)
  remove() {
    return this.servers.remove();
  }
}

/**
 * Notifications (ADR-066) : dans l'application et par e-mail. Module GLOBAL : tout module
 * métier notifie via NotificationsService, dans la transaction de son action.
 */
@Global()
@Module({
  controllers: [AccountNotificationsController, NotificationAdminController, MailServerController],
  providers: [
    MailTransport,
    MailRunner,
    NotificationsService,
    NotificationAdminService,
    TenantMailServerService,
  ],
  exports: [NotificationsService, MailRunner, MailTransport, TenantMailServerService],
})
export class NotificationsModule {}

export { MailRunner, mailRetryDelaySeconds } from './mail-runner.js';
export { MailTransport } from './mail-transport.js';
export { TenantMailServerService } from './tenant-mail-server.service.js';
export {
  MailServerFailure,
  classifySmtpError,
  resolveSmtpHost,
  tenantSmtpOptions,
} from './tenant-smtp.js';
export {
  type NotificationValue,
  type NotificationValues,
  buildEmail,
  renderNotification,
} from './notification-render.js';
export { type NotifyInput, NotificationsService } from './notifications.service.js';
