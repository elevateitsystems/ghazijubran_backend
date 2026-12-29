import { Gender, OrderStatus, PatientStatus } from '@prisma/client';

export const caseId = (n: number) => `CRX-${n}`;
export const caseNumber = (id: string) => {
  const m = /^CRX-(\d{1,9})$/.exec(id);
  return m ? Number(m[1]) : null;
};
export const orderNumber = (n: number) => `ORD-${n}`;
export const orderStatus = (s: OrderStatus) => (s === 'in_fulfillment' ? 'in-fulfillment' : s);
export const patientStatus = (s: PatientStatus) => (s === 'at_risk' ? 'at-risk' : s);
export const genderLabel = (g: Gender) => ({ female: 'Female', male: 'Male', prefer_not: 'Prefer not to say' })[g];
export const phoneLabel = (p: string | null) => (p ? `(${p.slice(0, 3)}) ${p.slice(3, 6)}-${p.slice(6)}` : '');
