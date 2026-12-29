export function isTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

function parts(at: Date, tz: string) {
  const o: Record<string, string> = {};
  for (const p of new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(at))
    o[p.type] = p.value;
  return o;
}
/** Calendar date (YYYY-MM-DD) of a moment in a time zone. */
export function dateIn(at: Date, tz: string) {
  const p = parts(at, tz);
  return `${p.year}-${p.month}-${p.day}`;
}
/** The moment when clocks in `tz` show this date and time. */
export function zoned(date: string, minutes: number, tz: string): Date {
  const wall = Date.parse(`${date}T00:00:00Z`) + minutes * 60_000;
  const offset = (t: number) => {
    const p = parts(new Date(t), tz);
    return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - t;
  };
  const first = wall - offset(wall);
  return new Date(wall - offset(first)); // second pass settles daylight-saving changes
}
export function addDays(date: string, days: number) {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}
export function addMonths(date: string, months: number) {
  const [y, m, d] = date.split('-').map(Number);
  const last = new Date(Date.UTC(y, m - 1 + months + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + months, Math.min(d, last))).toISOString().slice(0, 10);
}
export function ageOn(birth: string, today: string) {
  const age = +today.slice(0, 4) - +birth.slice(0, 4);
  return today.slice(5) < birth.slice(5) ? age - 1 : age;
}
/** A date column value without a time-zone shift. */
export const isoDate = (d: Date) => d.toISOString().slice(0, 10);
