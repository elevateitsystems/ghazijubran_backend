import { readFileSync } from 'fs';
import { ANSWERS } from '../../../test/harness';
import { Answer, checkAnswers, Question } from './questionnaire';

const questions = JSON.parse(readFileSync('prisma/seed-data/questions.json', 'utf8')) as Question[];
const TODAY = '2026-12-29';
const run = (...changes: Answer[]) => {
  const all = new Map<string, Answer>(ANSWERS.map((a) => [a.questionId, a as Answer]));
  for (const c of changes) all.set(c.questionId, c);
  return checkAnswers(questions, [...all.values()], TODAY);
};
const error = (a: Answer) => run(a).errors[`answers.${a.questionId}`];

describe('checkAnswers', () => {
  it('accepts valid answers and stores what the patient saw', () => {
    const r = run();
    expect(r).toMatchObject({ errors: {}, stop: false });
    expect(r.answers.find((a) => a.questionId === 'prescriptions')).toMatchObject({ answer: 'Yes', details: 'Lisinopril 10 mg daily' });
  });
  it('flags warn and stop answers', () => {
    const warn = run({ questionId: 'thyroid-history', value: 'not-sure' });
    expect([warn.stop, warn.answers[0].critical]).toEqual([false, true]);
    expect(run({ questionId: 'thyroid-history', value: 'yes' }).stop).toBe(true);
  });
  it('also stops on a multiple-choice answer', () => {
    const q: Question = { id: 'm', type: 'multiple', title: 'M', required: true, options: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B', critical: 'stop' }] };
    expect(checkAnswers([q], [{ questionId: 'm', value: ['a', 'b'] }], TODAY).stop).toBe(true);
  });
  it.each<[string, Answer]>([
    ['missing', { questionId: 'thyroid-history', value: null }],
    ['unknown option', { questionId: 'glp1-use', value: 'x' }],
    ['array for one choice', { questionId: 'glp1-use', value: ['never'] }],
    ['text for many choices', { questionId: 'symptoms', value: 'fatigue' }],
    ['empty list', { questionId: 'symptoms', value: [] }],
    ['repeated option', { questionId: 'symptoms', value: ['fatigue', 'fatigue'] }],
    ['exclusive option combined', { questionId: 'symptoms', value: ['fatigue', 'none'] }],
    ['yes without details', { questionId: 'prescriptions', value: 'yes', details: ' ' }],
    ['number too low', { questionId: 'goal-weight', value: '79' }],
    ['not a number', { questionId: 'goal-weight', value: '1e2' }],
    ['future date', { questionId: 'blood-work-date', value: '2026-12-30' }],
    ['impossible date', { questionId: 'blood-work-date', value: '2026-02-30' }],
    ['one-word signature', { questionId: 'signature', value: 'Sample' }],
    ['unknown question', { questionId: 'nope', value: 'x' }],
  ])('rejects %s', (_n, a) => expect(error(a)).toBeTruthy());
});
