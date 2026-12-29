import { isRealDate } from '../../common/validation';

export interface Option {
  id: string;
  label: string;
  critical?: 'warn' | 'stop';
  exclusive?: boolean;
}
export interface Question {
  id: string;
  type: 'single' | 'multiple' | 'yes-no' | 'short-text' | 'long-text' | 'number' | 'date' | 'file' | 'signature';
  title: string;
  required: boolean;
  helper?: string;
  inputLabel?: string;
  placeholder?: string;
  unit?: string;
  min?: number;
  max?: number;
  extraField?: { label: string; placeholder?: string };
  options?: Option[];
  criticalMessage?: string;
}
export interface Answer {
  questionId: string;
  value?: string | string[] | null;
  details?: string | null;
}
/** What is stored: the question as the patient read it, with a readable answer. */
export interface StoredAnswer {
  questionId: string;
  question: string;
  type: Question['type'];
  value: string | string[];
  answer: string;
  details?: string;
  critical: boolean;
  options: string[];
}
export interface CheckResult {
  errors: Record<string, string>;
  stop: boolean;
  answers: StoredAnswer[];
  fileIds: string[];
}

/** Applies the frontend's rules again on the server. `today` is YYYY-MM-DD. */
export function checkAnswers(questions: Question[], given: Answer[], today: string): CheckResult {
  const errors: Record<string, string> = {};
  const answers: StoredAnswer[] = [];
  const fileIds: string[] = [];
  let stop = false;
  const byId = new Map<string, Answer>();
  for (const a of given) {
    const key = `answers.${a.questionId}`;
    if (!questions.some((q) => q.id === a.questionId)) errors[key] = 'Unknown question.';
    else if (byId.has(a.questionId)) errors[key] = 'Answered twice.';
    byId.set(a.questionId, a);
  }

  for (const q of questions) {
    const a = byId.get(q.id);
    const fail = (m: string) => void (errors[`answers.${q.id}`] ??= m);
    const list = Array.isArray(a?.value) ? a.value : undefined;
    const one = typeof a?.value === 'string' ? a.value.trim() : '';
    const details = a?.details?.trim() || undefined;
    if (q.type === 'multiple' ? !list?.length : !one) {
      if (a?.value && (q.type === 'multiple') !== Array.isArray(a.value)) fail('This answer is not valid.');
      else if (q.required) fail('This question needs an answer.');
      continue;
    }
    let answer = one;
    let critical = false;
    const options = q.type === 'yes-no' ? [{ id: 'yes', label: 'Yes' }, { id: 'no', label: 'No' }] : (q.options ?? []);

    switch (q.type) {
      case 'single':
      case 'multiple':
      case 'yes-no': {
        const ids = q.type === 'multiple' ? list! : [one];
        const chosen = ids.map((id) => options.find((o) => o.id === id) as Option | undefined);
        if (chosen.some((o) => !o) || new Set(ids).size !== ids.length) {
          fail('Choose one of the options.');
          continue;
        }
        if (ids.length > 1 && chosen.some((o) => o!.exclusive)) fail('That option cannot be combined with others.');
        if (q.type === 'yes-no' && one === 'yes' && q.extraField && !details) fail(`${q.extraField.label}: please fill this in.`);
        // Checked for multiple-choice too, which the browser does not do.
        if (chosen.some((o) => o!.critical === 'stop')) stop = true;
        critical = chosen.some((o) => !!o!.critical);
        answer = chosen.map((o) => o!.label).join(', ');
        break;
      }
      case 'number': {
        const n = Number(one);
        if (!/^-?\d+(\.\d+)?$/.test(one)) fail('Enter a number.');
        else if ((q.min !== undefined && n < q.min) || (q.max !== undefined && n > q.max)) fail(`Enter a number from ${q.min} to ${q.max}.`);
        if (q.unit) answer = `${one} ${q.unit}`;
        break;
      }
      case 'date':
        if (!isRealDate(one)) fail('Enter a valid date.');
        else if (one > today) fail('The date cannot be in the future.');
        break;
      case 'file':
        fileIds.push(one);
        answer = 'File attached';
        break;
      case 'signature':
        if (one.split(/\s+/).length < 2) fail('Type your full legal name.');
        break;
    }
    answers.push({ questionId: q.id, question: q.title, type: q.type, value: list ?? one, answer, ...(details && { details }), critical, options: options.map((o) => o.label) });
  }
  return { errors, stop, answers, fileIds };
}
