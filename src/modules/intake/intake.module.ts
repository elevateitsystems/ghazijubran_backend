import { Body, Controller, Get, Headers, HttpCode, Ip, Module, Post, Query, Req } from '@nestjs/common';
import { ApiHeader, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { Request } from 'express';
import { z } from 'zod';
import { Access, Auth, RateLimit } from '../../common/access';
import { invalid } from '../../common/errors';
import { AuthContext } from '../../common/session';
import { BodyDoc, zod } from '../../common/validation';
import { FilesModule, FilesService } from '../files/files';
import { PaymentsModule } from '../payments/payments.module';
import { eligibilitySchema, Submission, submissionSchema } from './intake.schema';
import { IntakeService } from './intake.service';

const questionnaireQuery = z.object({ goal: z.string().min(1, 'Choose a goal.').max(100), product: z.string().max(100).optional() });

@ApiTags('Intake')
@Access('public')
@Controller('intake')
export class IntakeController {
  constructor(
    private readonly intake: IntakeService,
    private readonly files: FilesService,
  ) {}

  @ApiOperation({ summary: 'INT-01 Check eligibility' })
  @BodyDoc(eligibilitySchema)
  @HttpCode(200)
  @RateLimit(60, 600)
  @Post('eligibility')
  eligibility(@Body(zod(eligibilitySchema)) b: z.output<typeof eligibilitySchema>) {
    return this.intake.eligibility(b);
  }

  @ApiOperation({ summary: 'INT-02 Questionnaire' })
  @ApiQuery({ name: 'goal', description: 'Category slug' })
  @ApiQuery({ name: 'product', required: false })
  @Get('questionnaire')
  async questionnaire(@Query(zod(questionnaireQuery)) q: z.infer<typeof questionnaireQuery>) {
    const r = await this.intake.questionnaire(q.goal, q.product);
    return { id: r.key, version: r.version, questions: r.questions };
  }

  @ApiOperation({ summary: 'INT-03 Submit the intake', description: 'When payment.required is true, confirm payment.clientSecret with Stripe Elements. The case goes to a provider once the card is saved.' })
  @ApiHeader({ name: 'Idempotency-Key', required: false, description: 'A UUID that makes a retry safe' })
  @BodyDoc(submissionSchema)
  @RateLimit(10, 3600)
  @Post('submissions')
  submit(
    @Body(zod(submissionSchema)) b: Submission,
    @Req() req: Request,
    @Ip() ip: string,
    @Auth() auth?: AuthContext,
    @Headers('idempotency-key') key?: string,
  ) {
    if (key !== undefined && !z.string().uuid().safeParse(key).success) throw invalid({ 'Idempotency-Key': 'Use a UUID.' });
    return this.intake.submit(b, this.files.owner(req, auth), auth, ip, key);
  }
}

@Module({ imports: [FilesModule, PaymentsModule], controllers: [IntakeController], providers: [IntakeService] })
export class IntakeModule {}
