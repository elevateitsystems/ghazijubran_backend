import { Module } from '@nestjs/common';
import { AdminAuthController } from './admin-auth.controller';
import { AuthController } from './auth.controller';
import { OtpService } from './otp.service';

@Module({ controllers: [AuthController, AdminAuthController], providers: [OtpService], exports: [OtpService] })
export class AuthModule {}
