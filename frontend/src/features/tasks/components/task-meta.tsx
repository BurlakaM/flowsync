import { CalendarClock } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { cn } from '@/lib/utils';
import { PRIORITY_LABELS, TYPE_LABELS } from '../constants';
import type { Task, TaskPriority } from '../types';
import { formatDueDate, isOverdue } from '../utils/due-date';
import { PRIORITY_ICONS, TYPE_ICONS } from '../utils/task-icons';

const PRIORITY_COLORS: Record<TaskPriority, string> = {
  LOW: 'text-muted-foreground',
  MEDIUM: 'text-muted-foreground',
  HIGH: 'text-status-progress',
  URGENT: 'text-destructive',
};

interface PriorityIconProps {
  priority: TaskPriority;
  className?: string;
}

export function PriorityIcon({ priority, className }: PriorityIconProps) {
  const { t } = useTranslation();
  const Icon = PRIORITY_ICONS[priority];
  return (
    <Icon
      role="img"
      aria-label={t('Priority: {{priority}}', {
        priority: t(PRIORITY_LABELS[priority]),
      })}
      className={cn('size-4 shrink-0', PRIORITY_COLORS[priority], className)}
    />
  );
}

interface TaskMetaProps {
  task: Pick<Task, 'priority' | 'type' | 'dueDate' | 'status'>;
  className?: string;
}

/**
 * The small facts of a task on a list row or a board card: priority (hidden at the default level to keep
 * the row quiet), a type icon for bugs and stories, and the due date, which turns red once it is overdue.
 */
export function TaskMeta({ task, className }: TaskMetaProps) {
  const { t } = useTranslation();
  const TypeIcon = TYPE_ICONS[task.type];
  const overdue = isOverdue(task);
  const showsAnything =
    task.priority !== 'MEDIUM' || TypeIcon || task.dueDate !== null;
  if (!showsAnything) return null;

  return (
    <div
      className={cn(
        'flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-muted-foreground',
        className,
      )}
    >
      {task.priority !== 'MEDIUM' && <PriorityIcon priority={task.priority} />}
      {TypeIcon && (
        <TypeIcon
          role="img"
          aria-label={t('Type: {{type}}', { type: t(TYPE_LABELS[task.type]) })}
          className="size-4 shrink-0"
        />
      )}
      {task.dueDate && (
        <span
          className={cn(
            'flex items-center gap-1 tabular-nums',
            overdue && 'font-medium text-destructive',
          )}
        >
          <CalendarClock aria-hidden="true" className="size-3.5" />
          <time dateTime={task.dueDate.slice(0, 10)}>
            {formatDueDate(task.dueDate)}
          </time>
          {overdue && <span>{t('Overdue')}</span>}
        </span>
      )}
    </div>
  );
}
