import { CaseStatus, MessageAuthor, OrderStatus } from '@prisma/client';
import { HealthRecord } from '../intake/intake.schema';
import { StoredAnswer } from '../intake/questionnaire';

const STATUSES: Record<string, CaseStatus> = {
  created: 'created', assigned: 'assigned', waiting: 'waiting', support: 'support', 'transferred to support': 'support',
  approved: 'approved', processing: 'processing', completed: 'completed', cancelled: 'cancelled', canceled: 'cancelled',
};
const ORDERS: Record<string, OrderStatus> = {
  upcoming: 'upcoming', scheduled: 'scheduled', received: 'received', 'in-fulfillment': 'in_fulfillment', shipped: 'shipped', delivered: 'delivered', cancelled: 'cancelled',
};
const clean = (v: unknown) => String(v ?? '').trim().toLowerCase();
/** Undefined for a status we do not know, so the case is left as it was. */
export const caseStatus = (v: unknown): CaseStatus | undefined => STATUSES[clean(v).replace(/_/g, ' ')];
export const orderStatusFrom = (v: unknown): OrderStatus | undefined => ORDERS[clean(v).replace(/[ _]/g, '-')];

export function messageAuthor(userType: unknown): MessageAuthor {
  const t = clean(userType);
  if (t.includes('patient')) return 'patient';
  if (t.includes('support')) return 'support';
  if (!t || t === 'system') return 'system';
  return 'clinician';
}

export const healthFields = (h: HealthRecord) => ({
  weight: Math.round(h.weightLb * 0.45359237 * 10) / 10, // kg
  height: Math.round((h.heightFt * 12 + h.heightIn) * 2.54 * 10) / 10, // cm
  blood_pressure: h.bpSystolic && h.bpDiastolic ? `${h.bpSystolic}/${h.bpDiastolic}` : null,
  current_medications: h.medications,
  medical_conditions: h.conditions,
  allergies: h.allergies,
  pregnancy: h.pregnant,
});

export function patientFields(p: {
  firstName: string; lastName: string; email: string; phone: string | null; phoneType: string | null;
  line1: string; line2: string | null; city: string; zip: string; stateName: string; emailOptIn: boolean; smsOptIn: boolean;
}) {
  return {
    first_name: p.firstName,
    last_name: p.lastName,
    email: p.email,
    // MDI knows only cell (2) and home (4), and requires one even without a number.
    phone_type: p.phoneType === 'home' || p.phoneType === 'work' ? 4 : 2,
    phone_number: p.phone,
    is_email_enabled: p.emailOptIn,
    is_sms_enabled: p.smsOptIn,
    address: { address: p.line1, address2: p.line2, city_name: p.city, state_name: p.stateName, zip_code: p.zip },
  };
}
/** 0 = not known. MDI has no "prefer not to say" (Q16). */
export const genderCode = (g: string) => (g === 'male' ? 1 : g === 'female' ? 2 : 0);

export const caseQuestions = (answers: StoredAnswer[]) =>
  answers.map((a) => ({
    question: a.question,
    answer: a.details ? `${a.answer}: ${a.details}` : a.answer,
    type: a.type === 'number' ? 'number' : a.type === 'date' ? 'date' : 'string',
    important: a.critical,
    is_critical: a.critical,
    display_in_pdf: true,
    displayed_options: a.options,
  }));
