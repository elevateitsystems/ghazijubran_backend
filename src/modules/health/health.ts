import { Controller, Get, Injectable, Module, OnModuleInit } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Access } from '../../common/access';
import { ApiError } from '../../common/errors';
import { RedisService } from '../../common/redis';
import { JobsService } from '../../jobs/jobs';
import { PrismaService } from '../../prisma/prisma.service';

@Injectable()
export class CleanupService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jobs: JobsService,
  ) {}
  onModuleInit() {
    this.jobs.every('auth.cleanup', 3_600_000, () => this.run());
  }
  /** Old codes and sessions have no use. Health records and logs are never deleted here. */
  async run() {
    const old = new Date(Date.now() - 86_400_000);
    await this.prisma.otpCode.deleteMany({ where: { expiresAt: { lt: old } } });
    await this.prisma.session.deleteMany({ where: { expiresAt: { lt: old } } });
  }
}

@ApiTags('Health')
@Controller('health')
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  @ApiOperation({ summary: 'Is the service and its database ready?' })
  @Access('public')
  @Get()
  async check() {
    try {
      await Promise.all([this.prisma.$queryRaw`SELECT 1`, this.redis.client.ping()]);
    } catch {
      throw new ApiError(503, 'NOT_READY', 'Not ready.');
    }
    return { status: 'ok' };
  }
}

@Module({ controllers: [HealthController], providers: [CleanupService] })
export class HealthModule {}
