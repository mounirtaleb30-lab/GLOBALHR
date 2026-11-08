import {
  ErrorCode,
  PLATFORM_SETTINGS,
  PLATFORM_SETTING_KEYS,
  type PlatformSetting,
  type PlatformSettingKey,
  type PlatformSettingValues,
  isPlatformSettingKey,
} from '@ghr/contracts';
import type { Prisma } from '@ghr/database';
import { Injectable } from '@nestjs/common';
import { RequestContext } from '../../../core/context/request-context.js';
import { PlatformPrismaService } from '../../../core/database/platform-prisma.service.js';
import {
  DomainError,
  ResourceNotFoundError,
  ValidationFailedError,
} from '../../../core/errors/domain-error.js';
import { issuesToFieldErrors } from '../../../core/validation/validation.pipe.js';
import { PlatformAuditService } from './platform-audit.service.js';

/**
 * Paramètres globaux : registre fermé (contracts/platform/settings.ts). La base ne stocke
 * que les valeurs modifiées ; une valeur stockée devenue invalide est ignorée (défaut).
 */
@Injectable()
export class PlatformSettingsService {
  constructor(
    private readonly db: PlatformPrismaService,
    private readonly audit: PlatformAuditService,
  ) {}

  async all(): Promise<PlatformSettingValues> {
    const rows = await this.db.client.platformSetting.findMany();
    const stored = new Map(rows.map((r) => [r.key, r.value]));
    const values = {} as Record<PlatformSettingKey, unknown>;
    for (const key of PLATFORM_SETTING_KEYS) {
      const parsed = PLATFORM_SETTINGS[key].schema.safeParse(stored.get(key));
      values[key] = parsed.success ? parsed.data : PLATFORM_SETTINGS[key].defaultValue;
    }
    return values as PlatformSettingValues;
  }

  async list(): Promise<PlatformSetting[]> {
    const rows = await this.db.client.platformSetting.findMany();
    const byKey = new Map(rows.map((r) => [r.key, r]));
    return PLATFORM_SETTING_KEYS.map((key) => {
      const def = PLATFORM_SETTINGS[key];
      const row = byKey.get(key);
      const parsed = row ? def.schema.safeParse(row.value) : undefined;
      return {
        key,
        group: def.group,
        value: parsed?.success ? parsed.data : def.defaultValue,
        defaultValue: def.defaultValue,
        isDefault: !parsed?.success,
        updatedAt: row?.updatedAt.toISOString() ?? null,
      };
    });
  }

  async update(key: string, value: unknown): Promise<PlatformSetting> {
    if (!isPlatformSettingKey(key)) throw new ResourceNotFoundError('Unknown setting.');
    const parsed = PLATFORM_SETTINGS[key].schema.safeParse(value);
    if (!parsed.success) {
      throw new ValidationFailedError(
        issuesToFieldErrors(
          parsed.error.issues.map((i) => ({ message: i.message, path: ['value', ...i.path] })),
        ),
      );
    }
    const before = (await this.all())[key];
    const userId = RequestContext.get()?.platform?.userId;
    if (!userId) throw new DomainError(ErrorCode.UNAUTHENTICATED, 401);

    await this.db.client.$transaction(async (tx) => {
      await tx.platformSetting.upsert({
        where: { key },
        create: { key, value: parsed.data as Prisma.InputJsonValue, updatedBy: userId },
        update: { value: parsed.data as Prisma.InputJsonValue, updatedBy: userId },
      });
      await this.audit.record(
        {
          action: 'platform.setting.update',
          outcome: 'SUCCESS',
          entityType: 'setting',
          entityId: key,
          before,
          after: parsed.data,
        },
        tx,
      );
    });
    const updated = (await this.list()).find((s) => s.key === key);
    if (!updated) throw new ResourceNotFoundError();
    return updated;
  }
}
