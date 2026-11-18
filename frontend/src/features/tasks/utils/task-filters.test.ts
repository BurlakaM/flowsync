import {
  applyTaskFilters,
  CLEARED_FILTERS,
  hasActiveFilters,
  parseTaskFilters,
} from './task-filters';

const parse = (query: string) => parseTaskFilters(new URLSearchParams(query));

describe('parseTaskFilters', () => {
  it('uses the defaults for an empty query', () => {
    expect(parse('')).toEqual({
      status: undefined,
      priority: undefined,
      type: undefined,
      overdue: undefined,
      assigneeId: undefined,
      tagId: undefined,
      search: undefined,
      sortBy: 'createdAt',
      order: 'desc',
      page: 1,
    });
  });

  it('reads every filter', () => {
    expect(
      parse(
        'status=DONE&priority=HIGH&type=BUG&overdue=true&assigneeId=3&tagId=4&search=%20bug%20&sortBy=name&order=asc&page=2',
      ),
    ).toEqual({
      status: 'DONE',
      priority: 'HIGH',
      type: 'BUG',
      overdue: true,
      assigneeId: 3,
      tagId: 4,
      search: 'bug',
      sortBy: 'name',
      order: 'asc',
      page: 2,
    });
  });

  it('accepts the relevance order', () => {
    expect(parse('search=bug&sortBy=relevance&order=desc')).toMatchObject({
      search: 'bug',
      sortBy: 'relevance',
      order: 'desc',
    });
  });

  it('ignores anything unknown or malformed', () => {
    expect(
      parse(
        'status=NOPE&assigneeId=abc&tagId=-1&sortBy=password&order=up&page=0',
      ),
    ).toEqual(parse(''));
  });
});

describe('applyTaskFilters', () => {
  it('writes a filter and returns to the first page', () => {
    const next = applyTaskFilters(new URLSearchParams('page=3'), {
      status: 'TODO',
    });
    expect(next.toString()).toBe('status=TODO');
  });

  it('keeps the other filters and removes a cleared one', () => {
    const next = applyTaskFilters(new URLSearchParams('status=TODO&tagId=2'), {
      status: undefined,
    });
    expect(next.toString()).toBe('tagId=2');
  });

  it('changes only the page when the page is requested', () => {
    const next = applyTaskFilters(new URLSearchParams('status=TODO'), {
      page: 2,
    });
    expect(next.toString()).toBe('status=TODO&page=2');
  });

  it('leaves out the default ordering and keeps another one as a pair', () => {
    const named = applyTaskFilters(new URLSearchParams(), {
      sortBy: 'name',
      order: 'asc',
    });
    expect(named.toString()).toBe('sortBy=name&order=asc');

    const back = applyTaskFilters(named, {
      sortBy: 'createdAt',
      order: 'desc',
    });
    expect(back.toString()).toBe('');
  });

  it('keeps unrelated parameters untouched', () => {
    const next = applyTaskFilters(new URLSearchParams('tab=info'), {
      status: 'DONE',
    });
    expect(next.get('tab')).toBe('info');
  });
});

describe('priority, type, overdue and the new sort orders', () => {
  it('ignores an unknown priority, type or overdue value', () => {
    expect(parse('priority=ASAP&type=EPIC&overdue=yes')).toMatchObject({
      priority: undefined,
      type: undefined,
      overdue: undefined,
    });
  });

  it('accepts sorting by priority and by due date, but never by the board position', () => {
    expect(parse('sortBy=priority&order=desc').sortBy).toBe('priority');
    expect(parse('sortBy=dueDate&order=asc').sortBy).toBe('dueDate');
    expect(parse('sortBy=position&order=asc').sortBy).toBe('createdAt');
  });

  it('writes the new filters to the query string and removes them again', () => {
    const set = applyTaskFilters(new URLSearchParams(), {
      priority: 'URGENT',
      type: 'STORY',
      overdue: true,
    });

    expect(set.toString()).toBe('priority=URGENT&type=STORY&overdue=true');
    expect(
      applyTaskFilters(set, {
        priority: undefined,
        overdue: undefined,
      }).toString(),
    ).toBe('type=STORY');
  });

  it('clears all of them with the cleared filters, and keeps the order', () => {
    const params = new URLSearchParams(
      'status=DONE&priority=HIGH&type=BUG&overdue=true&assigneeId=3&tagId=4&search=x&sortBy=name&order=asc',
    );

    expect(applyTaskFilters(params, CLEARED_FILTERS).toString()).toBe(
      'sortBy=name&order=asc',
    );
  });
});

describe('hasActiveFilters', () => {
  it('is false for the defaults, ordering and page', () => {
    expect(hasActiveFilters(parse('sortBy=name&order=asc&page=3'))).toBe(false);
  });

  it('is true when something narrows the list', () => {
    expect(hasActiveFilters(parse('search=x'))).toBe(true);
    expect(hasActiveFilters(parse('status=DONE'))).toBe(true);
  });
});
