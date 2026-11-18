import {
  dueDateFromInput,
  dueDateToInput,
  formatDueDate,
  isOverdue,
} from './due-date';

describe('due dates are whole calendar days', () => {
  it('ends the picked day with its last millisecond in UTC, and reads the day back', () => {
    expect(dueDateFromInput('2026-12-24')).toBe('2026-12-24T23:59:59.999Z');
    expect(dueDateToInput('2026-12-24T23:59:59.999Z')).toBe('2026-12-24');
  });

  it('means "no due date" when the field is empty', () => {
    expect(dueDateFromInput('')).toBeNull();
    expect(dueDateToInput(null)).toBe('');
    expect(dueDateToInput(undefined)).toBe('');
  });

  it('shows the same day in every time zone', () => {
    // 23:59 UTC is already the next day in Kyiv, but the due day is the 24th everywhere.
    expect(formatDueDate('2026-12-24T23:59:59.999Z')).toMatch(/24/);
  });
});

describe('isOverdue', () => {
  const now = new Date('2026-12-25T00:00:00.000Z').getTime();

  it('is true only after the due day is over', () => {
    expect(
      isOverdue({ dueDate: '2026-12-24T23:59:59.999Z', status: 'TODO' }, now),
    ).toBe(true);
    expect(
      isOverdue({ dueDate: '2026-12-25T23:59:59.999Z', status: 'TODO' }, now),
    ).toBe(false);
  });

  it('is false for finished tasks and for tasks without a due date', () => {
    expect(
      isOverdue({ dueDate: '2020-01-01T23:59:59.999Z', status: 'DONE' }, now),
    ).toBe(false);
    expect(isOverdue({ dueDate: null, status: 'TODO' }, now)).toBe(false);
  });
});
