import { Body, Controller, Get, HttpCode, Module, Param, Patch, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { Access, Auth, CurrentActor, PatientId, RateLimit } from '../../common/access';
import { Actor } from '../../common/audit';
import { AuthContext } from '../../common/session';
import { BodyDoc, digits, uuidParam, zod } from '../../common/validation';
import { AuthModule } from '../auth/auth.module';
import { FilesModule } from '../files/files';
import { MdiModule } from '../mdi/mdi.module';
import { MdiService } from '../mdi/mdi.service';
import { cancelSchema, pauseSchema, PortalService, preferencesSchema, profileSchema, refillSchema } from './portal.service';

const codeSchema = z.object({ code: digits(6, 'Enter the 6-digit code.') });
const fileSchema = z.object({ fileId: z.string().uuid('Upload a file.') });

@Access('member')
@Controller('me')
export class PortalController {
  constructor(
    private readonly portal: PortalService,
    private readonly mdi: MdiService,
  ) {}

  @ApiTags('Profile')
  @ApiOperation({ summary: 'ME-01 Profile' })
  @Get('profile')
  profile(@PatientId() p: string) {
    return this.portal.profile(p);
  }
  @ApiTags('Profile')
  @ApiOperation({ summary: 'ME-02 Update profile', description: 'A new email stays in pendingEmail until confirmed with POST /me/email/confirm.' })
  @BodyDoc(profileSchema)
  @Patch('profile')
  update(@PatientId() p: string, @Auth() a: AuthContext, @Body(zod(profileSchema)) b: z.output<typeof profileSchema>) {
    return this.portal.updateProfile(p, a.userId, b);
  }
  @ApiTags('Profile')
  @ApiOperation({ summary: 'Confirm a new email address with the emailed code' })
  @BodyDoc(codeSchema)
  @HttpCode(200)
  @Post('email/confirm')
  confirm(@PatientId() p: string, @Auth() a: AuthContext, @Body(zod(codeSchema)) b: z.output<typeof codeSchema>) {
    return this.portal.confirmEmail(p, a.userId, a.sessionId, b.code);
  }
  @ApiTags('Profile')
  @ApiOperation({ summary: 'ME-03 Notification preferences' })
  @BodyDoc(preferencesSchema)
  @Patch('preferences')
  preferences(@PatientId() p: string, @Body(zod(preferencesSchema)) b: z.output<typeof preferencesSchema>) {
    return this.portal.preferences(p, b);
  }

  @ApiTags('Subscription')
  @ApiOperation({ summary: 'ME-04 Subscription' })
  @Get('subscription')
  subscription(@PatientId() p: string) {
    return this.portal.subscription(p);
  }
  @ApiTags('Subscription')
  @ApiOperation({ summary: 'ME-05 Request a pause' })
  @BodyDoc(pauseSchema)
  @HttpCode(200)
  @Post('subscription/pause')
  pause(@PatientId() p: string, @Body(zod(pauseSchema)) b: z.output<typeof pauseSchema>) {
    return this.portal.requestChange(p, 'pause', b.months);
  }
  @ApiTags('Subscription')
  @ApiOperation({ summary: 'ME-06 Request cancellation' })
  @BodyDoc(cancelSchema)
  @HttpCode(200)
  @Post('subscription/cancel')
  cancel(@PatientId() p: string, @Body(zod(cancelSchema)) b: z.output<typeof cancelSchema>) {
    return this.portal.requestChange(p, 'cancel', undefined, b.reason);
  }

  @ApiTags('Care')
  @ApiOperation({ summary: 'CARE-01 Active case' })
  @Get('case')
  case(@PatientId() p: string) {
    return this.portal.activeCase(p);
  }
  @ApiTags('Care')
  @ApiOperation({ summary: 'Get a video visit link', description: 'Ask for a new link each time the patient presses Join. Links expire.' })
  @RateLimit(20, 3600)
  @HttpCode(200)
  @Post('case/video-link')
  async video(@PatientId() p: string) {
    return { url: await this.mdi.videoLink(p) };
  }
  @ApiTags('Care')
  @ApiOperation({ summary: 'CARE-02 Active prescription' })
  @Get('prescription')
  prescription(@PatientId() p: string) {
    return this.portal.prescription(p);
  }
  @ApiTags('Care')
  @ApiOperation({ summary: 'CARE-03 Orders' })
  @Get('orders')
  orders(@PatientId() p: string) {
    return this.portal.orders(p);
  }
  @ApiTags('Care')
  @ApiOperation({ summary: 'CARE-04 Request a refill' })
  @BodyDoc(refillSchema)
  @RateLimit(10, 3600)
  @Post('refill-requests')
  refill(@PatientId() p: string, @Body(zod(refillSchema)) b: z.output<typeof refillSchema>) {
    return this.portal.refill(p, b);
  }

  @ApiTags('Documents')
  @ApiOperation({ summary: 'DOC-01 Documents and open requests' })
  @Get('documents')
  documents(@PatientId() p: string) {
    return this.portal.documents(p);
  }
  @ApiTags('Documents')
  @ApiOperation({ summary: 'DOC-02 Answer a document request' })
  @BodyDoc(fileSchema)
  @HttpCode(200)
  @Post('document-requests/:id/submissions')
  answer(@PatientId() p: string, @Param('id', zod(uuidParam)) id: string, @Body(zod(fileSchema)) b: z.output<typeof fileSchema>) {
    return this.portal.answerRequest(p, id, b.fileId);
  }
  @ApiTags('Documents')
  @ApiOperation({ summary: 'DOC-03 Open or download a document' })
  @Get('documents/:id/download')
  download(@PatientId() p: string, @Param('id', zod(uuidParam)) id: string, @CurrentActor() actor: Actor) {
    return this.portal.download(p, id, actor);
  }
}

@Module({ imports: [AuthModule, FilesModule, MdiModule], controllers: [PortalController], providers: [PortalService] })
export class PortalModule {}
