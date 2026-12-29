import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

export interface Actor {
  userId?: string;
  ip?: string;
}

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  /** Awaited before data is returned: if the read cannot be logged, it fails. */
  async log(actor: Actor, action: string, entity: string, entityId?: string | string[]) {
    const ids = Array.isArray(entityId) ? entityId : [entityId];
    if (!ids.length) return;
    await this.prisma.auditLog.createMany({
      data: ids.map((id) => ({ actorUserId: actor.userId, ip: actor.ip, action, entity, entityId: id })),
    });
  }
}
