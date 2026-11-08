import { Global, Module } from '@nestjs/common';
import { PlatformPrismaService } from './platform-prisma.service.js';
import { PrismaService } from './prisma.service.js';
import { TenantDatabase } from './tenant-database.js';

@Global()
@Module({
  providers: [PrismaService, TenantDatabase, PlatformPrismaService],
  exports: [PrismaService, TenantDatabase, PlatformPrismaService],
})
export class DatabaseModule {}
