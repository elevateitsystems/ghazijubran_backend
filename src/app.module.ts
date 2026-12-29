import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { AccessGuard } from './common/access';
import { ApiExceptionFilter, DataInterceptor, RequestLogMiddleware } from './common/http';
import { CommonModule } from './common/settings';
import { JobsModule } from './jobs/jobs';
import { MailModule } from './mail/mail';
import { AdminModule } from './modules/admin/admin';
import { AuthModule } from './modules/auth/auth.module';
import { BookingModule } from './modules/booking/booking';
import { CatalogModule } from './modules/catalog/catalog';
import { ContactModule } from './modules/contact/contact';
import { ContentModule } from './modules/content/content';
import { FilesModule } from './modules/files/files';
import { HealthModule } from './modules/health/health';
import { IntakeModule } from './modules/intake/intake.module';
import { MdiModule } from './modules/mdi/mdi.module';
import { MessagingModule } from './modules/messaging/messaging';
import { PaymentsModule } from './modules/payments/payments.module';
import { PortalModule } from './modules/portal/portal.module';
import { PrismaModule } from './prisma/prisma.service';
import { StorageModule } from './storage/storage';

@Module({
  imports: [
    PrismaModule, JobsModule, MailModule, StorageModule, CommonModule,
    HealthModule, AuthModule, CatalogModule, ContentModule, ContactModule, BookingModule,
    FilesModule, PaymentsModule, MdiModule, IntakeModule, PortalModule, MessagingModule, AdminModule,
  ],
  providers: [
    { provide: APP_GUARD, useClass: AccessGuard },
    { provide: APP_INTERCEPTOR, useClass: DataInterceptor },
    { provide: APP_FILTER, useClass: ApiExceptionFilter },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(RequestLogMiddleware).forRoutes('{*path}');
  }
}
