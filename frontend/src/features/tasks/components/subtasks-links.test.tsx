import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { server } from '@/testing/mocks/server';
import { chooseOption, renderWithProviders } from '@/testing/test-utils';
import type { Task, TaskDetails, TaskLink } from '../types';
import { LinksSection } from './links-section';
import { BlockedBadge, SubtaskProgress } from './task-badges';
import { SubtasksSection } from './subtasks-section';

const row = (
  id: number,
  name: string,
  status: Task['status'] = 'TODO',
): Task => ({
  id,
  name,
  description: null,
  status,
  priority: 'MEDIUM',
  type: 'TASK',
  dueDate: null,
  position: id * 1024,
  parentId: null,
  subtasks: { done: 0, total: 0 },
  openBlockers: 0,
  version: 2,
  projectId: 7,
  createdById: 1,
  assignees: [],
  tags: [],
  commentsCount: 0,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
});

const page = (items: Task[]) => ({
  items,
  meta: { page: 1, limit: 100, total: items.length, totalPages: 1 },
});

const task: TaskDetails = {
  ...row(1, 'Release 2.0'),
  project: { id: 7, name: 'Roadmap' },
  parent: null,
  createdBy: null,
};

describe('SubtasksSection', () => {
  it('lists the subtasks of the task with their progress', async () => {
    let query: URLSearchParams | undefined;
    server.use(
      http.get('*/api/projects/7/tasks', ({ request }) => {
        query = new URL(request.url).searchParams;
        return HttpResponse.json(
          page([row(2, 'Write notes', 'DONE'), row(3, 'Tag the build')]),
        );
      }),
    );
    renderWithProviders(<SubtasksSection task={task} />);

    expect(await screen.findByText('Write notes')).toBeInTheDocument();
    expect(screen.getByText('Tag the build')).toBeInTheDocument();
    expect(screen.getByText('1 of 2 done')).toBeInTheDocument();
    expect(screen.getByRole('progressbar')).toHaveAttribute(
      'aria-valuenow',
      '1',
    );
    expect(screen.getByRole('progressbar')).toHaveAttribute(
      'aria-valuemax',
      '2',
    );
    // Only the subtasks of this task, in board order.
    expect(query?.get('parentId')).toBe('1');
    expect(query?.get('sortBy')).toBe('position');
  });

  it('shows no progress bar while there are no subtasks', async () => {
    server.use(
      http.get('*/api/projects/7/tasks', () => HttpResponse.json(page([]))),
    );
    renderWithProviders(<SubtasksSection task={task} />);

    expect(await screen.findByLabelText('New subtask')).toBeInTheDocument();
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
  });

  it('adds a subtask by its name, under this task, and clears the field', async () => {
    let body: unknown;
    server.use(
      http.get('*/api/projects/7/tasks', () => HttpResponse.json(page([]))),
      http.post('*/api/projects/7/tasks', async ({ request }) => {
        body = await request.json();
        return HttpResponse.json(
          { ...task, id: 5, name: 'Draft', parentId: 1 },
          { status: 201 },
        );
      }),
    );
    const user = userEvent.setup();
    renderWithProviders(<SubtasksSection task={task} />);

    const add = screen.getByRole('button', { name: 'Add' });
    expect(add).toBeDisabled();
    await user.type(await screen.findByLabelText('New subtask'), '  Draft ');
    await user.click(add);

    await waitFor(() => expect(body).toEqual({ name: 'Draft', parentId: 1 }));
    await waitFor(() =>
      expect(screen.getByLabelText('New subtask')).toHaveValue(''),
    );
  });

  it('explains why a subtask could not be added', async () => {
    server.use(
      http.get('*/api/projects/7/tasks', () => HttpResponse.json(page([]))),
      http.post('*/api/projects/7/tasks', () =>
        HttpResponse.json(
          { statusCode: 400, message: 'A subtask cannot have subtasks' },
          { status: 400 },
        ),
      ),
    );
    const user = userEvent.setup();
    renderWithProviders(<SubtasksSection task={task} />);

    await user.type(await screen.findByLabelText('New subtask'), 'Draft');
    await user.click(screen.getByRole('button', { name: 'Add' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'A subtask cannot have subtasks',
    );
  });
});

describe('LinksSection', () => {
  const link = (
    id: number,
    type: TaskLink['type'],
    direction: TaskLink['direction'],
    other: Task,
  ): TaskLink => ({
    id,
    type,
    direction,
    task: { id: other.id, name: other.name, status: other.status },
    createdAt: '2026-01-01T00:00:00.000Z',
  });

  const candidates = [
    row(1, 'Release 2.0'),
    row(8, 'Fix login'),
    row(9, 'Docs'),
  ];

  const handlers = (links: TaskLink[]) => [
    http.get('*/api/tasks/1/links', () => HttpResponse.json(links)),
    http.get('*/api/projects/7/tasks', () =>
      HttpResponse.json(page(candidates)),
    ),
  ];

  it('names each link as seen from this task', async () => {
    server.use(
      ...handlers([
        link(10, 'BLOCKS', 'outgoing', row(8, 'Fix login')),
        link(11, 'BLOCKS', 'incoming', row(9, 'Docs', 'DONE')),
        link(12, 'DUPLICATES', 'incoming', row(4, 'Same thing')),
        link(13, 'RELATES', 'outgoing', row(5, 'Cousin')),
      ]),
    );
    renderWithProviders(<LinksSection task={task} />);

    const items = await screen.findAllByRole('listitem');
    expect(items).toHaveLength(4);
    expect(within(items[0]).getByText('Blocks')).toBeInTheDocument();
    expect(
      within(items[0]).getByRole('link', { name: 'Fix login' }),
    ).toHaveAttribute('href', '/tasks/8');
    expect(within(items[1]).getByText('Blocked by')).toBeInTheDocument();
    expect(within(items[2]).getByText('Duplicated by')).toBeInTheDocument();
    expect(within(items[3]).getByText('Relates to')).toBeInTheDocument();
  });

  it('links to a chosen task, and offers every task of the project but this one', async () => {
    let body: unknown;
    server.use(
      ...handlers([]),
      http.post('*/api/tasks/1/links', async ({ request }) => {
        body = await request.json();
        return HttpResponse.json({}, { status: 201 });
      }),
    );
    const user = userEvent.setup();
    renderWithProviders(<LinksSection task={task} />);

    const picker = await screen.findByLabelText('Task to link');
    await user.click(picker);
    expect(
      screen.queryByRole('option', { name: 'Release 2.0' }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Docs' })).toBeInTheDocument();
    await user.keyboard('{Escape}');

    await chooseOption(user, picker, 'Fix login');
    await chooseOption(
      user,
      screen.getByLabelText('Kind of link'),
      'Duplicates',
    );
    await user.click(screen.getByRole('button', { name: 'Link' }));

    await waitFor(() =>
      expect(body).toEqual({ toTaskId: 8, type: 'DUPLICATES' }),
    );
  });

  it('sends "is blocked by" as "the other task blocks this one"', async () => {
    let body: unknown;
    server.use(
      ...handlers([]),
      http.post('*/api/tasks/8/links', async ({ request }) => {
        body = await request.json();
        return HttpResponse.json({}, { status: 201 });
      }),
    );
    const user = userEvent.setup();
    renderWithProviders(<LinksSection task={task} />);

    await chooseOption(
      user,
      await screen.findByLabelText('Task to link'),
      'Fix login',
    );
    await chooseOption(
      user,
      screen.getByLabelText('Kind of link'),
      'Is blocked by',
    );
    await user.click(screen.getByRole('button', { name: 'Link' }));

    await waitFor(() => expect(body).toEqual({ toTaskId: 1, type: 'BLOCKS' }));
  });

  it('removes a link', async () => {
    let removed = false;
    server.use(
      ...handlers([link(10, 'RELATES', 'outgoing', row(8, 'Fix login'))]),
      http.delete('*/api/links/10', () => {
        removed = true;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const user = userEvent.setup();
    renderWithProviders(<LinksSection task={task} />);

    await user.click(
      await screen.findByRole('button', {
        name: 'Remove the link to Fix login',
      }),
    );

    await waitFor(() => expect(removed).toBe(true));
  });

  it('explains why a link was refused', async () => {
    server.use(
      ...handlers([]),
      http.post('*/api/tasks/1/links', () =>
        HttpResponse.json(
          {
            statusCode: 400,
            message: 'This link would make tasks block each other in a circle',
          },
          { status: 400 },
        ),
      ),
    );
    const user = userEvent.setup();
    renderWithProviders(<LinksSection task={task} />);

    await chooseOption(
      user,
      await screen.findByLabelText('Task to link'),
      'Docs',
    );
    await user.click(screen.getByRole('button', { name: 'Link' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('in a circle');
  });

  it('does not link until a task is chosen', async () => {
    server.use(...handlers([]));
    renderWithProviders(<LinksSection task={task} />);

    expect(await screen.findByRole('button', { name: 'Link' })).toBeDisabled();
  });
});

describe('badges', () => {
  it('shows how many subtasks are done, and nothing without subtasks', () => {
    const { rerender } = render(
      <SubtaskProgress
        task={{ subtasks: { done: 1, total: 3 }, openBlockers: 0 }}
      />,
    );
    expect(screen.getByText('1/3')).toBeInTheDocument();
    expect(screen.getByText('1 of 3 subtasks done')).toBeInTheDocument();

    rerender(
      <SubtaskProgress
        task={{ subtasks: { done: 0, total: 0 }, openBlockers: 0 }}
      />,
    );
    expect(screen.queryByText(/\//)).not.toBeInTheDocument();
  });

  it('marks a task that waits for blockers', () => {
    const { rerender } = render(
      <BlockedBadge
        task={{ subtasks: { done: 0, total: 0 }, openBlockers: 2 }}
      />,
    );
    expect(screen.getByText('Blocked')).toBeInTheDocument();

    rerender(
      <BlockedBadge
        task={{ subtasks: { done: 0, total: 0 }, openBlockers: 0 }}
      />,
    );
    expect(screen.queryByText('Blocked')).not.toBeInTheDocument();
  });
});
