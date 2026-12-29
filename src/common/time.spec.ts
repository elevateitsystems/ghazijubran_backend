import { addMonths, ageOn, dateIn, zoned } from './time';

describe('time', () => {
  it('handles daylight-saving changes', () => {
    expect(zoned('2027-01-04', 540, 'America/New_York').toISOString()).toBe('2027-01-04T14:00:00.000Z');
    expect(zoned('2027-03-14', 540, 'America/New_York').toISOString()).toBe('2027-03-14T13:00:00.000Z');
    expect(zoned('2027-11-07', 540, 'America/New_York').toISOString()).toBe('2027-11-07T14:00:00.000Z');
    expect(dateIn(new Date('2027-01-05T03:00:00Z'), 'America/New_York')).toBe('2027-01-04');
  });
  it('counts age on the birthday itself', () => {
    expect(ageOn('2008-12-29', '2026-12-28')).toBe(17);
    expect(ageOn('2008-12-29', '2026-12-29')).toBe(18);
  });
  it('adds months without skipping one', () => {
    expect(addMonths('2027-01-31', 1)).toBe('2027-02-28');
    expect(addMonths('2026-11-30', 6)).toBe('2027-05-30');
  });
});
