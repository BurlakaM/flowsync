import { useState, type FormEvent } from 'react';
import { Plus } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { Spinner } from '@/components/spinner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { getErrorMessage } from '@/lib/api-client';
import { cn } from '@/lib/utils';
import { useProjectTasks } from '../api/get-tasks';
import { useAiStatus } from '../api/subtask-suggestions';
import { useCreateSubtask } from '../api/task-mutations';
import { BOARD_PAGE_SIZE } from '../constants';
import type { TaskDetails, TaskFilters } from '../types';
import { StatusSelect } from './status-select';
import { SuggestSubtasksDialog } from './suggest-subtasks-dialog';

interface SubtasksSectionProps {
  task: TaskDetails;
}

/**
 * The subtasks of a task with a progress bar and a field to add one. Subtasks nest one level only, so the
 * section is for tasks that are not subtasks themselves (the page shows the parent instead).
 */
export function SubtasksSection({ task }: SubtasksSectionProps) {
  const { t } = useTranslation();
  const [name, setName] = useState('');
  const create = useCreateSubtask(task.projectId, task.id);
  const filters: TaskFilters = {
    parentId: task.id,
    sortBy: 'position',
    order: 'asc',
    page: 1,
  };
  const subtasks = useProjectTasks(task.projectId, filters, BOARD_PAGE_SIZE);
  const items = subtasks.data?.items ?? [];
  // No button without a configured model: AI is an extra, the section works without it.
  const ai = useAiStatus().data;
  const done = items.filter((item) => item.status === 'DONE').length;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    create.mutate(trimmed, { onSuccess: () => setName('') });
  };

  return (
    <section aria-labelledby="subtasks-heading" className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-2">
        <h2 id="subtasks-heading" className="text-lg font-semibold">
          {t('Subtasks')}
        </h2>
        {items.length > 0 && (
          <span className="text-sm text-muted-foreground tabular-nums">
            {t('{{done}} of {{total}} done', { done, total: items.length })}
          </span>
        )}
        {ai?.enabled && ai.provider && (
          <div className="ml-auto self-center">
            <SuggestSubtasksDialog taskId={task.id} provider={ai.provider} />
          </div>
        )}
      </div>

      {items.length > 0 && (
        <div
          role="progressbar"
          aria-label={t('Progress of the subtasks')}
          aria-valuemin={0}
          aria-valuemax={items.length}
          aria-valuenow={done}
          className="h-1.5 overflow-hidden rounded-full bg-muted"
        >
          <div
            className={cn(
              'h-full rounded-full bg-primary transition-[width]',
              done === items.length && 'bg-status-done',
            )}
            style={{ width: `${(done / items.length) * 100}%` }}
          />
        </div>
      )}

      {subtasks.isError ? (
        <p role="alert" className="text-sm text-destructive">
          {getErrorMessage(subtasks.error)}
        </p>
      ) : (
        items.length > 0 && (
          <ul className="divide-y overflow-hidden rounded-2xl bg-card shadow-card ring-1 ring-border">
            {items.map((item) => (
              <li
                key={item.id}
                className="flex items-center gap-3 px-3 py-2 sm:px-4"
              >
                <StatusSelect
                  taskId={item.id}
                  taskName={item.name}
                  status={item.status}
                  version={item.version}
                />
                <Link
                  to={`/tasks/${item.id}`}
                  className={cn(
                    'min-w-0 flex-1 break-words hover:text-primary-ink',
                    item.status === 'DONE' &&
                      'text-muted-foreground line-through',
                  )}
                >
                  {item.name}
                </Link>
              </li>
            ))}
          </ul>
        )
      )}

      <form onSubmit={submit} className="flex gap-2">
        <Input
          value={name}
          onChange={(event) => setName(event.target.value)}
          aria-label={t('New subtask')}
          placeholder={t('Add a subtask')}
          maxLength={200}
          autoComplete="off"
        />
        <Button
          type="submit"
          variant="outline"
          disabled={create.isPending || name.trim() === ''}
        >
          {create.isPending ? (
            <Spinner className="text-current" />
          ) : (
            <Plus data-icon="inline-start" />
          )}
          {t('Add')}
        </Button>
      </form>
      {create.isError && (
        <p role="alert" className="text-sm text-destructive">
          {getErrorMessage(create.error)}
        </p>
      )}
    </section>
  );
}
