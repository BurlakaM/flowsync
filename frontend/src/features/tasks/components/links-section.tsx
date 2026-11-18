import { useState, type FormEvent } from 'react';
import { Link2, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { Spinner } from '@/components/spinner';
import { Button } from '@/components/ui/button';
import { OptionSelect } from '@/components/ui/option-select';
import { getErrorMessage } from '@/lib/api-client';
import { useProjectTasks } from '../api/get-tasks';
import {
  useCreateLink,
  useDeleteLink,
  useTaskLinks,
  type LinkKind,
} from '../api/task-links';
import { BOARD_PAGE_SIZE, LINK_KIND_LABELS, linkLabel } from '../constants';
import type { TaskDetails, TaskFilters } from '../types';
import { StatusIcon } from './status-icon';

interface LinksSectionProps {
  task: TaskDetails;
}

const LINK_KINDS: readonly LinkKind[] = [
  'BLOCKS',
  'BLOCKED_BY',
  'DUPLICATES',
  'RELATES',
];

/** Links to other tasks of the project: blocks, is blocked by, duplicates, relates to. */
export function LinksSection({ task }: LinksSectionProps) {
  const { t } = useTranslation();
  const links = useTaskLinks(task.id);
  const remove = useDeleteLink();
  const create = useCreateLink(task.id);
  const [kind, setKind] = useState<LinkKind>('BLOCKS');
  const [otherId, setOtherId] = useState('');

  // The other end can be any task of the project but this one; a project with more than one
  // page of tasks offers the first page, ordered by name.
  const filters: TaskFilters = { sortBy: 'name', order: 'asc', page: 1 };
  const candidates = useProjectTasks(task.projectId, filters, BOARD_PAGE_SIZE);
  const options = (candidates.data?.items ?? [])
    .filter((item) => item.id !== task.id)
    .map((item) => ({ value: String(item.id), label: item.name }));

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!otherId) return;
    create.mutate(
      { otherId: Number(otherId), kind },
      { onSuccess: () => setOtherId('') },
    );
  };

  const items = links.data ?? [];

  return (
    <section aria-labelledby="links-heading" className="space-y-3">
      <h2 id="links-heading" className="text-lg font-semibold">
        {t('Linked tasks')}
      </h2>

      {links.isError ? (
        <p role="alert" className="text-sm text-destructive">
          {getErrorMessage(links.error)}
        </p>
      ) : (
        items.length > 0 && (
          <ul className="divide-y overflow-hidden rounded-2xl bg-card shadow-card ring-1 ring-border">
            {items.map((item) => (
              <li
                key={item.id}
                className="flex items-center gap-3 px-3 py-2 sm:px-4"
              >
                <span className="w-28 shrink-0 text-sm text-muted-foreground">
                  {t(linkLabel(item.type, item.direction))}
                </span>
                <StatusIcon status={item.task.status} />
                <Link
                  to={`/tasks/${item.task.id}`}
                  className="min-w-0 flex-1 break-words hover:text-primary-ink"
                >
                  {item.task.name}
                </Link>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t('Remove the link to {{name}}', {
                    name: item.task.name,
                  })}
                  disabled={remove.isPending}
                  onClick={() => remove.mutate(item.id)}
                >
                  <X aria-hidden="true" />
                </Button>
              </li>
            ))}
          </ul>
        )
      )}

      <form onSubmit={submit} className="flex flex-wrap gap-2">
        <OptionSelect
          aria-label={t('Kind of link')}
          value={kind}
          onValueChange={(value) => setKind(value as LinkKind)}
          options={LINK_KINDS.map((item) => ({
            value: item,
            label: t(LINK_KIND_LABELS[item]),
          }))}
          className="w-44"
        />
        <OptionSelect
          aria-label={t('Task to link')}
          value={otherId}
          onValueChange={setOtherId}
          options={[{ value: '', label: t('Choose a task') }, ...options]}
          className="min-w-48 flex-1"
        />
        <Button
          type="submit"
          variant="outline"
          disabled={!otherId || create.isPending}
        >
          {create.isPending ? (
            <Spinner className="text-current" />
          ) : (
            <Link2 data-icon="inline-start" />
          )}
          {t('Link')}
        </Button>
      </form>
      {(create.isError || remove.isError) && (
        <p role="alert" className="text-sm text-destructive">
          {getErrorMessage(create.error ?? remove.error)}
        </p>
      )}
    </section>
  );
}
