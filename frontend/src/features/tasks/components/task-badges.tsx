import { ListChecks, Lock } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { cn } from '@/lib/utils';
import type { Task } from '../types';

interface BadgeProps {
  task: Pick<Task, 'subtasks' | 'openBlockers'>;
  className?: string;
}

/** "2/3": how many subtasks are done. Nothing for a task without subtasks. */
export function SubtaskProgress({ task, className }: BadgeProps) {
  const { t } = useTranslation();
  const { done, total } = task.subtasks;
  if (total === 0) return null;
  return (
    <span
      className={cn(
        'flex items-center gap-1 text-xs text-muted-foreground tabular-nums',
        done === total && 'text-status-done-ink',
        className,
      )}
    >
      <ListChecks aria-hidden="true" className="size-3.5" />
      <span aria-hidden="true">
        {done}/{total}
      </span>
      <span className="sr-only">
        {t('{{done}} of {{total}} subtasks done', { done, total })}
      </span>
    </span>
  );
}

/** A task that still waits for other tasks: they block it and are not done yet. */
export function BlockedBadge({ task, className }: BadgeProps) {
  const { t } = useTranslation();
  if (task.openBlockers === 0) return null;
  return (
    <span
      title={t('Waiting for other tasks to be done')}
      className={cn(
        'flex items-center gap-1 rounded-md bg-destructive/10 px-1.5 py-0.5 text-xs font-medium text-destructive',
        className,
      )}
    >
      <Lock aria-hidden="true" className="size-3" />
      {t('Blocked')}
    </span>
  );
}
