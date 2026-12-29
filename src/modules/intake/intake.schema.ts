import { z } from 'zod';
import { dateOnly, email, line, mustBeTrue, optional, str, ZIP } from '../../common/validation';

const whole = (min: number, max: number, message: string) =>
  z.union([z.string(), z.number()]).transform((v) => String(v).trim()).pipe(z.string().regex(/^\d+$/, message)).transform(Number).refine((n) => n >= min && n <= max, message);
export const weight = z
  .union([z.string(), z.number()])
  .transform((v) => String(v).trim())
  .pipe(z.string().regex(/^\d+(\.\d+)?$/, 'Enter your weight in pounds.'))
  .transform(Number)
  .refine((n) => n >= 70 && n <= 700, 'Enter a weight from 70 to 700 lb.');

export const eligibilitySchema = z.object({
  stateCode: z.string().regex(/^[A-Z]{2}$/, 'Choose your state.'),
  dateOfBirth: dateOnly,
});

// Address and name lengths follow the MD Integrations limits (35 characters).
export const addressFields = {
  line1: line(35, 'Enter your street address.'),
  line2: optional(line(35)),
  city: line(35, 'Enter your city.'),
  zip: z.string().trim().regex(ZIP, 'Enter a 5-digit ZIP code.'),
};
export const nameFields = {
  firstName: line(35, 'Enter your first name.', 2),
  lastName: line(35, 'Enter your last name.', 2),
};

export const submissionSchema = z
  .object({
    ...eligibilitySchema.shape,
    goal: z.string().min(1).max(100),
    questionnaireId: z.string().max(100),
    questionnaireVersion: z.number().int(),
    answers: z
      .array(
        z.object({
          questionId: z.string().max(100),
          value: z.union([z.string().max(5000), z.array(z.string().max(200)).max(50)]).nullish(),
          details: z.string().max(5000).nullish(),
        }),
      )
      .max(200),
    health: z.object({
      heightFt: whole(3, 8, 'Enter feet from 3 to 8.'),
      heightIn: optional(whole(0, 11, 'Enter inches from 0 to 11.')),
      weight,
      bpSystolic: optional(whole(70, 250, 'Enter a number from 70 to 250.')),
      bpDiastolic: optional(whole(40, 150, 'Enter a number from 40 to 150.')),
      medications: str(5000, 'List your medications, or write "None".'),
      conditions: str(5000, 'List your conditions, or write "None".'),
      allergies: str(5000, 'List your allergies, or write "None".'),
      pregnant: z.enum(['yes', 'no'], { message: 'Choose yes or no.' }),
    }),
    details: z.object({
      ...nameFields,
      email,
      gender: z.enum(['female', 'male', 'prefer-not'], { message: 'Choose an option.' }),
      phone: optional(z.string().transform((v) => v.replace(/[\s().-]/g, '')).pipe(z.string().regex(/^\d{10}$/, 'Enter a 10-digit phone number.'))),
      phoneType: optional(z.enum(['cell', 'home', 'work'], { message: 'Choose a phone type.' })),
      ...addressFields,
      emailOptIn: z.boolean(),
      smsOptIn: z.boolean(),
    }),
    idFileId: z.string('Upload your photo ID.').uuid('Upload your photo ID.'),
    selection: z.object({ productSlug: z.string().min(1, 'Choose a treatment.').max(100), months: z.number().int().nullish() }),
    consents: z.object({
      telehealth: mustBeTrue('Please agree to telehealth care to continue.'),
      terms: mustBeTrue('Please accept the terms to continue.'),
    }),
  })
  .superRefine((b, ctx) => {
    const add = (path: string[], message: string) => ctx.addIssue({ code: 'custom', path, message });
    if (b.details.smsOptIn && !b.details.phone) add(['details', 'phone'], 'Add a phone number to get text messages.');
    if (b.details.phone && !b.details.phoneType) add(['details', 'phoneType'], 'Choose a phone type.');
    const { bpSystolic: s, bpDiastolic: d } = b.health;
    if ((s === undefined) !== (d === undefined)) add(['health', s === undefined ? 'bpSystolic' : 'bpDiastolic'], 'Enter both blood pressure numbers.');
  });
export type Submission = z.output<typeof submissionSchema>;

export interface HealthRecord {
  heightFt: number;
  heightIn: number;
  weightLb: number;
  bpSystolic?: number;
  bpDiastolic?: number;
  medications: string;
  conditions: string;
  allergies: string;
  pregnant: boolean;
}
