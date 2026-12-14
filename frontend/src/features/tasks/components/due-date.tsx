import { CalendarClock } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { cn } from '@/lib/utils';
import type { Task } from '../types';
import { formatDueDate, isOverdue } from '../utils/due-date';

interface DueDateProps {
  task: Pick<Task, 'dueDate' | 'status'>;
  className?: string;
}

/** The due date of a task, red once it is overdue. Renders nothing for a task without one. */
export function DueDate({ task, className }: DueDateProps) {
  const { t } = useTranslation();
  if (!task.dueDate) return null;
  const overdue = isOverdue(task);

  return (
    <span
      className={cn(
        'flex items-center gap-1 tabular-nums',
        overdue && 'font-medium text-destructive',
        className,
      )}
    >
      <CalendarClock aria-hidden="true" className="size-3.5" />
      <time dateTime={task.dueDate.slice(0, 10)}>
        {formatDueDate(task.dueDate)}
      </time>
      {overdue && <span>{t('Overdue')}</span>}
    </span>
  );
}
