import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { server } from '@/testing/mocks/server';
import { chooseOption, renderWithProviders } from '@/testing/test-utils';
import type { SubtaskSuggestion, TaskDetails } from '../types';
import { SubtasksSection } from './subtasks-section';

const task: TaskDetails = {
  id: 1,
  name: 'Release 2.0',
  description: null,
  status: 'TODO',
  priority: 'MEDIUM',
  type: 'TASK',
  dueDate: null,
  position: 1024,
  parentId: null,
  subtasks: { done: 0, total: 0 },
  openBlockers: 0,
  version: 1,
  projectId: 7,
  createdById: 1,
  assignees: [],
  tags: [],
  commentsCount: 0,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  project: { id: 7, name: 'Roadmap' },
  parent: null,
  createdBy: null,
};

const suggestions: SubtaskSuggestion[] = [
  { name: 'Write notes', description: 'For users', priority: 'LOW' },
  { name: 'Tag the build', description: '', priority: 'MEDIUM' },
];

const suggestUrl = '*/api/tasks/1/subtask-suggestions';

beforeEach(() => {
  server.use(
    http.get('*/api/ai/status', () =>
      HttpResponse.json({ enabled: true, provider: 'groq' }),
    ),
    http.get('*/api/projects/7/tasks', () =>
      HttpResponse.json({
        items: [],
        meta: { page: 1, limit: 100, total: 0, totalPages: 0 },
      }),
    ),
  );
});

async function openDialog() {
  const user = userEvent.setup();
  renderWithProviders(<SubtasksSection task={task} />);
  await user.click(
    await screen.findByRole('button', { name: 'Suggest subtasks' }),
  );
  return user;
}

describe('suggested subtasks', () => {
  it('offers no button when the server has no model', async () => {
    let asked = false;
    server.use(
      http.get('*/api/ai/status', () => {
        asked = true;
        return HttpResponse.json({ enabled: false, provider: null });
      }),
    );
    renderWithProviders(<SubtasksSection task={task} />);

    await waitFor(() => expect(asked).toBe(true));
    await screen.findByLabelText('New subtask');
    expect(
      screen.queryByRole('button', { name: 'Suggest subtasks' }),
    ).not.toBeInTheDocument();
  });

  it('says where the text goes and sends nothing until asked', async () => {
    let calls = 0;
    server.use(
      http.post(suggestUrl, () => {
        calls += 1;
        return HttpResponse.json({ items: suggestions });
      }),
    );
    await openDialog();

    expect(screen.getByRole('dialog')).toHaveTextContent('sent to groq');
    expect(calls).toBe(0);
  });

  it('creates only the chosen suggestions, with the edits made', async () => {
    let body: unknown;
    server.use(
      http.post(suggestUrl, () => HttpResponse.json({ items: suggestions })),
      http.post('*/api/tasks/1/subtasks', async ({ request }) => {
        body = await request.json();
        return HttpResponse.json([], { status: 201 });
      }),
    );
    const user = await openDialog();
    await user.click(screen.getByRole('button', { name: 'Generate' }));

    const name = await screen.findByLabelText('Name of suggestion 1');
    await user.clear(name);
    await user.type(name, 'Write release notes');
    await chooseOption(
      user,
      screen.getByRole('combobox', { name: 'Priority of suggestion 1' }),
      'High',
    );
    await user.click(
      screen.getByRole('checkbox', { name: 'Include suggestion 2' }),
    );
    await user.click(screen.getByRole('button', { name: 'Add selected (1)' }));

    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
    );
    expect(body).toEqual({
      items: [
        {
          name: 'Write release notes',
          description: 'For users',
          priority: 'HIGH',
        },
      ],
    });
  });

  it('shows the error of the server and lets the person try again', async () => {
    let calls = 0;
    server.use(
      http.post(suggestUrl, () => {
        calls += 1;
        return calls === 1
          ? HttpResponse.json(
              { message: 'The AI service is unavailable' },
              { status: 503 },
            )
          : HttpResponse.json({ items: suggestions });
      }),
    );
    const user = await openDialog();
    await user.click(screen.getByRole('button', { name: 'Generate' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The AI service is unavailable',
    );
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByLabelText('Name of suggestion 2')).toHaveValue(
      'Tag the build',
    );
  });

  it('says so when there is nothing new to suggest', async () => {
    server.use(http.post(suggestUrl, () => HttpResponse.json({ items: [] })));
    const user = await openDialog();
    await user.click(screen.getByRole('button', { name: 'Generate' }));

    expect(
      await screen.findByText(/No new subtasks to suggest/),
    ).toBeInTheDocument();
  });

  it('keeps the draft when saving fails', async () => {
    server.use(
      http.post(suggestUrl, () => HttpResponse.json({ items: suggestions })),
      http.post('*/api/tasks/1/subtasks', () =>
        HttpResponse.json({ message: 'Task not found' }, { status: 404 }),
      ),
    );
    const user = await openDialog();
    await user.click(screen.getByRole('button', { name: 'Generate' }));
    await user.click(
      await screen.findByRole('button', { name: 'Add selected (2)' }),
    );

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Task not found',
    );
    expect(screen.getByLabelText('Name of suggestion 1')).toHaveValue(
      'Write notes',
    );
  });
});
